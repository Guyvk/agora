/**
 * Agora: the real backend, with every route, middleware and policy, in its own
 * process (the tests' own Sails has no web server). Used by
 * test/unit/agora/loggedOutRoutes.test.js. It only answers its parent process.
 */
/* global sails */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env'), override: false })
require('@babel/register')

process.chdir(require('path').resolve(__dirname, '../..'))

const app = require('sails')

app.lift({ port: 0, log: { level: 'silent' } }, err => {
  if (err) {
    process.send({ type: 'failed', error: err.stack || String(err) })
    return
  }

  // Every address Sails' router knows: from config/routes.js, hooks and Sails itself
  const routes = sails.router._privateRouter.stack
    .filter(layer => layer.route)
    .map(layer => ({ path: String(layer.route.path), methods: Object.keys(layer.route.methods) }))

  // Everything mounted on Express outside the router (GraphQL, OAuth, the job queue)
  const mounts = sails.hooks.http.app._router.stack
    .filter(layer => !layer.route && !layer.regexp.fast_slash && String(layer.regexp) !== '/^\\/?(?=\\/|$)/i')
    .map(layer => String(layer.regexp))

  // A request as a websocket sends it: through the router only
  process.on('message', ({ id, method, url }) => {
    sails.request({ method, url }, (error, response) => {
      const status = error ? error.status : response.statusCode
      process.send({ type: 'answer', id, status, body: error ? String(error.body) : '' })
    })
  })

  process.send({ type: 'ready', port: sails.hooks.http.server.address().port, routes, mounts })
})

process.on('disconnect', () => process.exit(0))
