/**
 * Agora: on a meeting's own page, where people land after the call: what became of the meeting
 * that just ended. First "The minutes are being written", then, without a reload, its action
 * points (the same box as under the minutes) with a link to the full minutes. Stops checking
 * after half an hour and says so. Shows nothing for other people or when there is nothing.
 * Server part: /noo/agora/tasks/api/suggestions/meeting. Props: postId (the meeting)
 */
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { postUrl } from '@hylo/navigation'
import useRouteParams from 'hooks/useRouteParams'
import { tasksApi } from './api'
import MinutesActionPoints from './MinutesActionPoints'

export const FAST_MS = 5000
export const SLOW_MS = 20000
export const FAST_FOR_MS = 2 * 60000
export const GIVE_UP_MS = 30 * 60000

const WAITING = ['open', 'writing']

export default function MeetingFollowUp ({ postId }) {
  const { t } = useTranslation()
  const routeParams = useRouteParams()
  const [data, setData] = useState(null)
  const [gaveUp, setGaveUp] = useState(false)

  useEffect(() => {
    let cancelled = false
    let timer = null
    let waiting = false
    const started = Date.now()
    setData(null); setGaveUp(false)
    const again = () => {
      const passed = Date.now() - started
      if (passed >= GIVE_UP_MS) { setGaveUp(true); return }
      timer = setTimeout(look, passed < FAST_FOR_MS ? FAST_MS : SLOW_MS)
    }
    const look = () => tasksApi(`/suggestions/meeting?eventPostId=${encodeURIComponent(postId)}`)
      .then(d => {
        if (cancelled) return
        setData(d)
        waiting = WAITING.includes(d.state)
        if (waiting) again()
      })
      // A hiccup while waiting is tried again; a refusal ends it
      .catch(e => { if (!cancelled && waiting && e.status !== 403 && e.status !== 404) again() })
    look()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [postId])

  if (!data || data.state === 'none') return null

  let line = null
  if (data.state === 'no-minutes') line = t('No minutes came for this meeting.')
  // A meeting still going on has no minutes to be late with, however long the page has looked
  else if (data.state === 'open') line = t('The meeting has not ended yet. The minutes are written when it ends.')
  else if (gaveUp) line = t('The minutes have not come yet. This page stopped checking. Reload it to look again.')
  else line = t('The minutes are being written.')

  return (
    <div data-testid='meeting-follow-up' data-state={data.state} className='px-2 sm:px-4 pt-2 sm:pt-4 pb-2 empty:hidden'>
      {data.state === 'ready'
        ? <MinutesActionPoints postId={data.minutesPostId} onMeetingPage minutesUrl={postUrl(data.minutesPostId, { context: routeParams.context, groupSlug: routeParams.groupSlug })} />
        : <p role='status' className='m-0 rounded-lg border border-border bg-card p-3 text-sm text-foreground'>{line}</p>}
    </div>
  )
}
