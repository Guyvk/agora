// Agora: nothing can be seen without logging in, so the web server only gives
// the app to logged-out visitors at a short list of page addresses.
import agoraPageGate, { isIndexHtml, isLoggedOutPage } from './agoraPageGate.js'

jest.mock('node-fetch', () => jest.fn())

const response = () => {
  const res = { headers: {}, statusCode: 200 }
  res.setHeader = (name, value) => { res.headers[name] = value }
  res.redirect = jest.fn()
  res.status = code => { res.statusCode = code; return res }
  res.send = jest.fn()
  return res
}

const answers = me => jest.fn(async () => ({ json: async () => ({ data: { me } }) }))

async function visit (url, { method = 'GET', cookie, fetchImpl = answers(null) } = {}) {
  const res = response()
  const next = jest.fn()
  await agoraPageGate({ method, originalUrl: url, url, headers: cookie ? { cookie } : {} }, res, next, { fetchImpl })
  return { res, next, fetchImpl }
}

describe('Agora page gate', () => {
  // the name of the login cookie, whatever the settings of this computer say
  const cookieName = process.env.HYLO_COOKIE_NAME
  beforeAll(() => { process.env.HYLO_COOKIE_NAME = 'any' })
  afterAll(() => {
    if (cookieName === undefined) delete process.env.HYLO_COOKIE_NAME
    else process.env.HYLO_COOKIE_NAME = cookieName
  })

  it.each([
    '/login', '/login?returnToUrl=%2Fgroups%2Fx', '/signup', '/signup/', '/signup/verify-email?email=a%40b.test&token=t',
    '/signup/finish', '/reset-password', '/terms', '/privacy', '/oauth/login/abc',
    '/oauth/consent/abc', '/claim/abc', '/invite/abc123', '/view/abc123', '/groups/7bp/join/abc123',
    '/h/use-invitation?token=t&email=a%40b.test', '/h/invitation?token=t'
  ])('gives %s to someone who is not logged in', async url => {
    const { res, next } = await visit(url)
    expect(next).toHaveBeenCalled()
    expect(res.redirect).not.toHaveBeenCalled()
  })

  it.each([
    '/contacts', '/groups/7bp', '/groups/7bp/files', '/groups/7bp/resources', '/post/1', '/members/1', '/public',
    '/public/stream', '/all', '/my/account', '/messages/1', '/search', '/admin', '/build', '/app', '/nothing-here',
    '/loginx', '/termsx', '/notifications?token=t', '/my/notifications', '/groups/7bp/join', '/groups/7bp/offerings/1'
  ])('sends %s to the login page with a way back', async url => {
    const { res, next } = await visit(url)
    expect(next).not.toHaveBeenCalled()
    expect(res.redirect).toHaveBeenCalledWith(`/login?returnToUrl=${encodeURIComponent(url)}`)
  })

  it('does not ask the server when there is no cookie at all', async () => {
    const { fetchImpl } = await visit('/groups/7bp')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('gives every page to someone who is logged in', async () => {
    const fetchImpl = answers({ id: '1' })
    const { next } = await visit('/groups/7bp', { cookie: 'any=cookie', fetchImpl })
    expect(next).toHaveBeenCalled()
    expect(fetchImpl.mock.calls[0][1].headers.Cookie).toEqual('any=cookie')
  })

  it('counts an old cookie as not logged in', async () => {
    const old = await visit('/groups/7bp', { cookie: 'any=old' })
    expect(old.next).not.toHaveBeenCalled()
    expect(old.res.redirect).toHaveBeenCalled()
  })

  it.each([
    ['does not answer', jest.fn(async () => { throw new Error('down') })],
    ['answers with an error', jest.fn(async () => ({ ok: false, status: 502, json: async () => ({}) }))],
    ['answers with something else', jest.fn(async () => ({ json: async () => { throw new Error('not JSON') } }))],
    ['could not answer the question', jest.fn(async () => ({ json: async () => ({ errors: [{ message: 'database' }] }) }))]
  ])('says Agora is restarting when the server %s', async (name, fetchImpl) => {
    const { res, next } = await visit('/groups/7bp', { cookie: 'any=cookie', fetchImpl })
    expect(next).not.toHaveBeenCalled()
    expect(res.redirect).not.toHaveBeenCalled()
    expect(res.statusCode).toEqual(503)
    expect(res.send.mock.calls[0][0]).toContain('Agora is restarting, this page reloads by itself')
    expect(res.send.mock.calls[0][0]).toContain('http-equiv="refresh"')
  })

  it('gives up on a login check that takes too long', async () => {
    const res = response()
    const next = jest.fn()
    const fetchImpl = jest.fn(() => new Promise(() => {}))
    await agoraPageGate({ method: 'GET', url: '/groups/7bp', headers: { cookie: 'any=cookie' } }, res, next, { fetchImpl, timeoutMs: 10 })
    expect(res.statusCode).toEqual(503)
    expect(fetchImpl.mock.calls[0][1].signal.aborted).toEqual(true)
  })

  it('asks only when the session cookie is there', async () => {
    const before = process.env.HYLO_COOKIE_NAME
    process.env.HYLO_COOKIE_NAME = 'agora-session'
    try {
      const other = await visit('/groups/7bp', { cookie: 'theme=dark; not-agora-session=1' })
      expect(other.fetchImpl).not.toHaveBeenCalled()
      expect(other.res.redirect).toHaveBeenCalled()
      const mine = await visit('/groups/7bp', { cookie: 'theme=dark; agora-session=s%3Aabc' })
      expect(mine.fetchImpl).toHaveBeenCalled()
    } finally {
      if (before === undefined) delete process.env.HYLO_COOKIE_NAME
      else process.env.HYLO_COOKIE_NAME = before
    }
  })

  it.each([
    '/index.html', '//index.html', '///index.html', '/%69ndex.html', '/index%2Ehtml', '/%2Findex.html', '/%2e/index.html',
    '/assets/..%2Findex.html', '/assets/%2e%2e/index.html', '/index.html/', '/..%5Cindex.html', '/INDEX.html', '/index.html?x=1'
  ])('knows %s is index.html', url => {
    expect(isIndexHtml(url)).toEqual(true)
  })

  it('leaves other files alone', () => {
    for (const url of ['/assets/index.js', '/index.htm', '/help/index.html', '/%E0%A4%A', '/']) expect(isIndexHtml(url)).toEqual(false)
  })

  it('answers anything but reading with 401', async () => {
    const { res, next } = await visit('/groups/7bp', { method: 'POST' })
    expect(next).not.toHaveBeenCalled()
    expect(res.statusCode).toEqual(401)
  })

  it('does not treat a longer address as a listed one', () => {
    expect(isLoggedOutPage('/claim/abc/more')).toEqual(false)
    expect(isLoggedOutPage('/privacy/more')).toEqual(false)
  })
})
