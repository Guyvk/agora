import { cn } from 'util/index'
import { get, filter } from 'lodash/fp'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import EventInviteDialog from 'components/EventInviteDialog'
import { FlagCover } from 'components/FlagBadge'
import EventDate from '../EventDate'
import EventTimeDisplay from 'components/EventTimeDisplay/EventTimeDisplay'
import EventRSVP from '../EventRSVP'
import PostTitle from '../PostTitle'
import PostContent from '../PostContent'
import PeopleInfo from 'components/PostCard/PeopleInfo'
import { RESPONSES } from '@hylo/presenters/EventInvitationPresenter'
import classes from '../PostBody/PostBody.module.scss'
import GuestLinkPanel from '@/agora/meeting/GuestLinkPanel' // Agora: guests in a meeting
import MeetingPad from '@/agora/meeting/MeetingPad' // Agora: agenda and notes of a meeting

function EventBody (props) {
  const [showInviteDialog, setShowInviteDialog] = useState(false)
  const { t } = useTranslation()

  const toggleInviteDialog = () => setShowInviteDialog(!showInviteDialog)

  const { currentUser, event, canEditEvent, onEditEvent, isFlagged, flagCover = true, onRevealFlagged, respondToEvent, slug, expanded, className, constrained, onClick, togglePeopleDialog } = props
  const { id, startTime, endTime, timezone, eventInvitations, groups } = event

  const firstAttachment = event.attachments?.[0]
  const attachmentType = firstAttachment?.type

  const eventAttendees = filter(ei => ei.response === RESPONSES.YES, eventInvitations)
  const now = new Date()
  // Past = the end time (or the start time when there is no end) is behind us
  const lastMoment = endTime || startTime
  const isPastEvent = !!lastMoment && new Date(lastMoment) < now
  const isUpcoming = startTime && new Date(startTime) > now && (new Date(startTime) - now) <= 72 * 60 * 60 * 1000 // 72 hours in milliseconds
  const isHappeningNow = startTime && endTime && new Date(startTime) <= now && now <= new Date(endTime)

  return (
    <div className='relative'>
      {isFlagged && flagCover &&
        <FlagCover post={event} onView={onRevealFlagged} />}

      <div className={cn(classes.body, classes.eventBody, { [classes.smallMargin]: !expanded, [classes.eventImage]: attachmentType === 'image', [classes.constrained]: constrained }, className)}>
        <div className={cn('flex flex-col', { [classes.constrained]: constrained, [classes.isFlagged]: isFlagged })}>
          <div className='flex flex-row gap-5 items-center justify-start mb-4'>
            <EventDate startTime={startTime} />
            <div className='flex flex-col gap-0 min-w-0'>
              <div className={cn('text-xs text-foreground/50 flex flex-row gap-2 items-center')} onClick={onClick}>
                {isHappeningNow && <div className='bg-selected/10 p-1 rounded-lg text-selected text-xs font-bold flex items-center justify-center inline-block px-2'>{t('Happening now!')}</div>}
                {!isHappeningNow && isUpcoming && <div className='bg-accent/10 p-1 rounded-lg text-accent text-xs font-bold flex items-center justify-center inline-block px-2'>{t('Upcoming')}</div>}
                <EventTimeDisplay
                  startTime={startTime}
                  endTime={endTime}
                  timezone={timezone}
                  showSecondary={expanded}
                  showTooltip={!expanded}
                  tooltipId={`event-time-${id}`}
                />
                {isPastEvent && (
                  <span className='ml-2 px-2 inline-block p-1 rounded-md bg-error/10 text-error text-xs font-bold' data-testid='event-passed'>{/* Agora: Meeting or Event */}{event.agoraKind === 'meeting' ? t('This meeting has passed') : t('This event has passed')}</span>
                )}
                {isPastEvent && canEditEvent && onEditEvent && (
                  <button
                    type='button'
                    onClick={(e) => { e.stopPropagation(); onEditEvent() }}
                    className='px-2 p-1 rounded-md border border-foreground/20 text-foreground text-xs hover:border-foreground/60 transition-all'
                  >
                    {t('Set a new date')}
                  </button>
                )}
              </div>
              <PostTitle {...event} constrained={constrained} onClick={onClick} />
            </div>
          </div>
          <div className={cn(classes.eventDetails, { [classes.constrained]: constrained })}>
            <PostContent
              {...event}
              onClick={onClick}
              constrained={constrained}
              expanded={expanded}
              slug={slug}
            />
          </div>
        </div>

        <div className='border-2 mt-2 justify-between flex border-t-foreground/30 border-x-foreground/20 border-b-foreground/10 p-4 background-darkening/10 rounded-lg border-dashed relative text-center'>
          <div onClick={onClick}>
            <div className={classes.fade} />
            <PeopleInfo
              people={eventAttendees}
              peopleTotal={eventAttendees.length}
              excludePersonId={get('id', currentUser)}
              onClick={currentUser && togglePeopleDialog}
              phrases={{
                emptyMessage: isPastEvent ? t('No one attended') : t('No one is attending yet'),
                phraseSingular: isPastEvent ? t('attended') : t('is attending'),
                mePhraseSingular: isPastEvent ? t('attended') : t('are attending'),
                pluralPhrase: isPastEvent ? t('attended') : t('attending')
              }}
            />
          </div>

          {currentUser && !isPastEvent && (
            <div className='flex flex-row gap-2'>
              <div className={classes.rsvp}>
                <EventRSVP {...event} respondToEvent={respondToEvent} />
              </div>
              <button onClick={toggleInviteDialog} className='flex flex-col relative transition-all border-2 border-foreground/20 rounded-md bg-background text-foreground text-foreground hover:text-foreground p-1 px-2'>
                {t('Invite')}
              </button>
            </div>
          )}
        </div>
        {/* Agora: on the event's own page, a guest link for people without an account */}
        {/* Agora: guest links only for a Meeting; an Event has no meeting room */}
        {expanded && currentUser && event.agoraKind !== 'event' && <MeetingPad postId={id} />} {/* Agora */}
        {expanded && currentUser && event.agoraKind !== 'event' && <GuestLinkPanel postId={id} />}
        {showInviteDialog && (
          <EventInviteDialog
            eventId={id}
            eventTitle={event.title}
            eventInvitations={eventInvitations}
            forGroups={groups}
            onClose={toggleInviteDialog}
          />
        )}
      </div>
    </div>
  )
}

export default EventBody
