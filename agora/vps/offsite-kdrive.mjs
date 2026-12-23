/**
 * Agora: the kDrive side of the off-server backup (OFFSITE_TARGET=kdrive).
 * Run by agora/vps/offsite-backup.sh, not by hand. It needs no database, no
 * Redis and no running web app: only Node, tar, gpg and lib/agora/kdrive.js.
 *
 *   node offsite-kdrive.mjs check
 *   node offsite-kdrive.mjs list
 *   node offsite-kdrive.mjs upload <date>
 *   node offsite-kdrive.mjs fetch <folder> [date]
 *
 * Secrets come in on file descriptor 3, three lines: the encryption password,
 * then the kDrive token and drive number from the settings file (both may be
 * empty, then apps/backend/.env is used). So they are never in the list of
 * running programs, and are never printed.
 *
 * What is stored, one file per night, named only by date and time:
 *   agora-offsite-<day>-<time>-full.tar.gpg
 *       the database, the settings files and ALL uploads
 *   agora-offsite-<day>-<time>-changes-<day>-<time of the full>.tar.gpg
 *       the database, the settings files, and the uploads that are new or
 *       changed since that full file (not since the night before)
 * So a restore needs at most two files, and the names say which. Every file
 * also holds files.json: the list of all uploads of that night.
 */
import { spawn } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import { pipeline } from 'stream/promises'
import { fileURLToPath } from 'url'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const Kdrive = require('../../apps/backend/lib/agora/kdrive.js')

const APP_DIR = process.env.AGORA_OFFSITE_APP_DIR || path.resolve(here, '../..')
const BACKUP_DIR = process.env.AGORA_BACKUP_DIR || '/var/backups/agora'
const STATE_DIR = path.join(BACKUP_DIR, '.offsite-kdrive')
const RETRY_WAITS = (process.env.AGORA_OFFSITE_RETRY_SECONDS || '10,30,90').split(',').map(Number)
const NAME = /^agora-offsite-(\d{4}-\d\d-\d\d)-(\d{6})-(?:full|changes-(\d{4}-\d\d-\d\d)-(\d{6}))\.tar\.gpg$/

class Failure extends Error {}
const fail = message => { throw new Failure(message) }
const say = message => console.log(`Off-server copy: ${message}`)

const secrets = { password: '' }
const temporary = []
let gpgHome = null

/* ----------------------------------------------------------------------- */
/* Settings                                                                 */
/* ----------------------------------------------------------------------- */

/** NAME=value lines of apps/backend/.env, read the way dotenv does it for these values. */
function backendEnv () {
  const file = path.join(APP_DIR, 'apps/backend/.env')
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return {}
    fail(`cannot read ${file} (${e.code}).`)
  }
  const values = {}
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?(AGORA_KDRIVE_[A-Z_]+)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    const quoted = /^(["'])(.*?)\1/.exec(m[2])
    values[m[1]] = quoted ? quoted[2] : m[2].replace(/\s+#.*$/, '').trim()
  }
  return values
}

let circlesFolder = null
let backupFolder = null

function readSettings () {
  let lines = []
  try {
    lines = fs.readFileSync(3, 'utf8').split('\n')
  } catch (e) {
    fail('run this through offsite-backup.sh.')
  }
  const [password = '', confToken = '', confDrive = ''] = lines
  const env = backendEnv()
  const token = confToken || env.AGORA_KDRIVE_TOKEN || ''
  const drive = confDrive || env.AGORA_KDRIVE_DRIVE_ID || ''
  if (password.length < 12) fail('OFFSITE_PASSWORD must be at least 12 characters. Nothing is sent to kDrive without it.')
  if (!token) fail('no kDrive key. Fill in AGORA_KDRIVE_TOKEN in apps/backend/.env, or OFFSITE_KDRIVE_TOKEN in the settings file.')
  if (!/^\d{1,12}$/.test(drive)) fail('no kDrive drive number. Fill in AGORA_KDRIVE_DRIVE_ID in apps/backend/.env, or OFFSITE_KDRIVE_DRIVE_ID in the settings file.')
  backupFolder = Kdrive.idFrom(process.env.AGORA_OFFSITE_FOLDER)
  if (!backupFolder || backupFolder === '1') fail('OFFSITE_KDRIVE_FOLDER_ID must be the number of a folder made for the backups.')
  circlesFolder = Kdrive.idFrom(env.AGORA_KDRIVE_ROOT_FOLDER_ID)
  secrets.password = password
  // kdrive.js reads its settings from the environment of this program only. It
  // insists on a circles' folder, which this program never uses.
  process.env.AGORA_KDRIVE_TOKEN = token
  process.env.AGORA_KDRIVE_DRIVE_ID = drive
  process.env.AGORA_KDRIVE_ROOT_FOLDER_ID = circlesFolder || '1'
  // Agora itself may be using the same key, so stay well under kDrive's limit.
  Kdrive.setPacing({ perMinute: 30 })
}

/* ----------------------------------------------------------------------- */
/* kDrive                                                                   */
/* ----------------------------------------------------------------------- */

const sleep = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000))

/** Is it worth trying again: kDrive busy, broken or out of reach. */
function passing (err) {
  return ['rate_limited', 'kdrive', 'network'].includes(err.code) || /ECONNRESET|EPIPE|ETIMEDOUT|PREMATURE_CLOSE/.test(err.code || '')
}

async function retry (job) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await job(attempt)
    } catch (err) {
      if (!passing(err) || attempt >= RETRY_WAITS.length) throw err
      say(`kDrive did not answer well, trying again in ${RETRY_WAITS[attempt]} seconds.`)
      await sleep(RETRY_WAITS[attempt])
    }
  }
}

/**
 * The backup folder must be a real folder that is not the circles' folder, not
 * inside it, and does not hold it: members see what is in the circles' folder.
 */
async function checkFolder () {
  const info = async id => {
    try {
      return await retry(() => Kdrive.fileInfo(id))
    } catch (e) {
      if (e.code !== 'not_found') throw e
      fail(`kDrive has no folder with number ${id}. Check OFFSITE_KDRIVE_FOLDER_ID (and AGORA_KDRIVE_ROOT_FOLDER_ID).`)
    }
  }
  // Without a parent it cannot be told where a folder is, so then nothing is sent.
  const parentOf = (item, id) => {
    const parent = Number(item.parent_id)
    if (!Number.isInteger(parent) || parent < 1) fail(`kDrive did not say which folder holds folder ${id}, so it cannot be checked that members cannot see the backups.`)
    return parent
  }
  const chain = async start => {
    const ids = [start]
    let item = await info(start)
    for (let depth = 0; parentOf(item, ids[ids.length - 1]) > 1; depth++) {
      if (depth >= 40) fail('the folders in kDrive are nested too deep to check.')
      ids.push(String(item.parent_id))
      if (String(item.parent_id) === circlesFolder) break
      item = await info(item.parent_id)
    }
    return ids
  }
  const folder = await info(backupFolder)
  if (folder.type !== 'dir' || /trash/.test(folder.status || '')) fail(`OFFSITE_KDRIVE_FOLDER_ID (${backupFolder}) is not a folder, or it is in the bin.`)
  if (!circlesFolder) {
    say('note: AGORA_KDRIVE_ROOT_FOLDER_ID is not set, so there is no circles\' folder to keep away from.')
    return
  }
  if ((await chain(backupFolder)).includes(circlesFolder)) {
    fail(`the backup folder ${backupFolder} is the circles' folder or inside it (AGORA_KDRIVE_ROOT_FOLDER_ID ${circlesFolder}). Members could see it. Make a folder elsewhere in kDrive.`)
  }
  if ((await chain(circlesFolder)).includes(backupFolder)) {
    fail(`the circles' folder is inside the backup folder ${backupFolder}. Make a separate folder for the backups.`)
  }
}

/** Our own backup files in the folder, oldest first. Everything else is never touched. */
async function backups () {
  const items = await retry(() => Kdrive.listFolder(backupFolder))
  return items
    .filter(f => f.type === 'file' && !/trash/.test(f.status || '') && NAME.test(f.name))
    .map(f => {
      const [, day, time, baseDay, baseTime] = NAME.exec(f.name)
      return {
        id: String(f.id),
        name: f.name,
        size: Number(f.size),
        day,
        stamp: `${day}-${time}`,
        base: baseDay ? `agora-offsite-${baseDay}-${baseTime}-full.tar.gpg` : null
      }
    })
    .sort((a, b) => a.stamp < b.stamp ? -1 : 1)
}

/** Uploads a local file and checks that kDrive holds all of it. */
async function store (file, name) {
  const size = fs.statSync(file).size
  const id = await retry(async attempt => {
    if (attempt) {
      // The answer may have been lost after kDrive saved the file.
      const there = await Kdrive.childByName(backupFolder, name)
      if (there && Number(there.size) === size) return there.id
      if (there) await Kdrive.trash(there.id)
    }
    const stream = fs.createReadStream(file)
    try {
      return (await Kdrive.upload({ folderId: backupFolder, name, size, stream })).id
    } finally {
      stream.destroy()
    }
  })
  const stored = await retry(() => Kdrive.fileInfo(id))
  if (stored.name !== name || Number(stored.size) !== size) {
    await Kdrive.trash(id).catch(() => {})
    fail(`kDrive did not store ${name} completely (${stored.size} of ${size} bytes).`)
  }
  return { id: String(id), size }
}

async function download (item, file) {
  await retry(async () => {
    await pipeline(await Kdrive.openDownload(item.id), fs.createWriteStream(file, { mode: 0o600 }))
    const got = fs.statSync(file).size
    if (got !== item.size) throw new Kdrive.KdriveError('kdrive', `the download of ${item.name} stopped early (${got} of ${item.size} bytes).`)
  })
}

/* ----------------------------------------------------------------------- */
/* gpg and tar                                                              */
/* ----------------------------------------------------------------------- */

/** The environment for gpg and tar: without the kDrive key that kdrive.js reads from ours. */
function cleanEnv () {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('AGORA_KDRIVE_')))
}

function finished (child, what) {
  return new Promise((resolve, reject) => {
    let errors = ''
    if (child.stderr) child.stderr.on('data', d => { errors = (errors + d).slice(-500) })
    child.on('error', e => reject(new Failure(`${what} could not be started (${e.code}).`)))
    child.on('close', code => code === 0 ? resolve() : reject(new Failure(`${what} failed: ${errors.trim().split('\n').pop() || `code ${code}`}`)))
  })
}

/** gpg with the password on its file descriptor 3, and a key folder of its own. */
function gpg (args, stdin = 'ignore') {
  if (!gpgHome) gpgHome = temporaryDir(os.tmpdir())
  const child = spawn('gpg', ['--homedir', gpgHome, '--batch', '--no-tty', '--quiet', '--pinentry-mode', 'loopback',
    '--no-symkey-cache', '--passphrase-fd', '3', ...args], { env: cleanEnv(), stdio: [stdin, 'ignore', 'pipe', 'pipe'] })
  child.stdio[3].on('error', () => {})
  child.stdio[3].end(`${secrets.password}\n`)
  return child
}

// AES256 with OCB: a changed, cut off or wrongly unlocked file is refused.
const ENCRYPT = ['--symmetric', '--cipher-algo', 'AES256', '--force-ocb', '--compress-algo', 'none',
  '--s2k-mode', '3', '--s2k-digest-algo', 'SHA512', '--s2k-count', '65011712']

async function encrypt (file, out) {
  await finished(gpg([...ENCRYPT, '--output', out, file]), 'encrypting')
}

async function decrypt (file, out) {
  try {
    await finished(gpg(['--output', out, '--decrypt', file]), 'decrypting')
  } catch (e) {
    fs.rmSync(out, { force: true })
    fail('could not decrypt. Is OFFSITE_PASSWORD the same as when the copy was made? (Or the file is damaged.)')
  }
}

/** Packs the listed paths (relative to dir) and encrypts them on the way, so no readable archive is written. */
async function pack (dir, names, out) {
  const list = path.join(dir, '.list')
  fs.writeFileSync(list, names.map(n => `${n}\0`).join(''))
  const tar = spawn('tar', ['-C', dir, '--null', '--verbatim-files-from', '--no-recursion', '-cf', '-', '-T', list], { env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
  const enc = gpg([...ENCRYPT, '--output', out], 'pipe')
  enc.stdin.on('error', () => {})
  tar.stdout.pipe(enc.stdin)
  await Promise.all([finished(tar, 'packing'), finished(enc, 'encrypting')])
}

async function unpack (file, dir) {
  fs.mkdirSync(dir, { recursive: true })
  await finished(spawn('tar', ['-C', dir, '--no-same-owner', '-xf', file], { env: cleanEnv(), stdio: ['ignore', 'ignore', 'pipe'] }), 'unpacking')
}

/* ----------------------------------------------------------------------- */
/* Helpers                                                                  */
/* ----------------------------------------------------------------------- */

function temporaryDir (parent) {
  const dir = fs.mkdtempSync(path.join(parent, 'agora-tmp-'))
  temporary.push(dir)
  return dir
}

async function hashOf (file) {
  const hash = crypto.createHash('sha256')
  for await (const part of fs.createReadStream(file)) hash.update(part)
  return hash.digest('hex')
}

/** Every file under dir: { p: relative path, s: size, h: sha256 }. */
async function inventory (dir, prefix = '') {
  const found = []
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const p = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) found.push(...await inventory(dir, p))
    else if (entry.isFile()) found.push({ p, s: fs.statSync(path.join(dir, p)).size, h: await hashOf(path.join(dir, p)) })
  }
  return found
}

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)

/** Stops early, and says so plainly, when the disk cannot hold what is about to be written. */
function needSpace (dir, bytes, what) {
  const disk = fs.statfsSync(dir)
  const free = Number(disk.bavail) * Number(disk.bsize)
  const mb = n => Math.ceil(n / 1e6)
  if (free < bytes) fail(`not enough free disk space to ${what}: about ${mb(bytes)} MB is needed in ${dir}, ${mb(free)} MB is free. Free some space and try again.`)
}

const SPARE_BYTES = 20e6

/* ----------------------------------------------------------------------- */
/* upload                                                                   */
/* ----------------------------------------------------------------------- */

/**
 * The full file the next night can build on, or null when a new one is due:
 * remembered on this server, still in kDrive, made with today's password, and
 * not older than OFFSITE_FULL_EVERY_DAYS.
 */
async function currentBase (day, stored, work) {
  const state = path.join(STATE_DIR, 'base.json.gpg')
  if (!fs.existsSync(state)) return null
  let base
  try {
    await decrypt(state, path.join(work, 'base.json'))
    base = JSON.parse(fs.readFileSync(path.join(work, 'base.json'), 'utf8'))
  } catch (e) {
    return null
  }
  const there = stored.find(f => f.name === base.name && !f.base)
  if (!there || there.size !== base.size || base.folder !== backupFolder || !Array.isArray(base.uploads)) return null
  const age = daysBetween(there.day, day)
  return age >= 0 && age < Number(process.env.AGORA_OFFSITE_FULL_EVERY || 7) ? base : null
}

async function upload (day) {
  await checkFolder()
  const dump = path.join(BACKUP_DIR, `agora-${day}.dump`)
  const snapshot = path.join(BACKUP_DIR, `uploads-${day}`)
  if (!fs.existsSync(dump)) fail(`${dump} does not exist. Run backup.sh first.`)

  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 })
  // Left behind by a run that was killed. Only one upload runs at a time.
  for (const old of fs.readdirSync(STATE_DIR)) {
    if (old.startsWith('agora-tmp-')) fs.rmSync(path.join(STATE_DIR, old), { recursive: true, force: true })
  }
  const work = temporaryDir(STATE_DIR)
  const stage = path.join(work, 'stage')
  fs.mkdirSync(path.join(stage, 'settings'), { recursive: true })

  const before = await backups()
  const base = await currentBase(day, before, work)
  const names = ['files.json', 'database.dump']
  let what = 'database'
  for (const app of ['backend', 'web']) {
    const file = path.join(APP_DIR, `apps/${app}/.env`)
    if (!fs.existsSync(file)) continue
    fs.copyFileSync(file, path.join(stage, `settings/${app}.env`))
    names.push(`settings/${app}.env`)
    what += `, ${app} settings`
  }
  let uploads = null
  let changed = []
  if (fs.existsSync(snapshot)) {
    fs.symlinkSync(path.resolve(snapshot), path.join(stage, 'uploads'))
    uploads = await inventory(snapshot)
    const known = new Map(base ? base.uploads.map(f => [f.p, f.h]) : [])
    changed = uploads.filter(f => known.get(f.p) !== f.h).map(f => f.p)
    names.push(...changed.map(p => `uploads/${p}`))
    what += base ? `, ${changed.length} new or changed upload(s)` : `, all ${uploads.length} upload(s)`
  }

  // A copy of the database, then the encrypted file holding it and the changed uploads.
  const dumpBytes = fs.statSync(dump).size
  const uploadBytes = uploads ? uploads.filter(f => changed.includes(f.p)).reduce((sum, f) => sum + f.s, 0) : 0
  needSpace(work, 2 * dumpBytes + uploadBytes + SPARE_BYTES, 'make tonight\'s copy')
  fs.copyFileSync(dump, path.join(stage, 'database.dump'))

  const now = new Date()
  const stamp = `${day}-${now.toISOString().slice(11, 19).replace(/:/g, '')}`
  const full = !base
  const name = `agora-offsite-${stamp}-${full ? 'full' : `changes-${NAME.exec(base.name)[1]}-${NAME.exec(base.name)[2]}`}.tar.gpg`
  fs.writeFileSync(path.join(stage, 'files.json'), JSON.stringify({ version: 1, day, uploads, changed }))
  const archive = path.join(work, name)
  await pack(stage, names, archive)
  const stored = await store(archive, name)

  // Only a full file with uploads can be built on.
  if (full && uploads) {
    const state = path.join(work, 'state.json')
    fs.writeFileSync(state, JSON.stringify({ name, size: stored.size, folder: backupFolder, uploads }))
    await encrypt(state, `${state}.gpg`)
    fs.renameSync(`${state}.gpg`, path.join(STATE_DIR, 'base.json.gpg'))
  }

  const removed = await cleanUp(stored.id, base && base.name)
  fs.writeFileSync(path.join(BACKUP_DIR, '.offsite-last-done'), '')
  say(`done for ${day} (${full ? 'full' : 'changes'}: ${what}) to kDrive folder ${backupFolder}, encrypted: yes, kept ${process.env.AGORA_OFFSITE_KEEP_DAYS} days, ${removed} old file(s) removed.`)
}

/**
 * Moves to kDrive's bin what is older than the cutoff, decided by the date in
 * the name. Kept whatever their age: tonight's file, the newest full file, and
 * every full file that a kept file needs.
 */
async function cleanUp (justStored, itsFull) {
  const cutoff = process.env.AGORA_OFFSITE_CUTOFF
  if (!/^\d{4}-\d\d-\d\d$/.test(cutoff)) fail('no date to clean up by.')
  const all = await backups()
  const keep = new Set(all.filter(f => f.day >= cutoff || f.id === justStored).map(f => f.name))
  const newestFull = all.filter(f => !f.base).pop()
  if (newestFull) keep.add(newestFull.name)
  if (itsFull) keep.add(itsFull)
  for (const f of all) if (f.base && keep.has(f.name)) keep.add(f.base)
  let removed = 0
  try {
    for (const f of all) {
      if (keep.has(f.name)) continue
      await retry(() => Kdrive.trash(f.id))
      removed++
    }
  } catch (e) {
    fail(`tonight's copy is stored, but old copies could not be removed: ${e.message}`)
  }
  return removed
}

/* ----------------------------------------------------------------------- */
/* check, list, fetch                                                       */
/* ----------------------------------------------------------------------- */

async function check () {
  console.log(`Settings read. kDrive folder ${backupFolder}, encrypted: yes, kept ${process.env.AGORA_OFFSITE_KEEP_DAYS} days.`)
  await checkFolder()
  const work = temporaryDir(os.tmpdir())
  const word = `agora-check-${crypto.randomBytes(8).toString('hex')}`
  const plain = path.join(work, 'word')
  fs.writeFileSync(plain, word)
  await encrypt(plain, `${plain}.gpg`)
  const name = `agora-offsite-check-${Date.now()}.gpg`
  const stored = await store(`${plain}.gpg`, name)
  try {
    // The clean-up and the nightly check go by the size in the folder's list, so that must be right too.
    const listed = (await retry(() => Kdrive.listFolder(backupFolder))).find(f => String(f.id) === stored.id)
    if (!listed || Number(listed.size) !== stored.size) {
      fail(`kDrive's list of the folder does not show the right size for the test file (${listed ? listed.size : 'not listed'} instead of ${stored.size} bytes).`)
    }
    await download({ ...stored, name }, `${plain}.back`)
    await decrypt(`${plain}.back`, `${plain}.out`)
    if (fs.readFileSync(`${plain}.out`, 'utf8') !== word) fail('wrote a test file but read back something else.')
  } finally {
    await Kdrive.trash(stored.id).catch(() => say(`could not remove the test file ${name}.`))
  }
  console.log('It works: a test file was written, read back and removed.')
}

async function list () {
  const all = await backups()
  console.log('Copies in kDrive (date and time, kind, size in bytes, file name):')
  for (const f of all) console.log(`  ${f.stamp}  ${f.base ? 'changes' : 'full   '}  ${f.size}  ${f.name}`)
  console.log(`In total: ${all.length} file(s), ${all.reduce((sum, f) => sum + f.size, 0)} bytes.`)
}

async function fetch (target, day) {
  const all = await backups()
  const night = all.filter(f => !day || f.day === day).pop()
  if (!night) fail(day ? `no copy of ${day} in kDrive folder ${backupFolder}.` : `no copy found in kDrive folder ${backupFolder}.`)
  const base = night.base ? all.find(f => f.name === night.base) : null
  if (night.base && !base) fail(`${night.name} needs ${night.base}, which is not in the folder (look in kDrive's bin).`)

  for (const part of ['uploads', 'settings']) {
    const dir = path.join(target, part)
    if (fs.existsSync(dir) && fs.readdirSync(dir).length) fail(`${dir} is not empty. Fetch into a new folder.`)
  }
  fs.mkdirSync(target, { recursive: true, mode: 0o700 })
  // The downloaded file, the unpacked files and the restored copy are there side by side.
  needSpace(target, 3 * (night.size + (base ? base.size : 0)) + SPARE_BYTES, 'fetch this copy')
  const work = temporaryDir(target)
  const open = async (item, dir) => {
    console.log(`Fetching ${item.name}`)
    await download(item, path.join(work, 'file.gpg'))
    await decrypt(path.join(work, 'file.gpg'), path.join(work, 'file.tar'))
    await unpack(path.join(work, 'file.tar'), dir)
    fs.rmSync(path.join(work, 'file.gpg'))
    fs.rmSync(path.join(work, 'file.tar'))
    return JSON.parse(fs.readFileSync(path.join(dir, 'files.json'), 'utf8'))
  }
  const tonight = path.join(work, 'night')
  const older = path.join(work, 'base')
  const manifest = await open(night, tonight)
  if (base) await open(base, older)

  fs.copyFileSync(path.join(tonight, 'database.dump'), path.join(target, `agora-${manifest.day}.dump`))
  if (fs.existsSync(path.join(tonight, 'settings'))) fs.cpSync(path.join(tonight, 'settings'), path.join(target, 'settings'), { recursive: true })
  if (manifest.uploads) {
    const out = path.resolve(target, 'uploads')
    fs.mkdirSync(out, { recursive: true })
    const changed = new Set(manifest.changed)
    for (const file of manifest.uploads) {
      const to = path.resolve(out, file.p)
      if (!to.startsWith(out + path.sep)) fail('the list of uploads holds a path outside the uploads folder.')
      const from = path.join(!base || changed.has(file.p) ? tonight : older, 'uploads', file.p)
      if (!fs.existsSync(from) || await hashOf(from) !== file.h) fail(`an upload is missing or damaged in the copy: ${file.p}`)
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.copyFileSync(from, to)
    }
    console.log(`  ${manifest.uploads.length} upload(s), each one checked.`)
  } else {
    console.log('  No uploads stored.')
  }
  console.log(`Done. In ${target}: agora-${manifest.day}.dump, uploads/, settings/. Next steps: "Restoring" in README-AGORA.md.`)
}

/* ----------------------------------------------------------------------- */

function tidy () {
  if (gpgHome) {
    // Only the helper of our own key folder.
    try { require('child_process').execFileSync('gpgconf', ['--homedir', gpgHome, '--kill', 'all'], { env: cleanEnv(), stdio: 'ignore' }) } catch (e) {}
  }
  for (const dir of temporary) fs.rmSync(dir, { recursive: true, force: true })
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { tidy(); process.exit(1) })

const [command, first, second] = process.argv.slice(2)
try {
  readSettings()
  if (command === 'check') await check()
  else if (command === 'list') await list()
  else if (command === 'upload') await upload(first)
  else if (command === 'fetch') await fetch(first, second)
  else fail('unknown command.')
} catch (err) {
  // Our own messages and kdrive.js's hold no key or password.
  console.error(`Off-server copy failed: ${err.message}`)
  process.exitCode = 1
} finally {
  tidy()
}
