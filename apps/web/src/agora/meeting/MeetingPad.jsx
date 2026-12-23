/**
 * Agora: the agenda of a meeting and the notes written in it, on the meeting's
 * own page (apps/backend/api/controllers/MeetingController.js, "pad").
 *
 * Everyone who can see the meeting sees the agenda. Members of its circle add
 * points and tick them off; whoever added a point, the host and stewards can
 * change, move and remove it, with Undo. The notes of a meeting are shown to
 * the members who were in it, like its chat.
 */
import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DateTime } from 'luxon'
import { ArrowDown, ArrowUp, ListChecks, NotebookPen, Pencil, Trash2 } from 'lucide-react'

const base = postId => `/noo/meeting/${encodeURIComponent(postId)}`
// One colour per person, the same order as in the meeting room
const COLOURS = ['#c2255c', '#1971c2', '#2b8a3e', '#9c36b5', '#b35c00', '#0c8599', '#6741d9', '#846358']
const REFRESH_EVERY = 20000

async function call (url, body) {
  const options = { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'X-Agora': '1' } }
  if (body) {
    options.headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(body)
  }
  const res = await fetch(url, options)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || '')
  return data
}

const inputClass = 'min-w-0 bg-background border-2 border-foreground/20 rounded-md px-2 py-1 text-sm'
const buttonClass = 'border-2 border-foreground/20 rounded-lg px-3 py-1 text-sm hover:border-foreground/50 transition-all disabled:opacity-50'
const iconClass = 'p-1 rounded text-foreground/50 hover:text-foreground disabled:opacity-25'

function PointForm ({ initial, submitLabel, onSubmit, onCancel, busy }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState(initial?.title || '')
  const [minutes, setMinutes] = useState(initial?.minutes ? String(initial.minutes) : '')
  const [person, setPerson] = useState(initial?.person || '')

  const submit = async event => {
    event.preventDefault()
    if (!title.trim()) return
    // What was typed stays in the fields until the server has it
    if (await onSubmit({ title: title.trim(), minutes, person }) && !initial) {
      setTitle('')
      setMinutes('')
      setPerson('')
    }
  }

  return (
    <form className='flex flex-row flex-wrap gap-2 mt-2' onSubmit={submit}>
      <input className={`${inputClass} basis-full`} value={title} maxLength={200} onChange={e => setTitle(e.target.value)} placeholder={t('New agenda point')} aria-label={t('Agenda point')} />
      <input className={`${inputClass} w-24`} value={minutes} type='number' min='1' max='600' onChange={e => setMinutes(e.target.value)} placeholder={t('Minutes')} aria-label={t('Minutes (optional)')} />
      <input className={`${inputClass} flex-1`} value={person} maxLength={80} onChange={e => setPerson(e.target.value)} placeholder={t('Who (optional)')} aria-label={t('Who (optional)')} />
      <button type='submit' className={buttonClass} disabled={busy}>{submitLabel}</button>
      {onCancel && <button type='button' className={buttonClass} onClick={onCancel}>{t('Cancel')}</button>}
    </form>
  )
}

export default function MeetingPad ({ postId }) {
  const { t } = useTranslation()
  const [data, setData] = useState(null)
  const [editing, setEditing] = useState(null)
  const [undo, setUndo] = useState(null) // { label, body }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let stopped = false
    setData(null)
    setEditing(null)
    setUndo(null)
    if (!postId) return
    // An answer that arrives after the page moved to another meeting is ignored
    const refresh = () => call(`${base(postId)}/pad`)
      .then(answer => { if (!stopped) setData(answer?.agenda ? answer : null) })
      .catch(() => {})
    refresh()
    const timer = setInterval(() => { if (!stopped && !document.hidden) refresh() }, REFRESH_EVERY)
    return () => { stopped = true; clearInterval(timer) }
  }, [postId])

  const change = useCallback(async body => {
    setBusy(true)
    setError(null)
    try {
      const answer = await call(`${base(postId)}/agenda`, body)
      setData(current => ({ ...current, agenda: answer.agenda }))
      return true
    } catch (e) {
      setError(e.message || t('Something went wrong. Try again in a minute.'))
      return false
    } finally {
      setBusy(false)
    }
  }, [postId, t])

  if (!data) return null
  const { agenda, meetings = [] } = data
  if (!agenda.points.length && !agenda.canAdd && !meetings.length) return null

  const remove = async point => {
    if (await change({ op: 'remove', itemId: point.id })) {
      setUndo({ label: t('Removed "{{title}}".', { title: point.title }), body: { op: 'restore', itemId: point.id } })
    }
  }

  const update = async (point, fields) => {
    if (!(await change({ op: 'update', itemId: point.id, ...fields }))) return false
    setEditing(null)
    setUndo({
      label: t('Changed "{{title}}".', { title: fields.title }),
      body: { op: 'update', itemId: point.id, title: point.title, minutes: point.minutes ?? '', person: point.person ?? '' }
    })
    return true
  }

  return (
    <div className='border-2 border-foreground/20 rounded-lg p-3 mt-2 text-left text-sm' data-testid='agora-meeting-pad'>
      <div className='flex items-center gap-2 font-bold'>
        <ListChecks className='w-4 h-4 shrink-0 text-foreground/50' />
        {t('Agenda')}
      </div>
      {!agenda.points.length && <p className='text-foreground/70 mt-1'>{t('No agenda points yet.')}</p>}
      <ol className='flex flex-col gap-1 mt-1'>
        {agenda.points.map((point, index) => (
          <li key={point.id}>
            {editing === point.id
              ? <PointForm initial={point} submitLabel={t('Save')} busy={busy} onSubmit={fields => update(point, fields)} onCancel={() => setEditing(null)} />
              : (
                <div className='flex flex-row items-start gap-2'>
                  <input
                    type='checkbox'
                    className='mt-1'
                    checked={point.done}
                    disabled={!point.canTick || busy}
                    onChange={e => change({ op: 'done', itemId: point.id, done: e.target.checked })}
                    aria-label={t('Handled: {{title}}', { title: point.title })}
                  />
                  <div className='flex-1 min-w-0 break-words'>
                    <span className={point.done ? 'line-through text-foreground/50' : ''}>{point.title}</span>
                    {(point.minutes || point.person) && (
                      <span className='text-foreground/50 ml-2'>
                        {[point.minutes ? t('{{count}} min', { count: point.minutes }) : null, point.person].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </div>
                  {point.canChange && (
                    <div className='flex flex-row shrink-0'>
                      <button type='button' className={iconClass} disabled={busy || index === 0} onClick={() => change({ op: 'move', itemId: point.id, direction: 'up' })} aria-label={t('Move up')}><ArrowUp className='w-4 h-4' /></button>
                      <button type='button' className={iconClass} disabled={busy || index === agenda.points.length - 1} onClick={() => change({ op: 'move', itemId: point.id, direction: 'down' })} aria-label={t('Move down')}><ArrowDown className='w-4 h-4' /></button>
                      <button type='button' className={iconClass} onClick={() => setEditing(point.id)} aria-label={t('Edit')}><Pencil className='w-4 h-4' /></button>
                      <button type='button' className={iconClass} disabled={busy} onClick={() => remove(point)} aria-label={t('Remove')}><Trash2 className='w-4 h-4' /></button>
                    </div>
                  )}
                </div>
                )}
          </li>
        ))}
      </ol>
      {undo && (
        <div className='flex flex-row items-center gap-2 mt-2' role='status'>
          <span className='break-words min-w-0'>{undo.label}</span>
          <button type='button' className={buttonClass} disabled={busy} onClick={async () => { if (await change(undo.body)) setUndo(null) }}>{t('Undo')}</button>
        </div>
      )}
      {agenda.canAdd && <PointForm submitLabel={t('Add')} busy={busy} onSubmit={fields => change({ op: 'add', ...fields })} />}
      {error && <p className='text-destructive mt-2' role='alert'>{error}</p>}

      {meetings.length > 0 && (
        <div className='mt-3 border-t-2 border-foreground/10 pt-2'>
          <div className='flex items-center gap-2 font-bold'>
            <NotebookPen className='w-4 h-4 shrink-0 text-foreground/50' />
            {t('Notes')}
          </div>
          {meetings.map(meeting => (
            <div key={meeting.sessionId} className='mt-1'>
              <p className='text-foreground/50'>{DateTime.fromISO(meeting.startedAt).toLocaleString(DateTime.DATETIME_MED)}</p>
              <ul className='flex flex-col gap-1'>
                {meeting.notes.map(note => (
                  <li key={note.id} className='border-l-4 pl-2' style={{ borderColor: COLOURS[note.colour] }}>
                    <span className='font-bold mr-1' style={{ color: COLOURS[note.colour] }}>{note.name}</span>
                    <span className='whitespace-pre-wrap break-words'>{note.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
