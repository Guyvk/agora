/**
 * Agora: "From the minutes, for you" at the top of My tasks: action points of meeting minutes
 * that name me and that I have not answered yet, with the same one-click buttons as under the
 * minutes, and "Not mine" (which takes me off; the host and stewards can still decide about
 * it). Hidden when there is nothing. Server part: /noo/agora/tasks/api/suggestions/mine.
 * Props: onAdded(task), onRemoved(taskIds), optional: a task was made, or undone again.
 */
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { formatDay, tasksApi } from './api'
import ActionPointRow from './ActionPointRow'
import UndoToasts from './UndoToasts'
import usePointActions from './usePointActions'

const waiting = s => s.status === 'open' && s.people.some(p => p.me && p.status === 'suggested')

export default function MinutesTasksForYou ({ onAdded, onRemoved }) {
  const { t } = useTranslation()
  const [all, setAll] = useState([]) // answered ones stay here, so Undo puts them back in place

  useEffect(() => {
    let cancelled = false
    tasksApi('/suggestions/mine').then(d => { if (!cancelled) setAll(d.suggestions) }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  const actions = usePointActions({
    onSuggestions: list => setAll(a => a.map(x => list.find(n => n.id === x.id) || x)),
    onTask: onAdded,
    onTaskGone: onRemoved
  })

  const list = all.filter(waiting)
  return (
    <>
      {(list.length > 0 || actions.error) && (
        <section data-testid='minutes-for-you' aria-label={t('From the minutes, for you')} className='rounded-lg border border-border bg-card p-3 sm:p-4 flex flex-col gap-2'>
          <h2 className='m-0 text-base font-semibold text-foreground'>{t('From the minutes, for you')} <span className='font-normal text-muted-foreground'>{list.length}</span></h2>
          {actions.error && <p role='alert' className='m-0 text-sm text-destructive'>{actions.error}</p>}
          <ul className='list-none p-0 m-0 flex flex-col gap-2'>
            {list.map(s => (
              <ActionPointRow key={s.id} s={{ ...s, forMe: false }} actions={actions} notMine>
                <p className='m-0 text-xs text-muted-foreground'>
                  <Link to={`/post/${s.minutesPostId}`} className='underline'>{s.meeting.title || t('the meeting')}</Link>
                  {s.meeting.date && <> {' - '}{formatDay(s.meeting.date)}</>}
                </p>
              </ActionPointRow>
            ))}
          </ul>
        </section>
      )}
      <UndoToasts items={actions.toasts} />
    </>
  )
}
