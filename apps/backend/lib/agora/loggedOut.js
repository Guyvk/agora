/**
 * Agora: nothing can be seen without logging in.
 *
 * One rule for the whole server: a request from someone who is not logged in is
 * refused, unless its address is on the short list below. A new address is
 * therefore closed until somebody adds it here on purpose.
 *
 * The rule runs in two places (both use `gate` below):
 *   - config/http.js, for every HTTP request, including the parts mounted
 *     outside Sails' router (GraphQL, OAuth, the job queue)
 *   - api/hooks/agoraLoggedOut.js, in Sails' router, which also answers
 *     requests sent over a websocket
 * Uploaded files (/noo/uploads) are answered before this rule, with their own
 * login check (lib/agora/diskUploads.js).
 *
 * Being on the list only means the request gets through to the usual checks
 * (policies, secrets, signatures), which all still apply.
 * test/unit/agora/loggedOutRoutes.test.js walks every address the app answers.
 *
 * In an address, `:name` is one part between slashes and `*` is anything.
 */

// Addresses anyone may ask for. Each line: methods, address, why.
export const ALLOWED = [
  // Logging in and out
  ['POST', '/noo/login'],
  ['POST', '/noo/login/native'],
  ['POST', '/noo/session/from-token'],
  ['GET POST', '/noo/login/token'], // link from an email
  ['GET POST', '/noo/login/jwt'], // link from an email, such as a password reset
  ['POST', '/noo/login/apple/oauth'],
  ['GET', '/noo/login/google'],
  ['GET', '/noo/login/google/oauth'],
  ['GET', '/noo/login/facebook'],
  ['GET', '/noo/login/facebook/oauth'],
  ['GET', '/noo/login/linkedin'],
  ['GET', '/noo/login/linkedin/oauth'],
  ['GET POST', '/noo/login/facebook-token/oauth'],
  ['GET POST', '/noo/login/google-token/oauth'],
  ['GET POST', '/noo/login/linkedin-token/oauth'],
  ['GET', '/noo/logout'],
  ['DELETE', '/noo/session'],
  ['GET', '/noo/admin/login'],
  ['GET', '/noo/admin/login/oauth'],
  ['GET', '/noo/admin/logout'],
  // Agora as the login service of another app (OAuth), which checks its own clients
  ['GET', '/.well-known/openid-configuration'],
  ['GET POST PUT DELETE', '/noo/oauth/*'],
  ['GET', '/noo/oidc/interaction/:uid'],
  ['POST', '/noo/oidc/:uid/login'],
  ['POST', '/noo/oidc/:uid/confirm'],
  ['POST', '/noo/oidc/:uid/abort'],
  // GraphQL has its own list of what works logged out (api/graphql/makeSchema.js)
  ['GET POST', '/noo/graphql'],
  // Sign-up page, login page
  ['GET', '/noo/agora/signup'],
  ['POST', '/noo/cookie-consent'],
  ['GET', '/noo/agora/claim/api/:token'], // a claim link, for someone without an account yet
  // Meeting guests, with the secret of a guest link
  ['GET', '/noo/meeting/:postId/guest/:token'],
  ['POST', '/noo/meeting/:postId/guest/:token/join'],
  ['POST', '/noo/meeting/:postId/guest/:token/segment'],
  ['GET', '/noo/meeting/:postId/guest/:token/status'],
  ['POST', '/noo/meeting/:postId/guest/:token/chat'],
  ['POST', '/noo/meeting/:postId/guest/:token/notes'], // the guest's own typed notes
  ['GET', '/noo/meeting/:postId/guest/:token/summary'],
  ['POST', '/noo/meeting/:postId/guest/:token/end'],
  // A person's private calendar feed: the secret in the address is the key
  ['GET', '/noo/agora/calendar/:file'],
  // Other servers, each with its own key, signature or token
  ['POST', '/noo/user'], // trusted partner apps (checkClientCredentials)
  ['POST', '/noo/hook/comment'],
  ['GET POST', '/noo/hook/postForm'],
  ['GET POST', '/noo/hook/batchCommentForm'],
  ['POST', '/noo/stripe/webhook'],
  // Health checks and plain files
  ['GET', '/noo/stripe/health'],
  ['GET', '/__getcookie'], // the websocket client asks for its cookie here; no data
  ['GET', '/favicon.ico'],
  ['GET', '/robots.txt'],
  ['GET', '/noo/admin/kue/assets/*'] // the job queue page's scripts and styles
]

// Addresses a person opens in the browser: send them to the login page, and
// back afterwards. The value is where to go back to (null: the same address).
export const PAGES = [
  ['/noo/meeting/:postId/room', null],
  ['/noo/agora/files/:groupSlug', null],
  ['/noo/agora/contacts', '/contacts']
]

function toRegExp (address) {
  const source = address
    .split('/')
    .map(part => {
      if (part === '*') return '.*'
      if (part.startsWith(':')) return '[^/]+'
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    })
    .join('/')
  return new RegExp(`^${source}/?$`)
}

const allowed = ALLOWED.map(([methods, address]) => ({ methods: methods.split(' '), pattern: toRegExp(address) }))
const pages = PAGES.map(([address, back]) => ({ back, pattern: toRegExp(address) }))

/** True when someone who is not logged in may send this request. */
export function isAllowedLoggedOut (method, path) {
  const verb = method === 'HEAD' ? 'GET' : method
  // OPTIONS is the browser asking which methods an address takes; it returns no data
  if (verb === 'OPTIONS') return true
  if (path.split('/').includes('..')) return false
  return allowed.some(rule => rule.methods.includes(verb) && rule.pattern.test(path))
}

/** For a page address: the login page with the way back, otherwise null. */
function loginPageFor (req, path) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null
  const page = pages.find(p => p.pattern.test(path))
  if (!page) return null
  const back = page.back || req.originalUrl || req.url
  return `${process.env.PROTOCOL}://${process.env.DOMAIN}/login?returnToUrl=${encodeURIComponent(back)}`
}

/** Express and Sails middleware: the rule itself. */
export function gate (req, res, next) {
  if (req.session && req.session.userId) return next()

  const path = req.path || String(req.url || '').split('?')[0]
  if (isAllowedLoggedOut(String(req.method).toUpperCase(), path)) return next()

  const login = loginPageFor(req, path)
  if (login) return res.redirect(login)

  // The same answer for every address, whether or not something is there
  res.status(401)
  return res.send('Unauthorized')
}
