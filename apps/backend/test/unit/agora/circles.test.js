/* eslint-env mocha */
/**
 * Agora: the Circles page (lib/agora/circles.js), who sees what. These checks
 * empty the database first:
 *
 *   cd apps/backend
 *   DATABASE_URL=postgres://$USER@localhost:5432/agora_test yarn test test/unit/agora/circles.test.js
 */
import { createRequestHandler } from '../../../api/graphql'
import { buttonState, circlesFor, shortText } from '../../../lib/agora/circles'
const rootPath = require('root-path')
const setup = require(rootPath('test/setup'))
const factories = require(rootPath('test/setup/factories'))

const QUERY = `query {
  agoraCircles {
    slug name
    circles {
      id slug name avatarUrl text parentId memberCount isMember canEdit state
      leads { id name avatarUrl }
      nextMeeting { id title startsAt endsAt }
    }
  }
}`

const DAY = 24 * 60 * 60 * 1000

describe('Agora Circles page', () => {
  const knex = () => bookshelf.knex
  let handler, admin, ann, bob, cora, newbie, outsider, main, open, ask, closed, secret, inner, apart, savedSlug, savedAdmins

  async function gql (user) {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = user ? { userId: user.id, destroy: () => {} } : {}
    const { executionResult } = await handler.inject({ document: QUERY, variables: {}, serverContext: { req, res: factories.mock.response() } })
    return executionResult
  }

  const listFor = async user => (await circlesFor(user.id)).circles
  const bySlug = (circles, slug) => circles.find(c => c.slug === slug)
  const leadNames = circle => circle.leads.map(l => l.name)

  async function makePost (author, groups, attrs = {}) {
    const start = attrs.start_time || new Date(Date.now() + 2 * DAY)
    const post = await factories.post({
      user_id: author.id,
      type: 'event',
      agora_kind: 'meeting',
      start_time: start,
      end_time: new Date(start.getTime() + 60 * 60 * 1000),
      ...attrs
    }).save()
    for (const g of groups) await post.groups().attach(g.id)
    return post
  }

  before(async () => {
    savedSlug = process.env.AGORA_MAIN_GROUP_SLUG
    savedAdmins = process.env.AGORA_ADMINS
    delete process.env.AGORA_MAIN_GROUP_SLUG
    delete process.env.AGORA_ADMINS
    await setup.clearDb()
    await require('../../../lib/agora/stewardRoles').ensureStewardResponsibilities(bookshelf.knex)
    handler = createRequestHandler()
    const mk = name => new User({ name, email: `${name.toLowerCase()}@agora.test`, active: true, email_validated: true }).save()
    admin = await mk('Admin')
    ann = await mk('Ann')
    bob = await mk('Bob')
    cora = await mk('Cora')
    newbie = await mk('Newbie')
    outsider = await mk('Outsider')

    const { OPEN, RESTRICTED, CLOSED } = Group.Accessibility
    const { PROTECTED, HIDDEN } = Group.Visibility
    const make = (maker, name, extra = {}) => Group.create(maker.id, { name, slug: name.toLowerCase(), visibility: PROTECTED, accessibility: OPEN, ...extra })
    main = await Group.create(admin.id, { name: '7BP', slug: '7bp', visibility: HIDDEN, accessibility: RESTRICTED })
    open = await make(ann, 'Open', { purpose: '<p>We do <b>open</b> things.</p>' })
    ask = await make(bob, 'Ask', { accessibility: RESTRICTED })
    closed = await make(admin, 'Closed', { accessibility: CLOSED })
    secret = await make(bob, 'Secret', { visibility: HIDDEN, purpose: 'Very secret' })
    inner = await make(bob, 'Inner')
    apart = await make(bob, 'Apart')
    for (const g of [open, ask, closed, secret, apart]) await g.parentGroups().attach(main.id)
    await inner.parentGroups().attach(ask.id)
    await secret.parentGroups().attach(open.id)
    // A steward took this one out of the 7BP Home
    await knex()('group_relationships').where({ parent_group_id: main.id, child_group_id: apart.id }).update({ active: false })

    await main.addMembers([ann.id, bob.id, cora.id, newbie.id])
    await open.addMembers([cora.id])

    // The admin is made Administrator everywhere, as on the live site
    process.env.AGORA_ADMINS = String(admin.id)
    await require('../../../lib/agora/adminsEverywhere').addAgoraAdminsEverywhere({ apply: true })
  })

  after(() => {
    if (savedSlug === undefined) delete process.env.AGORA_MAIN_GROUP_SLUG
    else process.env.AGORA_MAIN_GROUP_SLUG = savedSlug
    if (savedAdmins === undefined) delete process.env.AGORA_ADMINS
    else process.env.AGORA_ADMINS = savedAdmins
  })

  it('lists the circles the person may see, without the main circle', async () => {
    const circles = await listFor(newbie)
    expect(circles.map(c => c.slug)).to.deep.equal(['ask', 'closed', 'open'])
  })

  it('never leaks a hidden circle or one they may not see, anywhere in the answer', async () => {
    await makePost(bob, [secret], { name: 'Secret gathering', agora_kind: 'meeting' })
    const answer = await gql(newbie)
    expect(answer.errors).to.equal(undefined)
    const text = JSON.stringify(answer.data)
    for (const word of ['Secret', 'secret', 'Inner', 'inner', 'Apart', 'apart']) expect(text).to.not.include(word)
  })

  it('shows a hidden circle to its own member, under its parent', async () => {
    const circles = await listFor(bob)
    expect(bySlug(circles, 'secret').parentId).to.equal(String(open.id))
    expect(bySlug(circles, 'inner').parentId).to.equal(String(ask.id))
    expect(bySlug(circles, 'apart').isMember).to.equal(true)
  })

  it('gives each kind of circle its button', async () => {
    let circles = await listFor(newbie)
    expect(bySlug(circles, 'open').state).to.equal('join')
    expect(bySlug(circles, 'ask').state).to.equal('request')
    expect(bySlug(circles, 'closed').state).to.equal('invitation')
    expect(bySlug(await listFor(cora), 'open').state).to.equal('open')
    await JoinRequest.create({ userId: newbie.id, groupId: ask.id })
    circles = await listFor(newbie)
    expect(bySlug(circles, 'ask').state).to.equal('requested')
    expect(bySlug(await listFor(cora), 'ask').state).to.equal('request')
  })

  it('counts active members only', async () => {
    // Ann made it, Cora joined, Admin was added by admins-everywhere
    expect(bySlug(await listFor(newbie), 'open').memberCount).to.equal(3)
  })

  it('does not call an Agora admin a lead because of the automatic role', async () => {
    const circles = await listFor(newbie)
    expect(leadNames(bySlug(circles, 'open'))).to.deep.equal(['Ann'])
    expect(leadNames(bySlug(circles, 'ask'))).to.deep.equal(['Bob'])
    // The admin made this one, so they do lead it
    expect(leadNames(bySlug(circles, 'closed'))).to.deep.equal(['Admin'])
  })

  it('lists a Moderator, also an Agora admin who is one, and not a Host', async () => {
    const give = async (user, group, name) => {
      const role = await GroupRole.findSystemRole(group.id, name)
      await knex()('group_memberships_group_roles').insert({ user_id: user.id, group_id: group.id, group_role_id: role.id, active: true })
    }
    await give(cora, open, 'Moderator')
    await give(admin, ask, 'Moderator')
    await ask.addMembers([cora.id])
    await give(cora, ask, 'Host')
    const circles = await listFor(newbie)
    expect(leadNames(bySlug(circles, 'open'))).to.deep.equal(['Ann', 'Cora'])
    expect(leadNames(bySlug(circles, 'ask'))).to.deep.equal(['Bob', 'Admin'])
    await knex()('group_memberships_group_roles').whereIn('user_id', [cora.id, admin.id]).whereIn('group_id', [open.id, ask.id])
      .whereIn('group_role_id', knex()('groups_roles').whereIn('name', ['Moderator', 'Host']).select('id')).del()
    await knex()('group_memberships').where({ group_id: ask.id, user_id: cora.id }).update({ active: false })
  })

  it('falls back to the maker when nobody holds a role, and shows nobody when the maker left', async () => {
    await knex()('group_memberships_group_roles').where({ group_id: inner.id }).del()
    expect(leadNames(bySlug(await listFor(bob), 'inner'))).to.deep.equal(['Bob'])
    await knex()('group_memberships').where({ group_id: inner.id, user_id: bob.id }).update({ active: false })
    await ask.addMembers([newbie.id])
    expect(leadNames(bySlug(await listFor(newbie), 'inner'))).to.deep.equal([])
    await knex()('group_memberships').where({ group_id: ask.id, user_id: newbie.id }).update({ active: false })
  })

  it('shows the next meeting only to those who may see it', async () => {
    const past = await makePost(ann, [open], { name: 'Past', start_time: new Date(Date.now() - 3 * DAY) })
    const later = await makePost(ann, [open], { name: 'Later', start_time: new Date(Date.now() + 9 * DAY) })
    const soon = await makePost(ann, [open], { name: 'Soon', start_time: new Date(Date.now() + 1 * DAY) })
    await makePost(ann, [open], { name: 'A party, not a meeting', agora_kind: 'event', start_time: new Date(Date.now() + 60000) })
    expect(past.id && later.id).to.be.ok

    const mine = bySlug(await listFor(cora), 'open').nextMeeting
    expect(mine.id).to.equal(String(soon.id))
    expect(mine.title).to.equal('Soon')
    expect(mine.startsAt).to.match(/^\d{4}-\d\d-\d\dT/)
    expect(bySlug(await listFor(newbie), 'open').nextMeeting).to.equal(null)

    const all = await makePost(ann, [open], { name: 'For all', agora_for_all: true, start_time: new Date(Date.now() + 5 * DAY) })
    expect(bySlug(await listFor(newbie), 'open').nextMeeting.id).to.equal(String(all.id))
    expect(bySlug(await listFor(cora), 'open').nextMeeting.id).to.equal(String(soon.id))
  })

  it('lets only those who may change a circle add its description', async () => {
    expect(bySlug(await listFor(bob), 'ask').canEdit).to.equal(true)
    expect(bySlug(await listFor(cora), 'open').canEdit).to.equal(false)
    expect(bySlug(await listFor(newbie), 'ask').canEdit).to.equal(false)
  })

  it('answers nothing to someone logged out or outside the main circle', async () => {
    expect(await circlesFor(null)).to.equal(null)
    expect(await circlesFor(outsider.id)).to.equal(null)
    const anon = await gql(null)
    expect(anon.data == null || anon.data.agoraCircles == null).to.equal(true)
    expect(JSON.stringify(anon.data || {})).to.not.include('Open')
    expect((await gql(outsider)).data.agoraCircles).to.equal(null)
  })

  it('uses the same number of queries however many circles there are', async () => {
    let count = 0
    const counting = () => { count += 1 }
    const run = async () => {
      count = 0
      knex().client.on('query', counting)
      await circlesFor(ann.id)
      knex().client.removeListener('query', counting)
      return count
    }
    const before = await run()
    for (const name of ['More1', 'More2', 'More3']) {
      const g = await Group.create(bob.id, { name, slug: name.toLowerCase(), visibility: Group.Visibility.PROTECTED })
      await g.parentGroups().attach(main.id)
    }
    expect(await run()).to.equal(before)
  })

  it('shortens the purpose to plain text', () => {
    expect(shortText('<p>We do <b>open</b>&nbsp;things.</p>', 'x')).to.equal('We do open things.')
    expect(shortText('', 'See [here](http://example.org) **now**')).to.equal('See here now')
    expect(shortText(null, null)).to.equal('')
    expect(shortText('a'.repeat(300)).length).to.equal(180)
  })

  it('gives a closed circle no request button, even with an old request', () => {
    expect(buttonState({ isMember: false, accessibility: 0, pending: true })).to.equal('invitation')
    expect(buttonState({ isMember: true, accessibility: 0, pending: false })).to.equal('open')
  })
})
