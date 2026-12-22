/* eslint-env mocha */
/**
 * Agora: nothing can be seen without logging in.
 *
 * Starts the real backend and asks for every address it has registered, without
 * logging in. It fails when an address answers that is not in OPEN below. If you
 * meant to add such an address, add it here and to lib/agora/loggedOut.js, and
 * say so at the top of the pull request.
 *
 * Needs a database, and empties it first. Never point it at a database you want
 * to keep:
 *
 *   cd apps/backend
 *   DATABASE_URL=postgres://$USER@localhost:5432/agora_test yarn test test/unit/agora/loggedOutRoutes.test.js
 */
import '../../setup' // first: it sets what the imports below need
import { fork } from 'child_process'
import { GraphQLError } from 'graphql'
import makeSchema, { makePublicMutations, makePublicQueries } from '../../../api/graphql/makeSchema'
import { createLink } from '../../../lib/agora/meetingGuests'
import { ALLOWED, PAGES, isAllowedLoggedOut } from '../../../lib/agora/loggedOut'
import Calendar from '../../../lib/agora/calendar'
const rootPath = require('root-path')
const setup = require(rootPath('test/setup'))
const factories = require(rootPath('test/setup/factories'))

// Every registered address that answers without a login. Keep this list short.
const OPEN = [
  'GET /.well-known/openid-configuration',
  'GET /__getcookie',
  'POST /noo/login',
  'POST /noo/login/native',
  'POST /noo/session/from-token',
  'GET /noo/login/token',
  'POST /noo/login/token',
  'GET /noo/login/jwt',
  'POST /noo/login/jwt',
  'POST /noo/login/apple/oauth',
  'GET /noo/login/google',
  'GET /noo/login/google/oauth',
  'GET /noo/login/facebook',
  'GET /noo/login/facebook/oauth',
  'GET /noo/login/linkedin',
  'GET /noo/login/linkedin/oauth',
  'GET /noo/login/facebook-token/oauth',
  'POST /noo/login/facebook-token/oauth',
  'GET /noo/login/google-token/oauth',
  'POST /noo/login/google-token/oauth',
  'GET /noo/login/linkedin-token/oauth',
  'POST /noo/login/linkedin-token/oauth',
  'GET /noo/logout',
  'DELETE /noo/session',
  'GET /noo/admin/login',
  'GET /noo/admin/login/oauth',
  'GET /noo/admin/logout',
  'GET /noo/oidc/interaction/:uid',
  'POST /noo/oidc/:uid/login',
  'POST /noo/oidc/:uid/confirm',
  'POST /noo/oidc/:uid/abort',
  'GET /noo/agora/signup',
  'POST /noo/cookie-consent',
  'GET /noo/agora/claim/api/:token',
  'GET /noo/meeting/:postId/guest/:token',
  'POST /noo/meeting/:postId/guest/:token/join',
  'POST /noo/meeting/:postId/guest/:token/segment',
  'GET /noo/meeting/:postId/guest/:token/status',
  'POST /noo/meeting/:postId/guest/:token/chat',
  'POST /noo/meeting/:postId/guest/:token/notes',
  'GET /noo/meeting/:postId/guest/:token/summary',
  'POST /noo/meeting/:postId/guest/:token/end',
  'GET /noo/agora/calendar/:file',
  'POST /noo/user',
  'POST /noo/hook/comment',
  'GET /noo/hook/postForm',
  'POST /noo/hook/postForm',
  'GET /noo/hook/batchCommentForm',
  'POST /noo/hook/batchCommentForm',
  'POST /noo/stripe/webhook',
  'GET /noo/stripe/health'
]

// What GraphQL answers without a login. Everything else has no answer.
const OPEN_QUERIES = ['checkInvitation', 'group', 'groups', 'person', 'post', 'posts']
const OPEN_MUTATIONS = ['login', 'logout', 'sendEmailVerification', 'sendPasswordReset', 'verifyEmail']

// Express mounts outside the router, each covered by a test below
const KNOWN_MOUNTS = ['noo\\/oauth', 'noo\\/stripe\\/webhook', 'noo\\/admin\\/kue', 'noo\\/admin\\/kue\\/api', 'noo\\/graphql']

const VERBS = ['get', 'post', 'put', 'patch', 'delete']

describe('Agora: nothing without logging in', function () {
  this.timeout(120000)
  let child, base, routes, mounts, member, group, post, password, cookie

  // The member's circle, post and ids go into the addresses, so that a route
  // that is not closed would find something to show
  const fill = path => path
    .replace(':groupSlug', group.get('slug'))
    .replace(':groupId', group.id)
    .replace(':postId', post.id)
    .replace(/:(token|uid)/g, 'x'.repeat(43))
    .replace(':file', 'x'.repeat(43) + '.ics')
    .replace(/:\w+/g, '1')
    .replace(/\*/g, 'x')

  const ask = async (method, url, { headers = {}, body } = {}) => {
    try {
      const res = await fetch(base + url, {
        method,
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: ['GET', 'HEAD'].includes(method) ? undefined : JSON.stringify(body || {}),
        signal: AbortSignal.timeout(5000)
      })
      return { status: res.status, location: res.headers.get('location'), body: await res.text(), cookie: res.headers.get('set-cookie') }
    } catch (err) {
      // no answer in time: it got past the rule, so it counts as open
      return { status: 'none', body: '' }
    }
  }

  let lastId = 0
  const askLikeWebsocket = (method, url) => new Promise(resolve => {
    const id = ++lastId
    const listener = message => {
      if (message.id !== id) return
      child.removeListener('message', listener)
      resolve(message)
    }
    child.on('message', listener)
    child.send({ id, method, url })
  })

  const refused = answer =>
    (answer.status === 401 && answer.body === 'Unauthorized') ||
    (answer.status === 302 && /\/login\?returnToUrl=/.test(answer.location))

  const graphql = async (query, headers = {}) => {
    const answer = await ask('POST', '/noo/graphql', { headers, body: { query } })
    return { ...answer, json: JSON.parse(answer.body) }
  }

  const registered = () => {
    const list = new Set()
    for (const { path, methods } of routes) {
      if (path === '/*') continue // Sails' own catch-all steps; unknown addresses are tested below
      const verbs = methods.includes('_all') ? VERBS : methods.filter(m => VERBS.includes(m))
      for (const verb of verbs) list.add(`${verb.toUpperCase()} ${path}`)
    }
    return [...list]
  }

  before(async function () {
    this.timeout(120000)
    await setup.clearDb()
    password = 'a-long-password-1'
    member = await factories.user({ email: 'member@agora.test', email_validated: true, active: true }).save()
    await bookshelf.knex('linked_account').insert({
      user_id: member.id,
      provider_key: 'password',
      provider_user_id: await require('bcrypt').hash(password, 4)
    })
    group = await factories.group({ slug: 'closed-circle', access_code: 'JoinMe12' }).save()
    await group.addMembers([member.id])
    post = await factories.post({ type: 'event', name: 'Secret meeting', user_id: member.id, active: true }).save()
    await group.posts().attach(post)

    child = fork(rootPath('test/setup/agoraRealApp.js'), [], { env: process.env, execArgv: [] })
    const ready = await new Promise((resolve, reject) => {
      child.once('message', resolve)
      child.once('exit', code => reject(new Error(`the app stopped with code ${code}`)))
    })
    if (ready.type !== 'ready') throw new Error(ready.error)
    base = `http://127.0.0.1:${ready.port}`
    routes = ready.routes
    mounts = ready.mounts

    const login = await ask('POST', '/noo/login', { body: { email: 'member@agora.test', password } })
    cookie = (login.cookie || '').split(';')[0]
  })

  after(() => child && child.kill())

  describe('every registered address', () => {
    it('refuses someone who is not logged in, unless it is on the list', async () => {
      const addresses = registered()
      expect(addresses.length).to.be.above(150)

      const open = []
      for (const address of addresses) {
        const [method, path] = address.split(' ')
        const answer = await ask(method, fill(path))
        if (!refused(answer)) open.push(address)
      }
      expect(open).to.have.members(OPEN)
    })

    it('refuses the same over a websocket', async () => {
      const wrong = []
      for (const address of registered()) {
        if (OPEN.includes(address)) continue
        const [method, path] = address.split(' ')
        const answer = await askLikeWebsocket(method, fill(path))
        if (![401, 302].includes(answer.status)) wrong.push(`${address} -> ${answer.status}`)
      }
      expect(wrong).to.deep.equal([])
    })

    it('answers the same whether or not something is there', async () => {
      const urls = [
        '/', '/nothing', '/noo/nothing', `/noo/group/${group.get('slug')}/murmurations`, '/noo/group/no-such-circle/murmurations',
        '/noo/agora/library/file/1/plan.pdf', '/noo/admin/kue', '/noo/admin/kue/api/jobs/0..100/asc.js', '/noo/oauthx',
        '/NOO/EXPORT/GROUP', '/noo/graphqlx'
      ]
      expect((await ask('GET', '/noo/uploads/anything.png')).status).to.equal(401) // uploads have their own check
      for (const url of urls) {
        const answer = await ask('GET', url)
        expect([url, answer.status, answer.body]).to.deep.equal([url, 401, 'Unauthorized'])
      }
    })

    it('sends page addresses to the login page with a way back', async () => {
      for (const [address, back] of PAGES) {
        const url = fill(address)
        const answer = await ask('GET', url)
        expect(answer.status).to.equal(302)
        expect(answer.location).to.match(/\/login\?returnToUrl=/)
        expect(decodeURIComponent(answer.location.split('returnToUrl=')[1])).to.equal(back || url)
      }
    })

    it('has no mount outside the router that this test does not know', () => {
      const unknown = mounts.filter(mount => !KNOWN_MOUNTS.some(known => mount.startsWith(`/^\\/${known}\\/?`)))
      expect(unknown).to.deep.equal([])
    })

    it('has nothing on the list that opens a whole part of the server', () => {
      const wildcards = ALLOWED.filter(([, address]) => address.includes('*')).map(([, address]) => address)
      expect(wildcards).to.have.members(['/noo/oauth/*', '/noo/admin/kue/assets/*'])
      expect(isAllowedLoggedOut('GET', '/noo/admin/kue/assets/../api/stats')).to.equal(false)
      expect(isAllowedLoggedOut('GET', '/noo/agora/calendar/api/me')).to.equal(false)
    })
  })

  describe('GraphQL', () => {
    it('has answers only for the queries and mutations on the list', () => {
      expect(Object.keys(makePublicQueries({}))).to.have.members(OPEN_QUERIES)
      expect(Object.keys(makePublicMutations({}))).to.have.members(OPEN_MUTATIONS)
    })

    it('answers nothing for any other query or mutation in the schema', async () => {
      const schema = await makeSchema({ req: { session: {} } })
      const answered = type => Object.values(type.getFields()).filter(f => f.resolve).map(f => f.name)
      expect(answered(schema.getQueryType())).to.have.members(OPEN_QUERIES)
      expect(answered(schema.getMutationType())).to.have.members(OPEN_MUTATIONS)
    })

    it('refuses every subscription', async () => {
      const schema = await makeSchema({ req: { session: {} } })
      const fields = Object.values(schema.getSubscriptionType().getFields())
      expect(fields.length).to.be.above(5)
      for (const field of fields) {
        expect(() => field.subscribe(), field.name).to.throw(GraphQLError, 'Unauthorized')
      }
    })

    it('gives the closed mutations no effect', async () => {
      const answer = await graphql('mutation { register(name: "Nobody", password: "a-long-password-1") { me { id } } createStripeCheckoutSession(groupId: "1", offeringId: "1", successUrl: "x", cancelUrl: "x") { sessionId } }')
      expect(answer.json.data).to.deep.equal({ register: null, createStripeCheckoutSession: null })
    })

    it('still answers "who am I" for the uptime check', async () => {
      const answer = await graphql('{ me { id } }')
      expect(answer.status).to.equal(200)
      expect(answer.json.data).to.deep.equal({ me: null })
    })
  })

  describe('what still works without a login', () => {
    it('logging in', async () => {
      const answer = await graphql(`mutation { login(email: "member@agora.test", password: "${password}") { me { id } error } }`)
      expect(answer.json.data.login).to.deep.equal({ me: { id: member.id }, error: null })
    })

    it('signing up: email code, then name and password', async () => {
      const email = 'new.person@agora.test'
      const asked = await graphql(`mutation { sendEmailVerification(email: "${email}") { success error } }`)
      expect(asked.json.data.sendEmailVerification).to.deep.equal({ success: true, error: null })
      const { code } = (await bookshelf.knex('user_verification_codes').where({ email }))[0]

      const verified = await graphql(`mutation { verifyEmail(email: "${email}", code: "${code}") { me { id } error } }`)
      expect(verified.json.data.verifyEmail.error).to.equal(null)
      const headers = { Cookie: verified.cookie.split(';')[0] }

      const finished = await graphql('mutation { register(name: "New Person", password: "a-long-password-1") { me { name } error } }', headers)
      expect(finished.json.data.register).to.deep.equal({ me: { name: 'New Person' }, error: null })
    })

    it('asking for a password reset, and the link in the email', async () => {
      const answer = await graphql('mutation { sendPasswordReset(email: "member@agora.test") { success } }')
      expect(answer.json.data.sendPasswordReset).to.deep.equal({ success: true })

      const link = await ask('GET', `/noo/login/jwt?u=${member.id}&token=${member.generateJWT()}&n=`)
      expect(link.status).to.equal(302)
      const me = await graphql('{ me { id } }', { Cookie: link.cookie.split(';')[0] })
      expect(me.json.data.me).to.deep.equal({ id: member.id })
    })

    it('a join link: only the name of its circle', async () => {
      const answer = await graphql('{ group(slug: "closed-circle", accessCode: "JoinMe12") { name slug memberCount } checkInvitation(accessCode: "JoinMe12") { valid } }')
      expect(answer.json.data.group).to.deep.equal({ name: group.get('name'), slug: 'closed-circle', memberCount: null })
      expect(answer.json.data.checkInvitation).to.deep.equal({ valid: true })
    })

    it('a meeting guest page, joining, chat and sending sound, with a valid link', async () => {
      const token = (await createLink({ post, userId: member.id })).secret
      const url = `/noo/meeting/${post.id}/guest/${token}`
      const headers = { 'x-agora': '1' }

      const page = await ask('GET', url)
      expect(page.status).to.equal(200)
      expect(page.body).to.contain('<!doctype html>')

      // the meeting starts when a member walks in
      expect((await ask('POST', `/noo/meeting/${post.id}/join`, { headers: { ...headers, Cookie: cookie }, body: { notes: true } })).status).to.equal(200)

      const joined = await ask('POST', `${url}/join`, { headers, body: { name: 'Gina Guest', notes: true } })
      expect(joined.status).to.equal(200)
      const guest = JSON.parse(joined.body)
      const guestHeaders = { ...headers, 'x-agora-guest-id': String(guest.guestId), 'x-agora-guest-key': guest.guestKey }

      expect((await ask('GET', `${url}/status?sessionId=${guest.sessionId}`, { headers: guestHeaders })).status).to.equal(200)
      expect((await ask('POST', `${url}/chat`, { headers: guestHeaders, body: { text: 'Hello' } })).status).to.equal(200)
      // no speech service in the tests: the guest gets past every login check to that answer
      const sound = await ask('POST', `${url}/segment?sessionId=${guest.sessionId}`, { headers: { ...guestHeaders, 'Content-Type': 'audio/webm' }, body: 'sound' })
      expect([401, 403, 404, 'none']).to.not.include(sound.status)
    })

    it('a guest writes a note through the real gate with a valid link, not with a closed one', async () => {
      const { secret } = await createLink({ post, userId: member.id })
      const url = `/noo/meeting/${post.id}/guest/${secret}`
      const headers = { 'x-agora': '1' }
      expect((await ask('POST', `/noo/meeting/${post.id}/join`, { headers: { ...headers, Cookie: cookie }, body: { notes: true } })).status).to.equal(200)
      const guest = JSON.parse((await ask('POST', `${url}/join`, { headers, body: { name: 'Nora Notes', notes: false } })).body)
      const guestHeaders = { ...headers, 'x-agora-guest-id': String(guest.guestId), 'x-agora-guest-key': guest.guestKey }
      const write = text => ask('POST', `${url}/notes`, { headers: guestHeaders, body: { op: 'add', text, clientKey: `key-${text.replace(/\W/g, '')}` } })

      const made = await write('From a guest')
      expect(made.status).to.equal(200)
      expect(JSON.parse(made.body).note).to.include({ text: 'From a guest', mine: true })

      await bookshelf.knex('meeting_guest_links').where({ post_id: post.id }).update({ revoked_at: new Date() })
      const refusedNote = await write('After the link closed')
      expect(refusedNote.status).to.equal(410)
      const texts = await bookshelf.knex('agora_meeting_notes').pluck('text')
      expect(texts).to.deep.equal(['From a guest'])
    })

    it('a private calendar feed', async () => {
      const token = (await Calendar.renewFeed(member.id)).url.match(/calendar\/([^/]+)\.ics/)[1]
      const answer = await ask('GET', `/noo/agora/calendar/${token}.ics`)
      expect(answer.status).to.equal(200)
      expect(answer.body).to.contain('BEGIN:VCALENDAR')
    })

    it('the sign-up question, claim links, health check and webhooks with their own check', async () => {
      expect((await ask('GET', '/noo/agora/signup')).status).to.equal(200)
      expect((await ask('GET', '/noo/stripe/health')).status).to.equal(200)
      expect((await ask('GET', `/noo/agora/claim/api/${'x'.repeat(43)}`)).status).to.equal(404)
      expect((await ask('POST', '/noo/stripe/webhook')).status).to.equal(400)
      expect((await ask('POST', '/noo/user')).status).to.equal(403)
      expect((await ask('GET', '/noo/oauth/.well-known/openid-configuration')).status).to.equal(200)
    })

    it('the cookie notice, which can not speak for someone else', async () => {
      const answer = await ask('POST', '/noo/cookie-consent', { body: { settings: { analytics: false }, user_id: member.id } })
      expect(answer.status).to.equal(200)
      const rows = await bookshelf.knex('cookie_consents').where({ user_id: member.id })
      expect(rows).to.deep.equal([])
    })
  })

  describe('a logged-in ordinary member', () => {
    it('keeps access', async () => {
      const headers = { Cookie: cookie }
      const urls = [
        '/noo/agora/this-week', '/noo/agora/calendar/api/me', '/noo/agora/tasks/api/mine', '/noo/agora/help/api/mine',
        '/noo/agora/contacts/api/list', '/noo/agora/library/circles/closed-circle/items', '/noo/mobile/auto-update-info'
      ]
      for (const url of urls) {
        const answer = await ask('GET', url, { headers })
        expect([url, answer.status]).to.deep.equal([url, 200])
      }
      const contacts = await ask('GET', '/noo/agora/contacts', { headers })
      expect(contacts.location).to.match(/\/contacts$/)
      expect((await ask('GET', `/noo/meeting/${post.id}/room`, { headers })).status).to.equal(200)
      const data = await graphql(`{ me { id } post(id: ${post.id}) { title } group(slug: "closed-circle") { memberCount } }`, headers)
      expect(data.json.data).to.deep.equal({ me: { id: member.id }, post: { title: 'Secret meeting' }, group: { memberCount: 1 } })
    })
  })
})
