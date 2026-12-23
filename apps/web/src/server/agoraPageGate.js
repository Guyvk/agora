/**
 * Agora: nothing can be seen without logging in, not even an empty page.
 *
 * Every page of the web app is the same index.html, and the app picks what to
 * show in the browser. So the web server decides here who gets it: someone who
 * is not logged in only gets the pages on the list below. Any other address
 * sends them to the login page, with the way back.
 *
 * When the server cannot be asked (Agora is restarting), nobody is sent away:
 * a small page says so and reloads by itself.
 *
 * Files of the built app (scripts, styles, pictures) are served before this,
 * except index.html (isIndexHtml).
 */
import path from 'path'
import fetch from 'node-fetch'

/** Addresses of pages that work without logging in. */
export const LOGGED_OUT_PAGES = [
  /^\/login$/,
  /^\/signup(\/.*)?$/, // includes confirming an email address
  /^\/reset-password$/,
  /^\/oauth\/.+$/, // logging in to another app with Agora
  /^\/terms$/,
  /^\/privacy$/,
  /^\/claim\/[^/]+$/, // claim link for a profile
  /^\/invite\/[^/]+(\/.*)?$/, // join links
  /^\/view\/[^/]+(\/.*)?$/,
  /^\/groups\/[^/]+\/join\/[^/]+(\/.*)?$/,
  /^\/h\/use-invitation$/, // invitation emails
  /^\/h\/invitation$/
]

/** How long the login check may take. */
export const CHECK_TIMEOUT_MS = 5000

export function isLoggedOutPage (path) {
  const clean = path.length > 1 ? path.replace(/\/$/, '') : path
  return LOGGED_OUT_PAGES.some(pattern => pattern.test(clean))
}

/**
 * True when the file server would answer this address with index.html, however it is
 * written (//index.html, %69ndex.html, a/../index.html).
 */
export function isIndexHtml (url) {
  let address = String(url).split('?')[0]
  try {
    address = decodeURIComponent(address)
  } catch (e) {
    return false // the file server refuses such an address itself
  }
  return path.posix.join('/', address.replace(/\\/g, '/')).replace(/\/+$/, '').toLowerCase() === '/index.html'
}

/** Is there a login cookie at all? Without one there is nothing to ask. */
function hasSessionCookie (req) {
  const cookie = req.headers?.cookie
  if (!cookie) return false
  const name = process.env.HYLO_COOKIE_NAME
  if (!name) return true
  return cookie.split(';').some(part => part.trim().startsWith(`${name}=`))
}

/** Asks the server who the cookies belong to. 'yes', 'no', or 'unknown' when it cannot tell. */
async function isLoggedIn (req, fetchImpl, timeoutMs) {
  if (!hasSessionCookie(req)) return 'no'
  const controller = new AbortController()
  let timer
  const ask = async () => {
    const response = await fetchImpl((process.env.VITE_API_HOST || 'http://localhost:3001') + '/noo/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: req.headers.cookie },
      body: JSON.stringify({ query: 'query CheckLogin { me { id } }' }),
      signal: controller.signal
    })
    if (response.ok === false) throw new Error(`the server answered ${response.status}`)
    const result = await response.json()
    if (result?.data?.me?.id) return 'yes'
    if (!result?.data || result.errors) throw new Error('the server could not answer')
    return 'no'
  }
  const tooLong = new Promise((resolve, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('no answer in time')) }, timeoutMs)
  })
  try {
    return await Promise.race([ask(), tooLong])
  } catch (err) {
    console.error('Agora: could not check the login for a page:', err.message)
    return 'unknown'
  } finally {
    clearTimeout(timer)
  }
}

const RESTARTING = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<meta http-equiv="refresh" content="5"><meta name="robots" content="noindex"><title>Agora</title>' +
  '<style>body{font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:20vh auto;padding:0 16px;text-align:center}' +
  '@media (prefers-color-scheme:dark){body{color:#efecf3;background:#121016}}</style></head>' +
  '<body><p>Agora is restarting, this page reloads by itself.</p></body></html>'

export default async function agoraPageGate (req, res, next, { fetchImpl = fetch, timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  const address = (req.originalUrl || req.url).split('?')[0]
  if (isLoggedOutPage(address)) return next()
  const loggedIn = await isLoggedIn(req, fetchImpl, timeoutMs)
  if (loggedIn === 'yes') return next()

  res.setHeader('Cache-Control', 'no-store')
  if (loggedIn === 'unknown') {
    res.setHeader('Retry-After', '5')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    return res.status(503).send(RESTARTING)
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(401).send('Unauthorized')
  return res.redirect(`/login?returnToUrl=${encodeURIComponent(req.originalUrl || req.url)}`)
}
