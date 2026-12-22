/**
 * Agora: what can be done with an action point of meeting minutes (add as task, I'll do it,
 * not a task, not mine, add all, dismiss the rest), each with Undo. Shared by the Action
 * points box and "From the minutes, for you" on My tasks.
 *
 * onSuggestions(list): these action points changed. onTask(task) / onTaskGone(taskIds):
 * a task was made, or removed again by Undo.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { tasksApi } from './api'
import { pointsChanged } from './useWaitingPoints'

/** How long the Undo button stays. The server accepts an undo a while longer. */
export const POINT_UNDO_MS = 15000

export default function usePointActions ({ onSuggestions, onTask, onTaskGone } = {}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [undos, setUndos] = useState([])
  const timers = useRef({})

  useEffect(() => () => { Object.values(timers.current).forEach(clearTimeout) }, [])

  const apply = list => {
    if (onSuggestions) onSuggestions(list)
    pointsChanged()
  }

  const run = async fn => {
    setBusy(true); setError(null)
    try {
      await fn()
    } catch (e) {
      // Someone else was first: show what the action point is now
      if (e.data && e.data.suggestion) apply([e.data.suggestion])
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const forget = key => {
    clearTimeout(timers.current[key])
    setUndos(list => list.filter(u => u.key !== key))
  }

  const offerUndo = undo => {
    const key = 'points-' + undo.what + '-' + undo.ids.join('-')
    forget(key)
    setUndos(list => [...list, { ...undo, key }])
    timers.current[key] = setTimeout(() => forget(key), POINT_UNDO_MS)
  }

  const undo = u => {
    forget(u.key)
    return run(async () => {
      const res = await tasksApi('/suggestions/undo', { ids: u.ids, what: u.what })
      apply(res.suggestions)
      if (res.error) setError(res.error)
      // When only some could be undone, only their tasks are gone
      if (onTaskGone && u.taskIds) {
        const undone = new Set(res.suggestions.map(s => s.id))
        onTaskGone(u.taskIds.filter((_, i) => undone.has(u.ids[i])))
      }
    })
  }

  const added = (s, res) => {
    apply([res.suggestion])
    if (onTask) onTask(res.task, res.suggestion)
    offerUndo({ what: 'decision', ids: [s.id], taskIds: [res.task.id], message: t('Added as a task.'), ariaLabel: t('Undo adding {{what}}', { what: s.what }) })
  }

  return {
    busy,
    error,
    add: (s, changes = {}) => run(async () => added(s, await tasksApi(`/suggestions/${s.id}/accept`, changes))),
    take: s => run(async () => added(s, await tasksApi(`/suggestions/${s.id}/take`, {}))),
    dismiss: s => run(async () => {
      apply([(await tasksApi(`/suggestions/${s.id}/dismiss`, {})).suggestion])
      offerUndo({ what: 'decision', ids: [s.id], message: t('Marked as not a task.'), ariaLabel: t('Undo not a task for {{what}}', { what: s.what }) })
    }),
    notMine: s => run(async () => {
      apply([(await tasksApi(`/suggestions/${s.id}/not-mine`, {})).suggestion])
      offerUndo({ what: 'not-mine', ids: [s.id], message: t('Taken off your list.'), ariaLabel: t('Undo not mine for {{what}}', { what: s.what }) })
    }),
    addAll: minutesPostId => run(async () => {
      const res = await tasksApi('/suggestions/accept-all', { minutesPostId })
      apply(res.suggestions)
      if (!res.suggestions.length) return
      offerUndo({ what: 'decision', ids: res.suggestions.map(s => s.id), taskIds: res.tasks.map(x => x.id), message: t('{{count}} tasks added', { count: res.suggestions.length }), ariaLabel: t('Undo add all') })
    }),
    dismissRest: minutesPostId => run(async () => {
      const res = await tasksApi('/suggestions/dismiss-rest', { minutesPostId })
      apply(res.suggestions)
      if (!res.suggestions.length) return
      offerUndo({ what: 'decision', ids: res.suggestions.map(s => s.id), message: t('{{count}} not a task', { count: res.suggestions.length }), ariaLabel: t('Undo dismiss the rest') })
    }),
    toasts: undos.map(u => ({ key: u.key, message: u.message, ariaLabel: u.ariaLabel, onUndo: () => undo(u) }))
  }
}
