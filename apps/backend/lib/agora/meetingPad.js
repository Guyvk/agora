import { cleanText, TEXT_MAX } from './meetingChat'
import { guestLabel, rateLimiter, canUseGuestLink, canManageGuestLink } from './meetingGuests'

/**
 * Agora: the agenda of a meeting and the shared notes next to the call.
 *
 * The agenda belongs to the meeting (the event post), so points can be added
 * before anyone is in the room. Notes belong to one meeting session, like the
 * chat, and are only for the people who may read and write that chat: the
 * callers (MeetingController through AgoraMeetingPadController, and
 * MeetingGuestController) check that before calling anything here.
 *
 * Text is stored as plain text and escaped wherever it is shown.
 */

const TITLE_MAX = 200
const PERSON_MAX = 80
const MINUTES_MAX = 600
const POINTS_PER_MEETING = 100
const NOTES_PER_PERSON = 300
const NOTES_PER_MEETING = 1000
const COLOURS = 8
const AGENDA_WRITES_PER_MINUTE = 60
const NOTE_WRITES_PER_MINUTE = 90
const ID = /^\d{1,18}$/
const CLIENT_KEY = /^[A-Za-z0-9-]{8,64}$/

const knex = () => bookshelf.knex
const fail = (status, error, extra = {}) => ({ status, error, ...extra })

/** One line of text of at most `max` characters, or null. */
function oneLine (raw, max) {
  if (typeof raw !== 'string') return null
  const text = (cleanText(raw.slice(0, TEXT_MAX)) || '').replace(/\s+/g, ' ').trim()
  return text && raw.length <= TEXT_MAX && text.length <= max ? text : null
}

/**
 * What this member may do with the agenda. Reading is for everyone who can see
 * the meeting (checked by the caller); changing needs membership of its circle.
 */
async function rights (userId, post, session = null) {
  const member = await canUseGuestLink(userId, post)
  const started = session ||
    await knex()('meeting_sessions').where({ post_id: post.id }).orderBy('id', 'desc').first('started_by_id')
  const startedBy = started && (started.get ? started.get('started_by_id') : started.started_by_id)
  const manage = member && (String(startedBy) === String(userId) || await canManageGuestLink(userId, post))
  return { userId: String(userId), member, manage }
}

/* ----------------------------------------------------------------------- */
/* The agenda                                                              */
/* ----------------------------------------------------------------------- */

function points (postId, db = knex()) {
  return db('agora_meeting_agenda_points')
    .where({ post_id: postId })
    .whereNull('deleted_at')
    .orderBy('position', 'asc')
    .orderBy('id', 'asc')
}

/** The agenda as a page sees it. `who` is null for a guest, who may only read. */
async function agenda (postId, who = null) {
  const rows = await points(postId)
  return {
    canAdd: !!who?.member,
    points: rows.map(r => {
      const canChange = !!who?.member && (who.manage || String(r.created_by_id) === who.userId)
      return {
        id: String(r.id),
        title: r.title,
        minutes: r.minutes,
        person: r.person,
        done: !!r.done_at,
        canChange,
        canTick: !!who?.member
      }
    })
  }
}

/** The fields of a point that were given, checked. */
function pointFields ({ title, minutes, person }, { needTitle = false } = {}) {
  const fields = {}
  if (title !== undefined || needTitle) {
    fields.title = oneLine(title, TITLE_MAX)
    if (!fields.title) return fail(400, `An agenda point is a short line, at most ${TITLE_MAX} characters.`)
  }
  if (minutes !== undefined) {
    const empty = minutes === null || minutes === ''
    const n = Number(minutes)
    if (!empty && !(Number.isInteger(n) && n > 0 && n <= MINUTES_MAX)) {
      return fail(400, `Minutes is a whole number from 1 to ${MINUTES_MAX}, or empty.`)
    }
    fields.minutes = empty ? null : n
  }
  if (person !== undefined) {
    const empty = person === null || (typeof person === 'string' && !person.trim())
    fields.person = empty ? null : oneLine(person, PERSON_MAX)
    if (!empty && !fields.person) return fail(400, `A name is at most ${PERSON_MAX} characters.`)
  }
  return { fields }
}

/**
 * One change to the agenda by a member.
 * op: 'add', 'update', 'remove', 'restore', 'move' (direction 'up' or 'down'), 'done' (done true or false).
 * @returns {Promise<{error?: string, status?: number, id?: string}>}
 */
async function changeAgenda ({ post, who, op, itemId, direction, done, title, minutes, person }) {
  if (!who.member) return fail(403, 'Only members of this meeting\'s circle can change the agenda.')
  if (!rateLimiter.allow(`agenda:${who.userId}`, AGENDA_WRITES_PER_MINUTE, 60000)) {
    return fail(429, 'That was very fast. Wait a moment.')
  }
  const now = new Date()

  return knex().transaction(async trx => {
    // One change at a time per meeting, so positions and the limit stay right.
    await trx.raw('select pg_advisory_xact_lock(?, ?)', [20261222, Number(post.id) % 2147483647])
    const table = () => trx('agora_meeting_agenda_points')

    if (op === 'add') {
      const { fields, error, status } = pointFields({ title, minutes, person }, { needTitle: true })
      if (error) return fail(status, error)
      const all = await table().where({ post_id: post.id }).whereNull('deleted_at').count('id as count').max('position as last').first()
      if (Number(all.count) >= POINTS_PER_MEETING) return fail(429, 'This agenda has as many points as it can take.')
      const [row] = await table().insert({
        post_id: post.id,
        created_by_id: who.userId,
        position: Number(all.last || 0) + 1,
        created_at: now,
        updated_at: now,
        ...fields
      }).returning('id')
      return { id: String(row.id || row) }
    }

    if (!ID.test(String(itemId))) return fail(404, 'This agenda point does not exist.')
    const row = await table().where({ id: itemId, post_id: post.id }).first()
    if (!row || (row.deleted_at && op !== 'restore')) return fail(404, 'This agenda point was removed.')
    const set = fields => table().where({ id: row.id }).update({ ...fields, updated_at: now })

    if (op === 'done') {
      const on = done === true || done === 'true'
      await set({ done_at: on ? now : null, done_by_id: on ? who.userId : null })
      return { id: String(row.id) }
    }

    const mayChange = who.manage || String(row.created_by_id) === who.userId
    if (op === 'restore') {
      if (!who.manage && String(row.deleted_by_id) !== who.userId) return fail(403, 'You cannot bring this point back.')
      await set({ deleted_at: null, deleted_by_id: null })
      return { id: String(row.id) }
    }
    if (!mayChange) return fail(403, 'Only the person who added this point, the host and stewards can change it.')

    if (op === 'update') {
      const { fields, error, status } = pointFields({ title, minutes, person })
      if (error) return fail(status, error)
      await set(fields)
    } else if (op === 'remove') {
      await set({ deleted_at: now, deleted_by_id: who.userId })
    } else if (op === 'move' && (direction === 'up' || direction === 'down')) {
      const order = await points(post.id, trx)
      const from = order.findIndex(r => String(r.id) === String(row.id))
      const to = from + (direction === 'up' ? -1 : 1)
      if (to >= 0 && to < order.length) {
        [order[from], order[to]] = [order[to], order[from]]
        for (let i = 0; i < order.length; i++) {
          if (order[i].position !== i + 1) await table().where({ id: order[i].id }).update({ position: i + 1 })
        }
      }
    } else {
      return fail(400, 'Bad request.')
    }
    return { id: String(row.id) }
  })
}

/* ----------------------------------------------------------------------- */
/* The notes                                                               */
/* ----------------------------------------------------------------------- */

/** All notes of one meeting that were not removed, oldest first. */
async function listNotes (sessionId) {
  const rows = await knex()('agora_meeting_notes as n')
    .leftJoin('users', 'users.id', 'n.user_id')
    .leftJoin('meeting_guests as g', 'g.id', 'n.guest_id')
    .where('n.session_id', sessionId)
    .whereNull('n.deleted_at')
    .orderBy('n.id', 'asc')
    .select('n.id', 'n.user_id', 'n.guest_id', 'n.client_key', 'n.text', 'n.version', 'n.created_at', 'users.name', 'g.name as guest_name')
  return rows.map(r => ({
    id: String(r.id),
    name: r.guest_id ? guestLabel(r.guest_name) : r.name,
    guest: !!r.guest_id,
    text: r.text,
    version: r.version,
    at: r.created_at,
    clientKey: r.client_key,
    userId: r.user_id ? String(r.user_id) : null,
    guestId: r.guest_id ? String(r.guest_id) : null
  }))
}

/** One colour per person. A member and a guest with the same number differ. */
function colourOf (note) {
  return (note.userId ? Number(note.userId) : Number(note.guestId) + COLOURS / 2) % COLOURS
}

/**
 * What a page may see of a note: no ids of people. `reader` is { userId, manage }
 * for a member and { guestId } for a guest.
 */
function noteForPage (note, { userId = null, guestId = null, manage = false } = {}) {
  const mine = !!((userId && note.userId === String(userId)) || (guestId && note.guestId === String(guestId)))
  return {
    id: note.id,
    name: note.name,
    guest: note.guest,
    text: note.text,
    version: note.version,
    at: note.at,
    colour: colourOf(note),
    mine,
    // Only your own words can be changed. The host and stewards may also remove a note.
    canEdit: mine,
    canRemove: mine || manage,
    // Only on your own notes: lets your page recognise a note it sent but never heard back about.
    ...(mine ? { clientKey: note.clientKey } : {})
  }
}

/**
 * Changes whenever a note is added, changed, removed or brought back: the
 * number of rows and the sum of their versions both only ever go up.
 */
async function notesStamp (sessionId) {
  const row = await knex()('agora_meeting_notes')
    .where({ session_id: sessionId })
    .count('id as count')
    .sum('version as versions')
    .first()
  return `${Number(row.count)}.${Number(row.versions || 0)}`
}

/** For the room's regular question: the notes, or only the stamp when the page is up to date. */
async function notesSince (sessionId, stamp, reader) {
  // The stamp is read before the list, so the list is never older than the stamp.
  const current = await notesStamp(sessionId)
  if (String(stamp || '') === current) return { stamp: current }
  return { stamp: current, list: (await listNotes(sessionId)).map(n => noteForPage(n, reader)) }
}

/**
 * One change to the notes of an open (or just ended) meeting.
 * op: 'add' (clientKey, text), 'update' (itemId, text, version), 'remove' (itemId), 'restore' (itemId).
 * A change based on an older version is refused with the current note, never applied over it.
 * @returns {Promise<{note?: object, error?: string, status?: number}>}
 */
async function changeNote ({ session, reader, op, itemId, clientKey, text, version }) {
  const { userId = null, guestId = null, manage = false } = reader
  // Text still waiting on someone's computer when the meeting ends is taken while the minutes are being written.
  if (session.get('status') === 'closed') return fail(409, 'This meeting has ended.', { ended: true })
  const who = userId ? `user-${userId}` : `guest-${guestId}`
  if (!rateLimiter.allow(`note:${who}`, NOTE_WRITES_PER_MINUTE, 60000)) {
    return fail(429, 'That was very fast. Your text is kept and will be saved in a moment.')
  }
  const author = userId ? { user_id: userId } : { guest_id: guestId }
  const table = () => knex()('agora_meeting_notes')
  const answer = async id => {
    const note = (await listNotes(session.id)).find(n => n.id === String(id))
    return note ? noteForPage(note, reader) : null
  }
  const now = new Date()

  if (op === 'add' || op === 'update') {
    const clean = cleanText(text)
    if (!clean) return fail(400, `A note is plain text, at most ${TEXT_MAX} characters.`)

    if (op === 'add') {
      if (typeof clientKey !== 'string' || !CLIENT_KEY.test(clientKey)) return fail(400, 'Bad request.')
      const same = () => table().where({ session_id: session.id, client_key: clientKey, ...author }).first('id', 'deleted_at')
      let existing = await same()
      if (!existing) {
        const mine = await table().where({ session_id: session.id, ...author }).count('id as count').first()
        const all = await table().where({ session_id: session.id }).count('id as count').first()
        if (Number(mine.count) >= NOTES_PER_PERSON || Number(all.count) >= NOTES_PER_MEETING) {
          return fail(429, 'The notes of this meeting are full.')
        }
        try {
          const [row] = await table().insert({
            session_id: session.id, ...author, client_key: clientKey, text: clean, created_at: now, updated_at: now
          }).returning('id')
          return { note: await answer(row.id || row) }
        } catch (err) {
          if (err.code !== '23505') throw err // the same note arrived twice at the same moment
          existing = await same()
        }
      }
      if (existing.deleted_at) return fail(410, 'This note was removed.', { removed: true })
      return { note: await answer(existing.id) }
    }
  }

  if (!ID.test(String(itemId))) return fail(404, 'This note does not exist.')
  const row = await table().where({ id: itemId, session_id: session.id }).first()
  if (!row) return fail(404, 'This note does not exist.')
  const mine = userId ? String(row.user_id) === String(userId) : String(row.guest_id) === String(guestId)
  if (!mine && !manage) return fail(403, 'You can only change your own notes.')

  if (op === 'update') {
    if (!mine) return fail(403, 'You can only change your own notes.')
    if (row.deleted_at) return fail(410, 'This note was removed.', { removed: true })
    const clean = cleanText(text)
    const changed = await table()
      .where({ id: row.id, version: Number(version) || 0 })
      .whereNull('deleted_at')
      .update({ text: clean, version: knex().raw('version + 1'), updated_at: now })
    if (!changed) {
      const current = await answer(row.id)
      if (!current) return fail(410, 'This note was removed.', { removed: true })
      if (current.text !== clean) return fail(409, 'Someone else changed this note.', { note: current })
      return { note: current } // our own change, sent twice
    }
    return { note: await answer(row.id) }
  }

  if (op === 'remove') {
    await table().where({ id: row.id }).whereNull('deleted_at').update({
      deleted_at: now,
      deleted_by_user_id: userId,
      deleted_by_guest_id: guestId,
      version: knex().raw('version + 1')
    })
    return {}
  }

  if (op === 'restore') {
    const removedIt = userId ? String(row.deleted_by_user_id) === String(userId) : String(row.deleted_by_guest_id) === String(guestId)
    if (!manage && !removedIt) return fail(403, 'You cannot bring this note back.')
    await table().where({ id: row.id }).whereNotNull('deleted_at').update({
      deleted_at: null, deleted_by_user_id: null, deleted_by_guest_id: null, version: knex().raw('version + 1')
    })
    return { note: await answer(row.id) }
  }

  return fail(400, 'Bad request.')
}

/**
 * For the meeting's page: the notes of each meeting held here that this member
 * was in (the same people who can read its chat), newest meeting first.
 */
async function notesOfMyMeetings (postId, userId) {
  const sessions = await knex()('meeting_sessions as s')
    .join('meeting_participants as p', 'p.session_id', 's.id')
    .where({ 's.post_id': postId, 'p.user_id': userId })
    .orderBy('s.id', 'desc')
    .select('s.id', 's.started_at')
  const meetings = []
  for (const s of sessions) {
    const notes = (await listNotes(s.id)).map(n => {
      const { clientKey, canEdit, canRemove, version, ...shown } = noteForPage(n, { userId })
      return shown
    })
    if (notes.length) meetings.push({ sessionId: String(s.id), startedAt: s.started_at, notes })
  }
  return meetings
}

/** The agenda and the notes of one meeting, for the minutes. */
async function forMinutes (postId, sessionId) {
  const rows = await points(postId)
  return {
    agenda: rows.map(r => ({ title: r.title, minutes: r.minutes, person: r.person, done: !!r.done_at })),
    notes: (await listNotes(sessionId)).map(n => ({ name: n.name, text: n.text, guest: n.guest, at: n.at }))
  }
}

module.exports = {
  TITLE_MAX,
  NOTES_PER_PERSON,
  POINTS_PER_MEETING,
  rights,
  agenda,
  changeAgenda,
  listNotes,
  noteForPage,
  notesStamp,
  notesSince,
  changeNote,
  notesOfMyMeetings,
  forMinutes
}
