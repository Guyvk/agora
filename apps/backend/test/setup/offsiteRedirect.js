// Agora: test only. Loaded into the backup program with NODE_OPTIONS, it sends
// every call meant for Infomaniak to the pretend kDrive on this computer
// (test/unit/agora/offsiteBackup.test.js). Nothing leaves the machine.
const http = require('http')
const https = require('https')

const port = process.env.AGORA_TEST_KDRIVE_PORT
if (port) {
  https.request = (url, options, callback) => {
    const target = new URL(url)
    return http.request({
      host: '127.0.0.1',
      port,
      method: options.method,
      path: target.pathname + target.search,
      headers: { ...options.headers, 'x-real-host': target.hostname }
    }, callback)
  }
}

// A pretend full disk
if (process.env.AGORA_TEST_FREE_BYTES) {
  require('fs').statfsSync = () => ({ bavail: Number(process.env.AGORA_TEST_FREE_BYTES), bsize: 1 })
}
