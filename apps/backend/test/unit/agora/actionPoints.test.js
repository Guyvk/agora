/* eslint-env mocha */
/**
 * Agora: answering action points right after a meeting (lib/agora/taskSuggestions.js): "I'll do
 * it", "Dismiss the rest", two people at once, Undo, the delayed "you are on a task" email and
 * what the meeting's own page shows.
 *
 * These checks need a database, and empty it first. Never point them at a
 * database you want to keep:
 *
 *   cd apps/backend
 *   DATABASE_URL=postgres://$USER@localhost:5432/agora_test yarn test test/unit/agora/actionPoints.test.js
 */
import AgoraTasksController from '../../../api/controllers/AgoraTasksController'
import Suggestions from '../../../lib/agora/taskSuggestions'
import TaskNotify from '../../../lib/agora/taskNotify'
import TaskMail from '../../../lib/agora/taskMail'
import Tasks from '../../../lib/agora/tasks'
const rootPath = require('root-path')
const setup = require(rootPath('test/setup'))
const factories = require(rootPath('test/setup/factories'))

describe('Agora action points after a meeting', () => {
  let amara, hana, mariam, zenab, bea, dan, circle, other, realClassMethod
  let queued = []
  const sent = []
  const knex = () => bookshelf.knex
  const count = async (table, where = {}) => Number((await knex()(table).where(where).count('* as n').first()).n)

  function call (action, { params = {}, query = {}, body, userId, fromPage = true } = {}) {
    const req = factories.mock.request()
    req.params = params
    req.query = query
    req.body = body
    req.headers = fromPage ? { 'x-agora': '1' } : {}
    if (userId) req.login(userId)
    const res = factories.mock.response()
    res.set = () => {}
    return AgoraTasksController[action](req, res).then(() => res)
  }

  const accept = (id, userId, body = {}) => call('acceptSuggestion', { params: { id }, body, userId })
  const take = (id, userId) => call('takeSuggestion', { params: { id }, body: {}, userId })
  const dismiss = (id, userId) => call('dismissSuggestion', { params: { id }, body: {}, userId })
  const notMine = (id, userId) => call('notMine', { params: { id }, body: {}, userId })
  const dismissRest = (minutesPostId, userId) => call('dismissRest', { body: { minutesPostId }, userId })
  const acceptAll = (minutesPostId, userId) => call('acceptAll', { body: { minutesPostId }, userId })
  const undo = (ids, userId, what) => call('undoSuggestions', { body: { ids, what }, userId })
  const listFor = async (postId, userId = hana.id) => (await call('suggestions', { query: { minutesPostId: postId }, userId })).body.suggestions
  const state = (eventPostId, userId) => call('meetingState', { query: { eventPostId }, userId })
  const countFor = async userId => (await call('suggestionsCount', { userId })).body.count
  const runQueued = async () => { for (const job of queued.splice(0)) await TaskMail.send(job.data) }

  async function makePost (name, type, group = circle) {
    const post = await factories.post({ name, type, user_id: amara.id }).save()
    await knex()('groups_posts').insert({ post_id: post.id, group_id: group.id })
    return post
  }

  async function addSession (eventId, attrs = {}) {
    const [row] = await knex()('meeting_sessions').insert({
      post_id: eventId, room_name: 'room-' + Math.random(), status: 'closed', started_by_id: hana.id, started_at: new Date(Date.now() - 3600000), ended_at: new Date(), ...attrs
    }).returning('id')
    return row.id || row
  }

  /** A closed meeting with minutes; actions become suggestions. */
  async function meeting (actions, { participants = [hana, mariam, zenab] } = {}) {
    const event = await makePost('Meeting', 'event')
    const minutesPost = await makePost('Minutes', 'discussion')
    const sessionId = await addSession(event.id, { minutes_post_id: minutesPost.id })
    for (const u of participants) await knex()('meeting_participants').insert({ session_id: sessionId, user_id: u.id, joined_at: new Date() })
    await Suggestions.createFromMinutes({ sessionId, minutesPostId: minutesPost.id, actions, notify: false })
    const list = await listFor(minutesPost.id)
    return { event, minutesPost, sessionId, list, point: what => list.find(x => x.what === what) }
  }

  before(async () => {
    await setup.clearDb()
    TaskNotify.setSender(async options => { sent.push(options); return true })
    realClassMethod = Queue.classMethod
    Queue.classMethod = async (className, methodName, data, delay) => { if (className === 'AgoraTaskMail') queued.push({ methodName, data: JSON.parse(JSON.stringify(data)), delay }) }
    const user = (name, email) => new User({ name, email, active: true }).save()
    amara = await user('Amara', 'amara@points.test')
    hana = await user('Hana', 'hana@points.test')
    mariam = await user('Mariam', 'mariam@points.test')
    zenab = await user('Zenab', 'zenab@points.test')
    bea = await user('Bea', 'bea@points.test')
    dan = await user('Dan', 'dan@points.test')
    circle = await new Group({ slug: 'communications', name: 'Communications' }).save()
    other = await new Group({ slug: 'care', name: 'Care' }).save()
    for (const u of [amara, hana, mariam, zenab, bea]) await u.joinGroup(circle)
    await dan.joinGroup(other)
    const responsibility = await Responsibility.where({ title: 'Manage Content', type: 'system' }).fetch()
    const role = await new GroupRole({ group_id: circle.id, name: 'Moderator', active: true }).save()
    await knex()('group_roles_responsibilities').insert({ group_role_id: role.id, responsibility_id: responsibility.id })
    await new MemberGroupRole({ group_id: circle.id, user_id: amara.id, group_role_id: role.id, active: true }).save()
  })

  beforeEach(() => { queued = []; sent.length = 0 })
  after(() => {
    TaskNotify.setSender(null)
    Queue.classMethod = realClassMethod
  })

  describe('"I\'ll do it"', () => {
    it('lets any member of the circle take a point that names nobody', async () => {
      const m = await meeting([{ who: [], what: 'Water the plants', due: '2026-12-30' }])
      const s = (await listFor(m.minutesPost.id, bea.id))[0]
      expect(s).to.include({ canTake: true, canDecide: false, forMe: false })
      const res = await take(s.id, bea.id)
      expect(res.body.task).to.include({ title: 'Water the plants', dueDate: '2026-12-30' })
      expect(res.body.task.assignees.map(a => a.name)).to.deep.equal(['Bea'])
      expect(res.body.suggestion).to.include({ status: 'accepted', canTake: false })
      expect(res.body.suggestion.taskPeople.map(p => p.name)).to.deep.equal(['Bea'])
      expect(res.body.suggestion.decidedBy).to.include({ name: 'Bea', me: true })
      await runQueued()
      expect(sent).to.deep.equal([]) // nobody is mailed about what they did themselves
    })

    it('does not work on a point that names someone, or for outsiders, or without the header', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'Hers' }, { who: [], what: 'Free' }])
      expect((await take(m.point('Hers').id, bea.id)).statusCode).to.equal(403)
      expect((await take(m.point('Free').id, dan.id)).statusCode).to.equal(404)
      expect((await take(m.point('Free').id, undefined)).statusCode).to.equal(403)
      expect((await call('takeSuggestion', { params: { id: m.point('Free').id }, userId: bea.id, fromPage: false })).statusCode).to.equal(400)
      // a member who is not named still cannot use the other buttons on it
      expect((await accept(m.point('Free').id, bea.id, { assigneeIds: [zenab.id] })).statusCode).to.equal(403)
      expect((await dismiss(m.point('Free').id, bea.id)).statusCode).to.equal(403)
      expect(await count('agora_tasks', { source_minutes_post_id: m.minutesPost.id })).to.equal(0)
    })

    it('works once everyone named said "not mine", and undo puts it back as it was', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'Passed on' }])
      const id = m.point('Passed on').id
      await notMine(id, mariam.id)
      const res = await take(id, mariam.id) // even the person who passed it on may change their mind
      expect(res.body.task.assignees.map(a => a.name)).to.deep.equal(['Mariam'])
      await undo([id], mariam.id)
      const rows = await knex()('agora_task_suggestion_people').where({ suggestion_id: id })
      expect(rows.map(r => r.status)).to.deep.equal(['declined'])
    })
  })

  describe('two people at the same moment', () => {
    it('makes one task and tells the second who answered', async () => {
      const m = await meeting([{ who: [], what: 'Only once' }])
      const id = m.point('Only once').id
      const [a, b] = await Promise.all([take(id, bea.id), take(id, zenab.id)])
      const lost = a.statusCode ? a : b
      const won = a.statusCode ? b : a
      expect(lost.statusCode).to.equal(409)
      expect(lost.body.error).to.equal(`${won.body.task.assignees[0].name} already answered this action point.`)
      expect(lost.body.suggestion).to.include({ status: 'accepted', canTake: false })
      expect(await count('agora_tasks', { source_minutes_post_id: m.minutesPost.id })).to.equal(1)
    })

    it('does the same for add against "not a task"', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'Tug of war' }])
      const id = m.point('Tug of war').id
      const results = await Promise.all([accept(id, mariam.id), dismiss(id, hana.id)])
      expect(results.filter(r => r.statusCode === 409)).to.have.length(1)
      const late = await dismiss(id, amara.id)
      expect(late.statusCode).to.equal(409)
      expect(late.body.error).to.match(/(Mariam|Hana) already answered/)
    })
  })

  describe('dismiss the rest', () => {
    it('is for the host and stewards only, leaves answered points alone and can be undone', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'Kept' }, { who: ['Zenab'], what: 'Rest 1' }, { who: [], what: 'Rest 2' }])
      await accept(m.point('Kept').id, mariam.id)
      expect((await dismissRest(m.minutesPost.id, zenab.id)).statusCode).to.equal(403)
      expect((await dismissRest(m.minutesPost.id, bea.id)).statusCode).to.equal(403)
      expect((await dismissRest(m.minutesPost.id, dan.id)).statusCode).to.equal(404)
      const res = await dismissRest(m.minutesPost.id, amara.id)
      expect(res.body.suggestions.map(x => x.what)).to.deep.equal(['Rest 1', 'Rest 2'])
      expect((await listFor(m.minutesPost.id)).map(x => x.status)).to.deep.equal(['accepted', 'dismissed', 'dismissed'])
      // nothing left: still refused to others, empty for the host
      expect((await dismissRest(m.minutesPost.id, bea.id)).statusCode).to.equal(403)
      expect((await dismissRest(m.minutesPost.id, hana.id)).body.suggestions).to.deep.equal([])
      await undo(res.body.suggestions.map(x => x.id), amara.id)
      expect((await listFor(m.minutesPost.id)).map(x => x.status)).to.deep.equal(['accepted', 'open', 'open'])
    })
  })

  describe('undo', () => {
    it('removes the task for good, opens the point exactly as before and sends no email', async () => {
      const m = await meeting([{ who: ['Mariam', 'Zenab'], what: 'Oops' }])
      const before = m.point('Oops')
      const res = await accept(before.id, hana.id)
      expect(queued).to.have.length(1)
      expect(queued[0].delay).to.be.greaterThan(Suggestions.UNDO_SECONDS * 1000)
      expect(sent).to.deep.equal([])
      const undone = await undo([before.id], hana.id)
      expect(undone.body.error).to.equal(null)
      expect((await listFor(m.minutesPost.id))[0]).to.deep.equal(before)
      expect(await count('agora_tasks', { id: res.body.task.id })).to.equal(0)
      expect(await count('agora_task_assignees', { task_id: res.body.task.id })).to.equal(0)
      await runQueued()
      expect(sent).to.deep.equal([])
      // add again: one task, one email each
      await accept(before.id, hana.id)
      await runQueued()
      expect(sent.map(x => x.recipient.address).sort()).to.deep.equal(['mariam@points.test', 'zenab@points.test'])
      expect(await count('agora_tasks', { source_minutes_post_id: m.minutesPost.id })).to.equal(1)
    })

    it('undoes add all, with one email per person only when it is kept', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'A1' }, { who: ['Mariam'], what: 'A2' }])
      const res = await acceptAll(m.minutesPost.id, hana.id)
      expect(queued).to.have.length(1)
      await runQueued()
      expect(sent).to.have.length(1)
      expect(sent[0].email_data.items).to.have.members(['A1', 'A2'])
      await undo(res.body.suggestions.map(x => x.id), hana.id)
      expect(await count('agora_tasks', { source_minutes_post_id: m.minutesPost.id })).to.equal(0)
      expect((await listFor(m.minutesPost.id)).map(x => x.status)).to.deep.equal(['open', 'open'])
    })

    it('undoes "not a task" and "not mine"', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'No' }, { who: ['Zenab'], what: 'Nope' }])
      await dismiss(m.point('No').id, mariam.id)
      await undo([m.point('No').id], mariam.id)
      await notMine(m.point('Nope').id, zenab.id)
      expect((await undo([m.point('Nope').id], bea.id, 'not-mine')).statusCode).to.equal(409) // not bea's
      await undo([m.point('Nope').id], zenab.id, 'not-mine')
      expect(await listFor(m.minutesPost.id)).to.deep.equal(m.list)
    })

    it('is only for the person who answered, only for a short while, and only for an untouched task', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'Guarded' }, { who: ['Zenab'], what: 'Late' }])
      const id = m.point('Guarded').id
      expect((await undo([id], mariam.id)).statusCode).to.equal(409) // nothing to undo
      const res = await accept(id, mariam.id)
      expect((await undo([id], hana.id)).statusCode).to.equal(403)
      expect((await undo([id], amara.id)).statusCode).to.equal(403)
      expect((await undo([id], dan.id)).statusCode).to.equal(404)
      expect((await undo([id], undefined)).statusCode).to.equal(403)
      expect((await call('undoSuggestions', { body: { ids: [id] }, userId: mariam.id, fromPage: false })).statusCode).to.equal(400)
      expect((await undo('x', mariam.id)).statusCode).to.equal(400)
      await call('addComment', { params: { taskId: res.body.task.id }, body: { text: 'On it' }, userId: bea.id })
      expect((await undo([id], mariam.id)).statusCode).to.equal(409)
      await knex()('agora_task_comments').where({ task_id: res.body.task.id }).del()
      await call('move', { params: { taskId: res.body.task.id }, body: { status: 'doing', position: 1 }, userId: bea.id })
      expect((await undo([id], mariam.id)).statusCode).to.equal(409)
      expect(await count('agora_tasks', { id: res.body.task.id })).to.equal(1)

      const late = m.point('Late').id
      await dismiss(late, zenab.id)
      await knex()('agora_task_suggestions').where({ id: late }).update({ decided_at: new Date(Date.now() - (Suggestions.UNDO_SECONDS + 5) * 1000) })
      expect((await undo([late], zenab.id)).body.error).to.equal('It is too late to undo this.')
      // in a batch, what can be undone is, and the rest is said
      await knex()('agora_task_suggestions').where({ id: late }).update({ decided_at: new Date() })
      const both = await undo([id, late], zenab.id)
      expect(both.body.suggestions.map(x => x.id)).to.deep.equal([late])
      expect(both.body.error).to.equal('Only the person who answered can undo it.')
    })

    it('sends no email for a task that was deleted before the time passed', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'Gone' }])
      const res = await accept(m.point('Gone').id, hana.id)
      await call('destroy', { params: { taskId: res.body.task.id }, userId: hana.id })
      await runQueued()
      expect(sent).to.deep.equal([])
    })

    it('sends the email at once when the queue does not answer', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'No queue' }])
      const stub = Queue.classMethod
      Queue.classMethod = async () => { throw new Error('redis is away') }
      await accept(m.point('No queue').id, hana.id)
      await new Promise(resolve => setTimeout(resolve, 300))
      Queue.classMethod = stub
      expect(sent.map(x => x.recipient.address)).to.deep.equal(['mariam@points.test'])
    })
  })

  describe('the number on My tasks', () => {
    it('counts my open points in my circles only', async () => {
      await knex()('agora_task_suggestions').update({ status: 'dismissed' })
      const m = await meeting([{ who: ['Mariam'], what: 'C1' }, { who: ['Mariam'], what: 'C2' }, { who: [], what: 'C3' }])
      expect(await countFor(mariam.id)).to.equal(2)
      expect(await countFor(bea.id)).to.equal(0)
      await accept(m.point('C1').id, mariam.id)
      expect(await countFor(mariam.id)).to.equal(1)
      await notMine(m.point('C2').id, mariam.id)
      expect(await countFor(mariam.id)).to.equal(0)
      expect((await call('suggestionsCount', {})).statusCode).to.equal(403)
    })
  })

  describe('all of it or nothing', () => {
    it('leaves the point open and makes no task when linking them fails', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'Half done' }])
      const insert = Tasks.insert
      Tasks.insert = async (...args) => { await insert(...args); throw new Error('the database went away') }
      try {
        expect((await accept(m.point('Half done').id, mariam.id)).statusCode).to.equal(500)
      } finally {
        Tasks.insert = insert
      }
      expect((await listFor(m.minutesPost.id))[0]).to.deep.equal(m.point('Half done'))
      expect(await count('agora_tasks', { source_minutes_post_id: m.minutesPost.id })).to.equal(0)
    })

    it('never changes a name on a point that was just answered', async () => {
      const m = await meeting([{ who: ['Mariam', 'Zenab'], what: 'Race' }])
      const id = m.point('Race').id
      await Promise.all([accept(id, hana.id), notMine(id, zenab.id)])
      const task = await knex()('agora_tasks').where({ source_minutes_post_id: m.minutesPost.id }).first()
      const zenabs = await knex()('agora_task_suggestion_people').where({ suggestion_id: id, user_id: zenab.id }).first()
      const onTask = await count('agora_task_assignees', { task_id: task.id, user_id: zenab.id })
      // either "not mine" came first and Zenab is not on the task, or it was too late and changed nothing
      if (zenabs.status === 'declined') expect((await listFor(m.minutesPost.id))[0].status).to.equal('accepted')
      else expect(onTask).to.equal(1)
      expect((await notMine(id, mariam.id)).statusCode).to.equal(409)
      await dismiss((await meeting([{ who: ['Zenab'], what: 'Closed' }])).point('Closed').id, zenab.id)
      expect((await undo([id], zenab.id, 'not-mine')).statusCode).to.equal(409)
    })
  })

  describe('a minutes job that is tried again', () => {
    it('posts the minutes once and stores the points once', async () => {
      const event = await makePost('Meeting', 'event')
      const sessionId = await addSession(event.id, { status: 'closing' })
      await knex()('meeting_participants').insert({ session_id: sessionId, user_id: mariam.id, joined_at: new Date() })
      await knex()('meeting_segments').insert({ session_id: sessionId, user_id: mariam.id, status: 'done', text: 'I will book the room', spoken_at: new Date(), created_at: new Date() })
      const real = { summarise: MeetingMinutes.summarise, configured: MeetingMinutes.isConfigured, save: MeetingSession.prototype.save }
      MeetingMinutes.isConfigured = () => true
      MeetingMinutes.summarise = async () => ({ summary: 'S', decisions: [], topics: [], open_questions: [], actions: [{ who: ['Mariam'], what: 'Book the room' }] })
      // the job dies after the post and the points were stored, when the session is being closed
      MeetingSession.prototype.save = function (attrs, ...rest) {
        if (attrs && attrs.status === 'closed') return Promise.reject(new Error('the worker stopped'))
        return real.save.call(this, attrs, ...rest)
      }
      const minutesPosts = () => knex()('posts').join('groups_posts', 'groups_posts.post_id', 'posts.id')
        .where('posts.name', 'like', 'Minutes: Meeting (%').where('groups_posts.group_id', circle.id).pluck('posts.id')
      try {
        const before = (await minutesPosts()).length
        const failed = await MeetingSession.finalize({ sessionId }).then(() => null, err => err)
        expect(failed && failed.message).to.equal('the worker stopped')
        expect((await knex()('meeting_sessions').where({ id: sessionId }).first()).status).to.equal('closing')
        expect((await state(event.id, hana.id)).body.state).to.equal('writing')
        MeetingSession.prototype.save = real.save
        await MeetingSession.finalize({ sessionId })
        expect((await minutesPosts()).length).to.equal(before + 1)
        const session = await knex()('meeting_sessions').where({ id: sessionId }).first()
        expect(session.status).to.equal('closed')
        expect(await count('agora_task_suggestions', { minutes_post_id: session.minutes_post_id })).to.equal(1)
      } finally {
        MeetingMinutes.summarise = real.summarise
        MeetingMinutes.isConfigured = real.configured
        MeetingSession.prototype.save = real.save
      }
    })

    it('tells the people named once, even when the points are stored twice at the same moment', async () => {
      const event = await makePost('Meeting', 'event')
      const minutesPost = await makePost('Minutes', 'discussion')
      const sessionId = await addSession(event.id, { minutes_post_id: minutesPost.id })
      await knex()('meeting_participants').insert({ session_id: sessionId, user_id: mariam.id, joined_at: new Date() })
      const suggested = TaskNotify.suggested
      const told = []
      TaskNotify.suggested = what => told.push(what)
      try {
        const store = () => Suggestions.createFromMinutes({ sessionId, minutesPostId: minutesPost.id, actions: [{ who: ['Mariam'], what: 'Once' }] })
        await Promise.all([store(), store()])
        await store()
      } finally {
        TaskNotify.suggested = suggested
      }
      expect(told).to.have.length(1)
      expect(await count('agora_task_suggestions', { minutes_post_id: minutesPost.id })).to.equal(1)
    })
  })

  describe('what the meeting page shows', () => {
    it('follows a meeting from open to writing to ready', async () => {
      const event = await makePost('Weekly', 'event')
      expect((await state(event.id, hana.id)).body).to.deep.equal({ state: 'none' })
      const sessionId = await addSession(event.id, { status: 'open', ended_at: null })
      await knex()('meeting_participants').insert({ session_id: sessionId, user_id: mariam.id, joined_at: new Date(), left_at: new Date() })
      await knex()('meeting_participants').insert({ session_id: sessionId, user_id: hana.id, joined_at: new Date(), last_seen_at: new Date() })
      expect((await state(event.id, mariam.id)).body.state).to.equal('open') // left early
      expect((await state(event.id, hana.id)).body.state).to.equal('none') // still in it
      expect((await state(event.id, bea.id)).body.state).to.equal('none') // was not in it
      await knex()('meeting_sessions').where({ id: sessionId }).update({ status: 'closing', ended_at: new Date() })
      expect((await state(event.id, bea.id)).body.state).to.equal('writing')
      await knex()('meeting_sessions').where({ id: sessionId }).update({ ended_at: new Date(Date.now() - 31 * 60000) })
      expect((await state(event.id, bea.id)).body.state).to.equal('no-minutes')
      const minutesPost = await makePost('Minutes', 'discussion')
      await knex()('meeting_sessions').where({ id: sessionId }).update({ status: 'closed', ended_at: new Date(), minutes_post_id: minutesPost.id })
      expect((await state(event.id, bea.id)).body).to.include({ state: 'ready', minutesPostId: Number(minutesPost.id), hasPoints: false })
      // without action points it is not mentioned for ever
      expect((await Suggestions.meetingState(bea.id, event.id, Date.now() + 8 * 86400000)).state).to.equal('none')
      await knex()('posts').where({ id: minutesPost.id }).update({ active: false })
      expect((await state(event.id, bea.id)).body.state).to.equal('none')
    })

    it('keeps older points in sight when a later meeting left nothing, and says when no minutes came', async () => {
      const m = await meeting([{ who: ['Mariam'], what: 'Still open' }])
      const silent = await addSession(m.event.id)
      expect((await state(m.event.id, hana.id)).body).to.include({ state: 'ready', minutesPostId: Number(m.minutesPost.id), hasPoints: true })
      await accept(m.point('Still open').id, mariam.id)
      expect((await state(m.event.id, hana.id)).body).to.include({ state: 'no-minutes', sessionId: Number(silent) })
      expect((await Suggestions.meetingState(hana.id, m.event.id, Date.now() + 8 * 86400000)).state).to.equal('ready')
    })

    it('is only for members of the event\'s circle', async () => {
      const m = await meeting([])
      expect((await state(m.event.id, dan.id)).statusCode).to.equal(404)
      expect((await state(m.event.id, undefined)).statusCode).to.equal(403) // also guests: no login
      expect((await state(m.minutesPost.id, hana.id)).statusCode).to.equal(404) // not an event
      expect((await state('abc', hana.id)).statusCode).to.equal(404)
    })
  })
})
