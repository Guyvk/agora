/**
 * Agora: nothing can be seen without logging in, not even an empty page.
 *
 * Every page of the web app is the same index.html, and the app picks what to
 * show in the browser. So the web server decides here who gets it: someone who
 * is not logged in only gets the pages on the list below. Any other address
 * sends them to the login page, with the way back.
 *
 * Files of the built app (scripts, styles, pictures) are served before this.
 */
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

export function isLoggedOutPage (path) {
  const clean = path.length > 1 ? path.replace(/\/$/, '') : path
  return LOGGED_OUT_PAGES.some(pattern => pattern.test(clean))
}

/** Asks the server who the cookies belong to. Any doubt counts as not logged in. */
async function isLoggedIn (req, fetchImpl) {
  const cookie = req.headers?.cookie
  if (!cookie) return false
  try {
    const response = await fetchImpl((process.env.VITE_API_HOST || 'http://localhost:3001') + '/noo/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ query: 'query CheckLogin { me { id } }' })
    })
    const result = await response.json()
    return !!result?.data?.me?.id
  } catch (err) {
    console.error('Agora: could not check the login for a page:', err.message)
    return false
  }
}

export default async function agoraPageGate (req, res, next, { fetchImpl = fetch } = {}) {
  const path = (req.originalUrl || req.url).split('?')[0]
  if (isLoggedOutPage(path)) return next()
  if (await isLoggedIn(req, fetchImpl)) return next()

  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(401).send('Unauthorized')
  return res.redirect(`/login?returnToUrl=${encodeURIComponent(req.originalUrl || req.url)}`)
}
