// Agora: nothing can be seen without logging in, so the web server only gives
// the app to logged-out visitors at a short list of page addresses.
import agoraPageGate, { isLoggedOutPage } from './agoraPageGate.js'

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

  it('counts an old cookie, or a server that does not answer, as not logged in', async () => {
    const old = await visit('/groups/7bp', { cookie: 'any=old' })
    expect(old.next).not.toHaveBeenCalled()
    const down = await visit('/groups/7bp', { cookie: 'any=cookie', fetchImpl: jest.fn(async () => { throw new Error('down') }) })
    expect(down.next).not.toHaveBeenCalled()
    expect(down.res.redirect).toHaveBeenCalled()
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
