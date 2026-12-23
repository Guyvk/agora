/**
 * Agora: the action points of a meeting's minutes. Each one is a SUGGESTED task: nothing lands
 * on anyone's list until the person named, the host of the meeting or a steward adds it, or a
 * member takes one that names nobody. The host and stewards also get "Add all" and "Dismiss
 * the rest". Shown under the minutes post, and on the meeting's own page (onMeetingPage),
 * where it becomes one quiet line once every point is answered. Hidden when the post is not a
 * minutes post or the viewer is not in the circle; under the minutes also when there are no
 * action points. Server part: /noo/agora/tasks/api/suggestions.
 * Props: postId (the minutes post), onMeetingPage, minutesUrl
 */
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import Button from 'components/ui/button'
import { tasksApi } from './api'
import ActionPointRow from './ActionPointRow'
import UndoToasts from './UndoToasts'
import usePointActions from './usePointActions'

export default function MinutesActionPoints ({ postId, onMeetingPage = false, minutesUrl }) {
  const { t } = useTranslation()
  const [data, setData] = useState(null)

  useEffect(() => {
    let cancelled = false
    setData(null)
    tasksApi(`/suggestions?minutesPostId=${encodeURIComponent(postId)}`)
      .then(d => { if (!cancelled) setData(d) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [postId])

  const actions = usePointActions({
    onSuggestions: list => setData(d => d && { ...d, suggestions: d.suggestions.map(x => list.find(n => n.id === x.id) || x) })
  })

  if (!data || !data.isMinutes) return null
  const suggestions = data.suggestions
  const readMinutes = onMeetingPage && minutesUrl && <Link to={minutesUrl} className='underline'>{t('Read the full minutes')}</Link>
  const open = suggestions.filter(s => s.status === 'open')

  if (onMeetingPage && !open.length) {
    const added = suggestions.filter(s => s.status === 'accepted').length
    const not = suggestions.filter(s => s.status === 'dismissed').length
    return (
      <>
        <p className='m-0 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground' data-testid='points-answered'>
          <span>
            {suggestions.length
              ? [added > 0 && t('{{count}} tasks added', { count: added }), not > 0 && t('{{count}} not a task', { count: not })].filter(Boolean).join(', ')
              : t('The minutes are ready.')}
          </span>
          {readMinutes}
        </p>
        {actions.error && <p role='alert' className='m-0 mt-1 text-sm text-destructive'>{actions.error}</p>}
        <UndoToasts items={actions.toasts} />
      </>
    )
  }
  if (!suggestions.length) return null

  // Points that name me come first; the order stays the same while answering
  const ordered = [...suggestions.filter(s => s.forMe), ...suggestions.filter(s => !s.forMe)]
  const canAddAll = data.canAcceptAll && open.some(s => s.people.some(p => p.status !== 'declined'))
  const canDismissRest = data.canAcceptAll && open.length > 0
  return (
    <section data-testid='action-points' aria-label={t('Action points')} className={(onMeetingPage ? '' : 'mt-4 ') + 'rounded-lg border border-border bg-card p-3 sm:p-4 flex flex-col gap-3'}>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='m-0 text-lg font-semibold text-foreground'>{t('Action points')}</h2>
        {(canAddAll || canDismissRest) && (
          <div className='flex flex-wrap gap-2'>
            {canAddAll && <Button type='button' variant='outline' disabled={actions.busy} onClick={() => actions.addAll(postId)}>{t('Add all')}</Button>}
            {canDismissRest && <Button type='button' variant='outline' disabled={actions.busy} onClick={() => actions.dismissRest(postId)}>{t('Dismiss the rest')}</Button>}
          </div>
        )}
      </div>
      {readMinutes && <p className='m-0 text-sm'>{readMinutes}</p>}
      <p className='m-0 text-sm text-muted-foreground'>{t('These are suggestions. Nothing is added to anyone\'s list until the person, the host or a steward says yes.')}</p>
      {actions.error && <p role='alert' className='m-0 text-sm text-destructive'>{actions.error}</p>}
      <ul className='list-none p-0 m-0 flex flex-col gap-2'>
        {ordered.map(s => <ActionPointRow key={s.id} s={s} actions={actions} />)}
      </ul>
      <UndoToasts items={actions.toasts} />
    </section>
  )
}
