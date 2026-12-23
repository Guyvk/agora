/**
 * Agora: a way back after logging in (returnToUrl) may only be a path inside Agora: it starts
 * with one "/", not "//" or "/\" (browsers read those as another website), and holds no tabs or
 * line ends (browsers drop them, which could make "//" again). Anything else gives null.
 */
export default function insidePath (path) {
  if (typeof path !== 'string') return null
  // eslint-disable-next-line no-control-regex
  return /^\/(?![/\\])[^\u0000-\u001f]*$/.test(path) ? path : null
}
