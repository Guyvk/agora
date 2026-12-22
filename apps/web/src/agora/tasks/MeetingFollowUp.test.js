// Agora: what the meeting's own page shows after the call, and the one-click answers there
// (fetch is mocked).
import React from 'react'
import userEvent from '@testing-library/user-event'
import { act } from '@testing-library/react'
import { AllTheProviders, render, screen, waitFor, within } from 'util/testing/reactTestingLibraryExtended'
import MeetingFollowUp, { FAST_MS, GIVE_UP_MS } from './MeetingFollowUp'
import MinutesActionPoints from './MinutesActionPoints'
import useWaitingPoints, { pointsChanged } from './useWaitingPoints'

const person = (id, name, extra = {}) => ({ id, name, avatarUrl: null, status: 'suggested', ...extra })
const point = (id, extra = {}) => ({
  id, groupId: 1, groupSlug: 'g', what: 'Task ' + id, whoText: '', dueDate: null, projectId: null, projectName: null, status: 'open', taskId: null, taskStatus: null,
  people: [person(8, 'Zenab')], taskPeople: [], forMe: false, canDecide: true, canTake: false, ...extra
})
const added = (id, extra = {}) => point(id, { status: 'accepted', taskId: 100 + id, taskStatus: 'todo', canDecide: false, ...extra })
const dismissed = id => point(id, { status: 'dismissed', canDecide: false })
const minutes = (suggestions, canAcceptAll = false) => ({ isMinutes: true, canAcceptAll, suggestions })

let posted
function mockServer (routes) {
  posted = []
  global.fetch = jest.fn(async (url, options = {}) => {
    const key = (options.method || 'GET') + ' ' + String(url).replace('/noo/agora/tasks/api', '')
    const hit = Object.keys(routes).find(k => key === k || key.startsWith(k + '?'))
    if (!hit) return { ok: false, status: 404, json: async () => ({ error: 'no route ' + key }) }
    if (options.method === 'POST') posted.push([hit.slice(5), JSON.parse(options.body)])
    const r = routes[hit]
    const out = typeof r === 'function' ? r() : r
    return out.status ? { ok: out.status < 400, status: out.status, json: async () => out.body } : { ok: true, status: 200, json: async () => out }
  })
}
const wrap = { wrapper: AllTheProviders({}, ['/groups/g/post/20']) }
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch; jest.useRealTimers() })

const ready = { state: 'ready', sessionId: 5, minutesPostId: 9, hasPoints: true }
const tick = ms => act(async () => { await jest.advanceTimersByTimeAsync(ms) })

describe('MeetingFollowUp', () => {
  it('says the minutes are being written, then shows the action points without a reload', async () => {
    jest.useFakeTimers()
    let now = { state: 'writing', sessionId: 5 }
    mockServer({ 'GET /suggestions/meeting': () => now, 'GET /suggestions': minutes([point(1)]) })
    render(<MeetingFollowUp postId='20' />, wrap)
    await tick(0)
    expect(screen.getByRole('status')).toHaveTextContent('The minutes are being written.')
    now = ready
    await tick(FAST_MS)
    await tick(0)
    expect(screen.getByTestId('action-points')).toBeInTheDocument()
    expect(screen.queryByText('The minutes are being written.')).toBeNull()
    expect(screen.getByRole('link', { name: 'Read the full minutes' }).getAttribute('href')).toContain('/post/9')
    const asked = global.fetch.mock.calls.length
    await tick(FAST_MS * 5)
    expect(global.fetch.mock.calls.length).toEqual(asked) // no more checking
  })

  it('stops checking after half an hour and says so', async () => {
    jest.useFakeTimers()
    mockServer({ 'GET /suggestions/meeting': { state: 'writing', sessionId: 5 } })
    render(<MeetingFollowUp postId='20' />, wrap)
    await tick(GIVE_UP_MS + 60000)
    expect(screen.getByRole('status')).toHaveTextContent('This page stopped checking.')
    const asked = global.fetch.mock.calls.length
    await tick(10 * 60000)
    expect(global.fetch.mock.calls.length).toEqual(asked)
  })

  it('never says the minutes have not come while the meeting is still going on', async () => {
    jest.useFakeTimers()
    mockServer({ 'GET /suggestions/meeting': { state: 'open', sessionId: 5 } })
    render(<MeetingFollowUp postId='20' />, wrap)
    await tick(GIVE_UP_MS + 60000)
    expect(screen.getByRole('status')).toHaveTextContent('The meeting has not ended yet.')
  })

  it('keeps checking after a hiccup', async () => {
    jest.useFakeTimers()
    let calls = 0
    mockServer({ 'GET /suggestions/meeting': () => (++calls === 2 ? { status: 500, body: {} } : { state: 'writing' }) })
    render(<MeetingFollowUp postId='20' />, wrap)
    await tick(FAST_MS * 3)
    expect(calls).toBeGreaterThan(2)
  })

  it('says it when the meeting has not ended, or no minutes came', async () => {
    mockServer({ 'GET /suggestions/meeting': { state: 'open' } })
    const { unmount } = render(<MeetingFollowUp postId='20' />, wrap)
    expect(await screen.findByText('The meeting has not ended yet. The minutes are written when it ends.')).toBeInTheDocument()
    unmount()
    mockServer({ 'GET /suggestions/meeting': { state: 'no-minutes' } })
    render(<MeetingFollowUp postId='20' />, wrap)
    expect(await screen.findByText('No minutes came for this meeting.')).toBeInTheDocument()
  })

  it('shows nothing when there is nothing, or the viewer may not see it', async () => {
    mockServer({ 'GET /suggestions/meeting': { state: 'none' } })
    const { unmount } = render(<MeetingFollowUp postId='20' />, wrap)
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    expect(screen.queryByTestId('meeting-follow-up')).toBeNull()
    unmount()
    mockServer({ 'GET /suggestions/meeting': { status: 404, body: {} } })
    render(<MeetingFollowUp postId='20' />, wrap)
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    expect(screen.queryByTestId('meeting-follow-up')).toBeNull()
  })

  it('becomes one quiet line when every point is answered', async () => {
    mockServer({ 'GET /suggestions/meeting': ready, 'GET /suggestions': minutes([added(1), added(2), added(3), added(4), dismissed(5), dismissed(6)], true) })
    render(<MeetingFollowUp postId='20' />, wrap)
    const line = await screen.findByTestId('points-answered')
    expect(line).toHaveTextContent('4 tasks added, 2 not a task')
    expect(within(line).getByRole('link', { name: 'Read the full minutes' })).toBeInTheDocument()
    expect(screen.queryByTestId('action-points')).toBeNull()
  })

  it('says the minutes are ready when they have no action points', async () => {
    mockServer({ 'GET /suggestions/meeting': { ...ready, hasPoints: false }, 'GET /suggestions': minutes([]) })
    render(<MeetingFollowUp postId='20' />, wrap)
    expect(await screen.findByTestId('points-answered')).toHaveTextContent('The minutes are ready.')
  })
})

describe('answering points', () => {
  it('puts the points that name me first, marked "For you"', async () => {
    mockServer({ 'GET /suggestions': minutes([point(1), point(2, { forMe: true })]) })
    render(<MinutesActionPoints postId='9' />, wrap)
    const rows = await screen.findAllByTestId('action-point')
    expect(rows[0]).toHaveTextContent('For you')
    expect(rows[0]).toHaveTextContent('Task 2')
    expect(rows[1]).not.toHaveTextContent('For you')
  })

  it('lets a member take a point with nobody on it, and undo it', async () => {
    const free = point(1, { people: [], canDecide: false, canTake: true })
    mockServer({
      'GET /suggestions': minutes([free]),
      'POST /suggestions/1/take': { suggestion: added(1, { people: [], taskPeople: [person(7, 'Mariam', { me: true })] }), task: { id: 101 } },
      'POST /suggestions/undo': { suggestions: [free], error: null }
    })
    render(<MinutesActionPoints postId='9' />, wrap)
    await screen.findByTestId('action-point')
    expect(screen.queryByRole('button', { name: 'Add as task' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'I\'ll do it' }))
    expect(await screen.findByTestId('task-added')).toBeInTheDocument()
    expect(screen.getByText('Mariam')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo adding Task 1' }))
    expect(await screen.findByRole('button', { name: 'I\'ll do it' })).toBeInTheDocument()
    expect(posted[posted.length - 1]).toEqual(['/suggestions/undo', { ids: [1], what: 'decision' }])
  })

  it('lets the host dismiss the rest, and undo it from the quiet line', async () => {
    mockServer({
      'GET /suggestions': minutes([added(1), point(2), point(3)], true),
      'POST /suggestions/dismiss-rest': { suggestions: [dismissed(2), dismissed(3)] },
      'POST /suggestions/undo': { suggestions: [point(2), point(3)], error: null }
    })
    render(<MinutesActionPoints postId='9' onMeetingPage minutesUrl='/post/9' />, wrap)
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss the rest' }))
    expect(await screen.findByTestId('points-answered')).toHaveTextContent('1 tasks added, 2 not a task')
    await userEvent.click(screen.getByRole('button', { name: 'Undo dismiss the rest' }))
    expect(await screen.findByTestId('action-points')).toBeInTheDocument()
    expect(posted[1]).toEqual(['/suggestions/undo', { ids: [2, 3], what: 'decision' }])
  })

  it('undoes add all', async () => {
    mockServer({
      'GET /suggestions': minutes([point(1), point(2)], true),
      'POST /suggestions/accept-all': { suggestions: [added(1), added(2)], tasks: [{ id: 101 }, { id: 102 }] },
      'POST /suggestions/undo': { suggestions: [point(1), point(2)], error: null }
    })
    render(<MinutesActionPoints postId='9' />, wrap)
    await userEvent.click(await screen.findByRole('button', { name: 'Add all' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo add all' }))
    await waitFor(() => expect(screen.queryByTestId('task-added')).toBeNull())
    expect(posted[1]).toEqual(['/suggestions/undo', { ids: [1, 2], what: 'decision' }])
  })

  it('shows a refused Undo on the quiet line too', async () => {
    mockServer({
      'GET /suggestions': minutes([point(1)]),
      'POST /suggestions/1/accept': { suggestion: added(1), task: { id: 101 } },
      'POST /suggestions/undo': { status: 409, body: { error: 'It is too late to undo this.' } }
    })
    render(<MinutesActionPoints postId='9' onMeetingPage minutesUrl='/post/9' />, wrap)
    await userEvent.click(await screen.findByRole('button', { name: 'Add as task' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo adding Task 1' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('It is too late to undo this.')
    expect(screen.getByTestId('points-answered')).toBeInTheDocument()
  })

  it('shows the second person who answered first', async () => {
    mockServer({
      'GET /suggestions': minutes([point(1)]),
      'POST /suggestions/1/accept': { status: 409, body: { error: 'Zenab already answered this action point.', suggestion: added(1) } }
    })
    render(<MinutesActionPoints postId='9' />, wrap)
    await userEvent.click(await screen.findByRole('button', { name: 'Add as task' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Zenab already answered this action point.')
    expect(screen.getByTestId('task-added')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add as task' })).toBeNull()
  })
})

describe('the number of points waiting for me', () => {
  function Count () {
    return <span data-testid='count'>{useWaitingPoints()}</span>
  }

  it('is looked up, and again after a point is answered', async () => {
    let count = 2
    mockServer({ 'GET /suggestions/mine/count': () => ({ count }) })
    render(<Count />)
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('2'))
    count = 1
    act(() => pointsChanged())
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('1'))
  })

  it('stays at zero when the server cannot be reached', async () => {
    global.fetch = jest.fn(async () => { throw new Error('offline') })
    render(<Count />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    expect(screen.getByTestId('count')).toHaveTextContent('0')
  })
})
