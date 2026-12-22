import React from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { CalendarClock } from 'lucide-react'
import { postUrl } from '@hylo/navigation'
import Button from '@/components/ui/button'
import MainCircleMark from '@/agora/mainCircle/MainCircleMark'
import { ACCENT_BG } from '@/agora/mainCircle/mainCircle'
import { circleDetailUrl } from './api'

/**
 * Agora: one circle on the Circles page: picture, name, what it does, who
 * leads it, how many members, its next meeting, and one button at the top
 * right. Joining and asking to join happen in Hylo's own panel for the circle
 * (with its join questions and agreements), opened inside the app.
 */

/** Date and time in the viewer's own time zone. */
export function meetingWhen (iso, language) {
  if (!iso) return ''
  const options = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }
  try {
    return new Date(iso).toLocaleString(language, options)
  } catch (e) {
    return new Date(iso).toLocaleString()
  }
}

function CircleButton ({ circle, mainSlug }) {
  const { t } = useTranslation()
  const detail = circleDetailUrl(mainSlug, circle.slug)

  if (circle.state === 'invitation') {
    return <span data-testid='agora-circle-state' className='shrink-0 text-sm text-foreground/60'>{t('By invitation')}</span>
  }
  if (circle.state === 'requested') {
    return (
      <Button asChild variant='outline' size='sm' className='shrink-0 text-foreground/70'>
        <Link to={detail} data-testid='agora-circle-state'>{t('Request sent')}</Link>
      </Button>
    )
  }
  const open = circle.state === 'open'
  const label = open ? t('Open') : circle.state === 'join' ? t('Join') : t('Ask to join')
  return (
    <Button asChild variant={open ? 'outline' : 'secondary'} size='sm' className={open ? 'shrink-0' : 'shrink-0 border-2 border-selected font-bold'}>
      <Link to={open ? `/groups/${circle.slug}` : detail} data-testid='agora-circle-state'>{label}</Link>
    </Button>
  )
}

export default function CircleCard ({ circle, mainSlug }) {
  const { t, i18n } = useTranslation()
  const meeting = circle.nextMeeting
  const home = circle.isMember ? `/groups/${circle.slug}` : circleDetailUrl(mainSlug, circle.slug)
  return (
    <article data-testid={`agora-circle-${circle.slug}`} className='rounded-lg border-2 border-foreground/10 bg-card p-3 sm:p-4'>
      <div className='flex items-start gap-3'>
        <span
          aria-hidden='true'
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-cover bg-center ${ACCENT_BG}`}
          style={circle.avatarUrl ? { backgroundImage: `url(${JSON.stringify(circle.avatarUrl)})` } : {}}
        >
          {!circle.avatarUrl && <MainCircleMark className='h-7' />}
        </span>
        <div className='min-w-0 flex-1'>
          <h3 className='m-0 text-lg font-bold leading-6 break-words'>
            <Link to={home} className='text-foreground hover:underline'>{circle.name}</Link>
          </h3>
          <p className='m-0 text-sm text-foreground/60'>{t('{{count}} Members', { count: circle.memberCount })}</p>
        </div>
        <CircleButton circle={circle} mainSlug={mainSlug} />
      </div>

      {circle.text
        ? <p className='mt-2 mb-0 text-foreground/80 break-words'>{circle.text}</p>
        : (
          <p className='mt-2 mb-0 text-sm text-foreground/50'>
            {circle.canEdit
              ? <Link to={`/groups/${circle.slug}/settings`} className='underline text-foreground/60'>{t('No description yet')}</Link>
              : t('No description yet')}
          </p>
          )}

      {circle.leads.length > 0 && (
        <p data-testid='agora-circle-leads' className='mt-2 mb-0 text-sm text-foreground/80 break-words'>
          {t('Led by {{names}}', { names: circle.leads.map(l => l.name).join(', '), interpolation: { escapeValue: false } })}
        </p>
      )}

      {meeting && (
        <p data-testid='agora-circle-meeting' className='mt-2 mb-0 text-sm flex items-start gap-2 text-foreground/80'>
          <CalendarClock className='w-4 h-4 mt-0.5 shrink-0' aria-hidden='true' />
          <span className='min-w-0 break-words'>
            {t('Next meeting')}:{' '}
            <Link
              to={postUrl(meeting.id, circle.isMember ? { context: 'groups', groupSlug: circle.slug } : {})}
              className='font-medium text-foreground underline'
            >
              {meetingWhen(meeting.startsAt, i18n?.language)}
            </Link>
            {meeting.title ? <span className='text-foreground/60'> · {meeting.title}</span> : null}
          </span>
        </p>
      )}
    </article>
  )
}
