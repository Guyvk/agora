// Agora: the agenda and notes of a meeting on its page, with a pretend server.
import React from 'react'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import MeetingPad from './MeetingPad'

// A busy test computer can be slow to re-render, so waits are generous.
const WAIT = { timeout: 10000 }
const point = fields => ({ id: '1', title: 'Budget', minutes: 10, person: 'Mina', done: false, canChange: true, canTick: true, ...fields })

let calls
function fakeServer (pad, answer) {
  calls = []
  global.fetch = jest.fn(async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null
    calls.push({ url, method: options.method, body, headers: options.headers })
    if (!body) return { ok: true, status: 200, json: async () => pad }
    const result = answer(body)
    return { ok: !result.error, status: result.error ? 403 : 200, json: async () => result }
  })
}

describe('MeetingPad', () => {
  const originalFetch = global.fetch
  afterEach(() => { global.fetch = originalFetch })

  it('shows the agenda and the notes as plain text', async () => {
    fakeServer({
      agenda: { canAdd: false, points: [point({ canChange: false, canTick: false })] },
      meetings: [{ sessionId: '3', startedAt: '2026-12-22T17:00:00.000Z', notes: [{ id: '9', name: 'Lars', colour: 1, text: '<b>not bold</b>' }] }]
    })
    render(<MeetingPad postId='5' />)
    expect(await screen.findByText('Budget', undefined, WAIT)).toBeInTheDocument()
    expect(screen.getByText('<b>not bold</b>')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull()
    expect(screen.getByRole('checkbox')).toBeDisabled()
    expect(calls[0].url).toBe('/noo/meeting/5/pad')
  })

  it('removes a point and brings it back with Undo', async () => {
    fakeServer({ agenda: { canAdd: true, points: [point()] }, meetings: [] }, body =>
      ({ agenda: { canAdd: true, points: body.op === 'restore' ? [point()] : [] } }))
    render(<MeetingPad postId='5' />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }, WAIT))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }, WAIT))
    expect(await screen.findByText('Budget', undefined, WAIT)).toBeInTheDocument()
    expect(calls.slice(1).map(c => c.body)).toEqual([{ op: 'remove', itemId: '1' }, { op: 'restore', itemId: '1' }])
    expect(calls[1].headers['X-Agora']).toBe('1')
  })

  it('keeps what was typed when adding fails', async () => {
    fakeServer({ agenda: { canAdd: true, points: [] }, meetings: [] }, () => ({ error: 'No.' }))
    render(<MeetingPad postId='5' />)
    const field = await screen.findByLabelText('Agenda point', undefined, WAIT)
    fireEvent.change(field, { target: { value: 'Festival' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No.'), WAIT)
    expect(field).toHaveValue('Festival')
  })

  it('changes a point and undoes the change', async () => {
    fakeServer({ agenda: { canAdd: true, points: [point()] }, meetings: [] }, body =>
      ({ agenda: { canAdd: true, points: [point({ title: body.title })] } }))
    render(<MeetingPad postId='5' />)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }, WAIT))
    fireEvent.change(screen.getAllByLabelText('Agenda point')[0], { target: { value: 'Money' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }, WAIT))
    await waitFor(() => expect(calls.length).toBe(3), WAIT)
    expect(calls[2].body).toEqual({ op: 'update', itemId: '1', title: 'Budget', minutes: 10, person: 'Mina' })
  })
})
