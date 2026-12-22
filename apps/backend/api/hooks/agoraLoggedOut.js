/**
 * Agora: the "nothing without logging in" rule (lib/agora/loggedOut.js) in
 * Sails' router, so it also covers requests sent over a websocket, which skip
 * the HTTP middleware.
 */
import { gate } from '../../lib/agora/loggedOut'

module.exports = function () {
  return {
    routes: {
      before: {
        'all /*': (req, res, next) => gate(req, res, next)
      }
    }
  }
}
