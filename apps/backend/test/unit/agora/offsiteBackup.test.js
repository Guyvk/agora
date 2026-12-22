/* eslint-env mocha */
/**
 * Agora: the off-server backup to kDrive (agora/vps/offsite-backup.sh with
 * OFFSITE_TARGET=kdrive, and offsite-kdrive.mjs).
 *
 * The real script runs, with the real gpg, tar, pg_dump and pg_restore. kDrive
 * is a pretend HTTP server in this file, so no key is needed and nothing leaves
 * this computer. The round trip makes and drops two small databases of its own
 * next to the one in DATABASE_URL (names ending in _test), with made-up rows.
 */
const { spawn, execFileSync } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const rootPath = require('root-path')

const repo = path.resolve(rootPath(), '../..')
const SCRIPT = path.join(repo, 'agora/vps/offsite-backup.sh')
const PRELOAD = rootPath('test/setup/offsiteRedirect.js')
const PASSWORD = 'made-up backup password 123'
const TOKEN = 'pretend-kdrive-token-0123456789'
const FOLDER = 500
const CIRCLES = 100

const daysAgo = n => {
  const d = new Date(Date.now() - n * 86400000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/* The pretend kDrive: folders and files by number, over real HTTP. */
function pretendKdrive () {
  const state = {}
  state.reset = () => {
    Object.assign(state, { next: 1000, calls: [], sessions: {}, trouble: null, listSize: undefined })
    state.files = {
      2: { name: 'Common documents', type: 'dir', parent: 1 },
      [CIRCLES]: { name: 'Agora', type: 'dir', parent: 2 },
      101: { name: 'A circle', type: 'dir', parent: CIRCLES },
      [FOLDER]: { name: 'Agora backups', type: 'dir', parent: 2 }
    }
  }
  state.reset()
  const view = id => {
    const f = state.files[id]
    return { id: Number(id), name: f.name, type: f.type, parent_id: f.parent, status: f.status || 'ok', size: f.data ? f.data.length : undefined }
  }
  const listed = id => ({ ...view(id), ...(state.listSize === undefined ? {} : { size: state.listSize }) })
  state.children = parent => Object.keys(state.files)
    .filter(id => state.files[id].parent === Number(parent) && state.files[id].status !== 'trashed')
  state.names = (parent = FOLDER) => state.children(parent).map(id => state.files[id].name).sort()
  state.add = (parent, name, data) => {
    const id = state.next++
    state.files[id] = { name, type: 'file', parent: Number(parent), data: Buffer.from(data) }
    return id
  }

  const answer = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(JSON.stringify(body))
  }
  const ok = (res, data, more = {}) => answer(res, 200, { result: 'success', data, ...more })
  const refuse = (res, status, code, headers) => answer(res, status, { result: 'error', error: { code } }, headers)

  function handle (req, res) {
    const url = new URL(req.url, 'http://pretend')
    const call = `${req.method} ${url.pathname}`
    state.calls.push({ call, host: req.headers['x-real-host'], auth: req.headers.authorization })
    const trouble = state.trouble && state.trouble(call, url)
    if (trouble === 'cut') {
      req.once('data', () => req.socket.destroy())
      return
    }
    const parts = []
    req.on('data', d => parts.push(d))
    req.on('end', () => {
      const body = Buffer.concat(parts)
      if (trouble) return refuse(res, trouble, 'trouble', trouble === 429 ? { 'retry-after': '0' } : {})
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return refuse(res, 401, 'not_authorized')
      let m
      if (req.method === 'GET') {
        if ((m = url.pathname.match(/^\/3\/drive\/7\/files\/(\d+)$/)) && state.files[m[1]]) return ok(res, view(m[1]))
        if ((m = url.pathname.match(/^\/3\/drive\/7\/files\/(\d+)\/files$/))) return ok(res, state.children(m[1]).map(listed), { has_more: false })
        if ((m = url.pathname.match(/^\/3\/drive\/7\/files\/(\d+)\/name$/))) {
          const hit = state.children(m[1]).find(id => state.files[id].name === url.searchParams.get('name'))
          return hit ? ok(res, view(hit)) : refuse(res, 404, 'object_not_found')
        }
        if ((m = url.pathname.match(/^\/2\/drive\/7\/files\/(\d+)\/download$/))) {
          return answer(res, 302, {}, { location: `https://download.kdrive.infomaniak.com/file/${m[1]}` })
        }
        if ((m = url.pathname.match(/^\/file\/(\d+)$/))) {
          res.writeHead(200, { 'content-length': state.files[m[1]].data.length })
          return res.end(state.files[m[1]].data)
        }
      }
      if (req.method === 'POST') {
        if (url.pathname === '/3/drive/7/upload') {
          if (body.length !== Number(url.searchParams.get('total_size'))) return refuse(res, 400, 'invalid_size')
          return ok(res, view(state.add(url.searchParams.get('directory_id'), url.searchParams.get('file_name'), body)))
        }
        if (url.pathname === '/3/drive/7/upload/session/start') {
          const token = `session${state.next++}`
          state.sessions[token] = { ...JSON.parse(body), chunks: [] }
          return ok(res, { token, upload_url: 'https://upload.kdrive.infomaniak.com' })
        }
        if ((m = url.pathname.match(/\/upload\/session\/(\w+)\/chunk$/))) {
          if (url.searchParams.get('chunk_hash') !== `sha256:${crypto.createHash('sha256').update(body).digest('hex')}`) return refuse(res, 400, 'bad_hash')
          state.sessions[m[1]].chunks[Number(url.searchParams.get('chunk_number')) - 1] = body
          return ok(res, { status: 'ok' })
        }
        if ((m = url.pathname.match(/\/upload\/session\/(\w+)\/finish$/))) {
          const s = state.sessions[m[1]]
          return ok(res, { file: view(state.add(s.directory_id, s.file_name, Buffer.concat(s.chunks))) })
        }
      }
      if (req.method === 'DELETE') {
        if ((m = url.pathname.match(/^\/2\/drive\/7\/files\/(\d+)$/)) && state.files[m[1]]) {
          state.files[m[1]].status = 'trashed'
          return ok(res, true)
        }
        if ((m = url.pathname.match(/\/upload\/session\/(\w+)$/))) return ok(res, true)
      }
      refuse(res, 404, 'object_not_found')
    })
  }

  state.server = http.createServer(handle)
  return state
}

describe('Agora: off-server backup to kDrive', function () {
  this.timeout(180000)
  const kdrive = pretendKdrive()
  let tmp, conf, appDir, backups, stubs, seen

  before(done => { kdrive.server.listen(0, '127.0.0.1', done) })
  after(done => { kdrive.server.closeAllConnections(); kdrive.server.close(done) })

  beforeEach(() => {
    kdrive.reset()
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agora-offsite-test-'))
    appDir = path.join(tmp, 'app')
    backups = path.join(tmp, 'backups')
    conf = path.join(tmp, 'offsite-backup.conf')
    fs.mkdirSync(path.join(appDir, 'apps/backend'), { recursive: true })
    fs.mkdirSync(backups)
    writeEnv()
    writeConf()
    // gpg and tar as usual, but writing down how they were called
    stubs = path.join(tmp, 'stubs')
    seen = path.join(tmp, 'seen.log')
    fs.mkdirSync(stubs)
    for (const tool of ['gpg', 'tar']) {
      const real = execFileSync('bash', ['-c', `command -v ${tool}`]).toString().trim()
      fs.writeFileSync(path.join(stubs, tool), `#!/bin/sh\n{ echo "$@"; env; } >> '${seen}'\nexec ${real} "$@"\n`, { mode: 0o755 })
    }
  })
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

  function writeEnv (values = {}) {
    const all = { AGORA_KDRIVE_TOKEN: TOKEN, AGORA_KDRIVE_DRIVE_ID: '7', AGORA_KDRIVE_ROOT_FOLDER_ID: String(CIRCLES), ...values }
    fs.writeFileSync(path.join(appDir, 'apps/backend/.env'),
      `COOKIE_SECRET=made-up-cookie-secret\n${Object.entries(all).map(([k, v]) => `${k}=${v}`).join('\n')}\n`)
  }

  function writeConf (values = {}) {
    const all = { OFFSITE_TARGET: 'kdrive', OFFSITE_KDRIVE_FOLDER_ID: FOLDER, OFFSITE_PASSWORD: PASSWORD, ...values }
    fs.writeFileSync(conf, Object.entries(all).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
  }

  let extraEnv = {}
  afterEach(() => { extraEnv = {} })

  function run (...args) {
    return new Promise(resolve => {
      const child = spawn('bash', [SCRIPT, ...args], {
        env: {
          PATH: `${stubs}:${process.env.PATH}`,
          HOME: tmp,
          AGORA_NODE: process.execPath,
          AGORA_OFFSITE_CONF: conf,
          AGORA_BACKUP_DIR: backups,
          AGORA_OFFSITE_APP_DIR: appDir,
          AGORA_OFFSITE_RETRY_SECONDS: '0,0',
          AGORA_TEST_KDRIVE_PORT: String(kdrive.server.address().port),
          NODE_OPTIONS: `--require ${PRELOAD}`,
          ...extraEnv
        }
      })
      let output = ''
      child.stdout.on('data', d => { output += d })
      child.stderr.on('data', d => { output += d })
      child.on('close', code => {
        // Never the password or the key, not in what is printed
        expect(output).to.not.contain(PASSWORD)
        expect(output).to.not.contain(TOKEN)
        resolve({ code, output })
      })
    })
  }

  async function works (...args) {
    const result = await run(...args)
    expect(result.code, result.output).to.equal(0)
    return result.output
  }

  async function fails (pattern, ...args) {
    const result = await run(...args)
    expect(result.code, result.output).to.not.equal(0)
    expect(result.output).to.match(pattern)
    return result.output
  }

  function night (day, uploads, dump = `pretend dump of ${day}`) {
    fs.writeFileSync(path.join(backups, `agora-${day}.dump`), dump)
    const dir = path.join(backups, `uploads-${day}`)
    for (const [name, contents] of Object.entries(uploads)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
      fs.writeFileSync(path.join(dir, name), contents)
    }
  }

  function filesIn (dir, prefix = '') {
    const found = {}
    for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) Object.assign(found, filesIn(dir, name))
      else found[name] = fs.readFileSync(path.join(dir, name)).toString('base64')
    }
    return found
  }

  const ours = (day, time = '023000', base) =>
    `agora-offsite-${day}-${time}-${base ? `changes-${base}-023000` : 'full'}.tar.gpg`
  const trashedCalls = () => kdrive.calls.filter(c => c.call.startsWith('DELETE'))

  it('makes a round trip: dump and uploads, upload, fetch, restore into an empty database, compare', async () => {
    const url = process.env.DATABASE_URL
    const suffix = `${process.pid}_test`
    const [source, target] = [`agora_offsite_src_${suffix}`, `agora_offsite_dst_${suffix}`]
    const inDb = name => { const u = new URL(url); u.pathname = `/${name}`; return u.toString() }
    const psql = (db, sql) => execFileSync('psql', [db, '-v', 'ON_ERROR_STOP=1', '-tAc', sql]).toString()
    const rows = db => psql(db, 'select id, name, email, encode(picture, \'hex\') from members order by id') +
      psql(db, 'select id, member_id, body from posts order by id')

    try {
      psql(url, `create database ${source}`)
      psql(url, `create database ${target}`)
      psql(inDb(source), `create table members (id serial primary key, name text, email text, picture bytea);
        create table posts (id serial primary key, member_id int references members, body text);
        insert into members (name, email, picture) select 'Demo ' || n, 'demo' || n || '@agora.test', decode(md5(n::text), 'hex') from generate_series(1, 200) n;
        insert into posts (member_id, body) select n, repeat('made-up text, non-ASCII: éàü नमस्ते ', 20) from generate_series(1, 200) n`)

      const [day1, day2, day3] = [daysAgo(2), daysAgo(1), daysAgo(0)]
      const uploads = { 'user/1/photo.png': crypto.randomBytes(5000), 'post/2/plan.txt': 'first version', 'post/3/gone.txt': 'will be deleted', 'post/4/-odd name é.txt': 'odd' }
      night(day1, uploads)
      await works('upload', day1)
      execFileSync('pg_dump', ['-Fc', '-f', path.join(backups, `agora-${day2}.dump`), inDb(source)])
      night(day2, { ...uploads, 'post/2/plan.txt': 'second version' }, fs.readFileSync(path.join(backups, `agora-${day2}.dump`)))
      expect(await works('upload', day2)).to.match(/changes: database, backend settings, 1 new or changed upload/)
      // the third night: one upload deleted, one new, and the database grew
      psql(inDb(source), 'insert into posts (member_id, body) values (1, \'written on the third day\')')
      const third = { 'user/1/photo.png': uploads['user/1/photo.png'], 'post/2/plan.txt': 'second version', 'post/4/-odd name é.txt': 'odd', 'post/5/new.txt': 'new' }
      execFileSync('pg_dump', ['-Fc', '-f', path.join(backups, `agora-${day3}.dump`), inDb(source)])
      night(day3, third, fs.readFileSync(path.join(backups, `agora-${day3}.dump`)))
      // changes are counted since the full file, so plan.txt and new.txt
      expect(await works('upload', day3)).to.match(/2 new or changed upload/)

      // Names show nothing but dates, and the contents are scrambled
      const names = kdrive.names()
      expect(names).to.have.length(3)
      for (const name of names) expect(name).to.match(/^agora-offsite-[\d-]+-(full|changes-[\d-]+)\.tar\.gpg$/)
      for (const id of kdrive.children(FOLDER)) {
        const data = kdrive.files[id].data
        for (const secret of ['second version', 'made-up-cookie-secret', 'plan.txt', 'files.json', TOKEN, PASSWORD]) {
          expect(data.includes(secret)).to.equal(false)
        }
      }
      const calledWith = fs.readFileSync(seen, 'utf8')
      expect(calledWith).to.contain('--passphrase-fd')
      expect(calledWith).to.not.contain(PASSWORD)
      expect(calledWith).to.not.contain(TOKEN)
      expect(fs.existsSync(path.join(backups, '.offsite-last-done'))).to.equal(true)
      expect(fs.readdirSync(path.join(backups, '.offsite-kdrive'))).to.deep.equal(['base.json.gpg'])

      expect(await works('list')).to.contain('In total: 3 file(s)')

      const out = path.join(tmp, 'restore')
      await works('fetch', out)
      expect(filesIn(path.join(out, 'uploads'))).to.deep.equal(filesIn(path.join(backups, `uploads-${day3}`)))
      expect(fs.readFileSync(path.join(out, 'settings/backend.env'), 'utf8')).to.contain('made-up-cookie-secret')
      expect(fs.readdirSync(out).sort()).to.deep.equal([`agora-${day3}.dump`, 'settings', 'uploads'])
      execFileSync('pg_restore', ['--exit-on-error', '--no-owner', '-d', inDb(target), path.join(out, `agora-${day3}.dump`)])
      expect(rows(inDb(target))).to.equal(rows(inDb(source)))
      expect(rows(inDb(target))).to.contain('written on the third day')

      // An earlier night, asked for by date
      const older = path.join(tmp, 'older')
      await works('fetch', older, day2)
      expect(filesIn(path.join(older, 'uploads'))).to.deep.equal(filesIn(path.join(backups, `uploads-${day2}`)))

      // and never on top of an earlier fetch
      await fails(/not empty/, 'fetch', older, day1)
    } finally {
      psql(url, `drop database if exists ${source}`)
      psql(url, `drop database if exists ${target}`)
    }
  })

  it('check writes, reads back and removes a test file', async () => {
    expect(await works('check')).to.contain('It works')
    expect(kdrive.names()).to.deep.equal([])
  })

  it('check fails when the folder list gives another size for the test file', async () => {
    kdrive.listSize = 1
    await fails(/does not show the right size for the test file/, 'check')
    expect(kdrive.names()).to.deep.equal([])
  })

  it('refuses a file in which one byte was changed', async () => {
    night(daysAgo(0), { 'a.txt': 'a' })
    await works('upload', daysAgo(0))
    const data = kdrive.files[kdrive.children(FOLDER)[0]].data
    data[Math.floor(data.length / 2)] ^= 1
    const out = path.join(tmp, 'restore')
    await fails(/could not decrypt/, 'fetch', out)
    expect(fs.readdirSync(out)).to.deep.equal([])
  })

  it('stops early, and says so, when there is not enough free disk space', async () => {
    night(daysAgo(0), { 'a.txt': 'a' })
    extraEnv = { AGORA_TEST_FREE_BYTES: '1000' }
    await fails(/not enough free disk space to make tonight's copy/, 'upload', daysAgo(0))
    expect(kdrive.names()).to.deep.equal([])
    extraEnv = {}
    await works('upload', daysAgo(0))
    extraEnv = { AGORA_TEST_FREE_BYTES: '1000' }
    const out = path.join(tmp, 'restore')
    await fails(/not enough free disk space to fetch this copy/, 'fetch', out)
    expect(fs.readdirSync(out)).to.deep.equal([])
  })

  it('refuses when kDrive does not say which folder holds the backup folder', async () => {
    night(daysAgo(0), { 'a.txt': 'a' })
    delete kdrive.files[FOLDER].parent
    await fails(/did not say which folder holds folder 500/, 'upload', daysAgo(0))
    await fails(/did not say which folder holds folder 500/, 'check')
    expect(kdrive.calls.filter(c => !c.call.startsWith('GET'))).to.have.length(0)
  })

  it('refuses a wrong password, and leaves nothing half restored', async () => {
    night(daysAgo(0), { 'a.txt': 'a' })
    await works('upload', daysAgo(0))
    writeConf({ OFFSITE_PASSWORD: 'another made-up password' })
    const out = path.join(tmp, 'restore')
    await fails(/could not decrypt. Is OFFSITE_PASSWORD the same/, 'fetch', out)
    expect(fs.readdirSync(out)).to.deep.equal([])
  })

  it('makes a new full file when the password changed, or the old full file is gone or too old', async () => {
    night(daysAgo(3), { 'a.txt': 'a' })
    await works('upload', daysAgo(3))
    writeConf({ OFFSITE_PASSWORD: 'another made-up password' })
    night(daysAgo(2), { 'a.txt': 'a' })
    expect(await works('upload', daysAgo(2))).to.contain('(full:')
    for (const id of kdrive.children(FOLDER)) kdrive.files[id].status = 'trashed'
    night(daysAgo(1), { 'a.txt': 'a' })
    expect(await works('upload', daysAgo(1))).to.contain('(full:')
    writeConf({ OFFSITE_PASSWORD: 'another made-up password', OFFSITE_FULL_EVERY_DAYS: '1' })
    night(daysAgo(0), { 'a.txt': 'a' })
    expect(await works('upload', daysAgo(0))).to.contain('(full:')
  })

  it('cleans up only its own old files, and keeps every full file a kept night needs', async () => {
    const [old, older, base, recent] = [daysAgo(40), daysAgo(50), daysAgo(33), daysAgo(29)]
    const baseStamp = base
    for (const name of [ours(older), ours(old, '023000', older), ours(base), ours(recent, '023000', baseStamp),
      'agora-2020-01-01.dump', 'agora-offsite-2020-01-01-notes.txt', 'holiday.jpg']) kdrive.add(FOLDER, name, 'x')
    kdrive.add(101, ours(older), 'the same name in another folder')
    night(daysAgo(0), { 'a.txt': 'a' })
    expect(await works('upload', daysAgo(0))).to.contain('2 old file(s) removed')
    const left = kdrive.names()
    expect(left).to.include.members([ours(base), ours(recent, '023000', baseStamp), 'agora-2020-01-01.dump', 'agora-offsite-2020-01-01-notes.txt', 'holiday.jpg'])
    expect(left).to.not.include(ours(older))
    expect(left).to.not.include(ours(old, '023000', older))
    expect(left).to.have.length(6)
    expect(kdrive.names(101)).to.have.length(1)
  })

  for (const status of [429, 500]) {
    it(`tries again when kDrive answers ${status}`, async () => {
      night(daysAgo(0), { 'a.txt': 'a' })
      let left = 2
      kdrive.trouble = call => call === 'POST /3/drive/7/upload' && left-- > 0 ? status : null
      await works('upload', daysAgo(0))
      expect(kdrive.names()).to.have.length(1)
    })

    it(`fails, and removes nothing, when kDrive keeps answering ${status}`, async () => {
      kdrive.add(FOLDER, ours(daysAgo(50)), 'x')
      kdrive.add(FOLDER, ours(daysAgo(45)), 'x')
      night(daysAgo(0), { 'a.txt': 'a' })
      kdrive.trouble = call => call === 'POST /3/drive/7/upload' ? status : null
      await fails(/Off-server copy failed: kDrive/, 'upload', daysAgo(0))
      expect(kdrive.names()).to.have.length(2)
      expect(trashedCalls()).to.have.length(0)
      expect(fs.existsSync(path.join(backups, '.offsite-last-done'))).to.equal(false)
      expect(fs.existsSync(path.join(backups, `agora-${daysAgo(0)}.dump`))).to.equal(true)
      expect(fs.readdirSync(path.join(backups, '.offsite-kdrive'))).to.deep.equal([])
    })
  }

  it('fails, and removes nothing, when the upload breaks halfway', async () => {
    kdrive.add(FOLDER, ours(daysAgo(50)), 'x')
    night(daysAgo(0), { 'big.bin': crypto.randomBytes(8 * 1024 * 1024) })
    kdrive.trouble = call => call === 'POST /3/drive/7/upload' ? 'cut' : null
    await fails(/Off-server copy failed: kDrive could not be reached/, 'upload', daysAgo(0))
    expect(kdrive.names()).to.deep.equal([ours(daysAgo(50))])
    expect(trashedCalls()).to.have.length(0)
  })

  it('sends a big file in pieces, and starts over when a piece fails', async () => {
    const big = crypto.randomBytes(70 * 1024 * 1024)
    night(daysAgo(0), { 'big.bin': big })
    let failed = false
    kdrive.trouble = (call, url) => {
      if (failed || !call.endsWith('/chunk') || url.searchParams.get('chunk_number') !== '3') return null
      failed = true
      return 500
    }
    await works('upload', daysAgo(0))
    expect(failed).to.equal(true)
    expect(kdrive.names()).to.have.length(1)
    const out = path.join(tmp, 'restore')
    await works('fetch', out)
    expect(fs.readFileSync(path.join(out, 'uploads/big.bin')).equals(big)).to.equal(true)
  })

  it('does not count a file that kDrive stored shorter', async () => {
    night(daysAgo(0), { 'a.txt': 'a' })
    const add = kdrive.add
    kdrive.add = (parent, name, data) => add(parent, name, data.subarray(0, data.length - 1))
    try {
      await fails(/did not store .* completely/, 'upload', daysAgo(0))
    } finally {
      kdrive.add = add
    }
    expect(kdrive.names()).to.deep.equal([])
  })

  it('fails without a kDrive key, and takes one from the settings file on a new server', async () => {
    writeEnv({ AGORA_KDRIVE_TOKEN: '' })
    night(daysAgo(0), { 'a.txt': 'a' })
    await fails(/no kDrive key/, 'upload', daysAgo(0))
    expect(kdrive.calls).to.have.length(0)
    writeConf({ OFFSITE_KDRIVE_TOKEN: TOKEN })
    await works('upload', daysAgo(0))
    fs.rmSync(path.join(appDir, 'apps/backend/.env'))
    writeConf({ OFFSITE_KDRIVE_TOKEN: TOKEN, OFFSITE_KDRIVE_DRIVE_ID: '7' })
    await works('fetch', path.join(tmp, 'restore'))
  })

  it('sends nothing without a password, or unencrypted', async () => {
    night(daysAgo(0), { 'a.txt': 'a' })
    writeConf({ OFFSITE_PASSWORD: '' })
    await fails(/OFFSITE_PASSWORD must be at least 12/, 'upload', daysAgo(0))
    writeConf({ OFFSITE_ENCRYPT: 'no' })
    await fails(/always encrypted/, 'upload', daysAgo(0))
    expect(kdrive.calls).to.have.length(0)
  })

  it('refuses a folder that is, is inside, or holds the circles\' folder', async () => {
    night(daysAgo(0), { 'a.txt': 'a' })
    for (const folder of [CIRCLES, 101]) {
      writeConf({ OFFSITE_KDRIVE_FOLDER_ID: folder })
      await fails(/is the circles' folder or inside it/, 'upload', daysAgo(0))
      await fails(/is the circles' folder or inside it/, 'check')
    }
    writeConf({ OFFSITE_KDRIVE_FOLDER_ID: 2 })
    await fails(/the circles' folder is inside the backup folder/, 'upload', daysAgo(0))
    writeConf({ OFFSITE_KDRIVE_FOLDER_ID: 1 })
    await fails(/must be the number of a folder made for the backups/, 'upload', daysAgo(0))
    expect(kdrive.calls.filter(c => !c.call.startsWith('GET'))).to.have.length(0)
  })

  it('says plainly when the folder number is wrong or the folder is in the bin', async () => {
    night(daysAgo(0), { 'a.txt': 'a' })
    writeConf({ OFFSITE_KDRIVE_FOLDER_ID: 999 })
    await fails(/no folder with number 999/, 'upload', daysAgo(0))
    writeConf()
    kdrive.files[FOLDER].status = 'trashed'
    await fails(/in the bin/, 'upload', daysAgo(0))
    expect(kdrive.calls.filter(c => !c.call.startsWith('GET'))).to.have.length(0)
  })

  it('does nothing without a settings file', async () => {
    fs.rmSync(conf)
    expect(await works('upload')).to.contain('not set up')
    expect(kdrive.calls).to.have.length(0)
  })
})
