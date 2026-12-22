/**
 * Agora: one action point from meeting minutes. One click answers it: "Add as task" takes the
 * suggested people, date and project as they are, "Not a task" dismisses it, "I'll do it" takes
 * one that names nobody. "Change" opens the people, date and project first.
 * Props: s (the suggestion), actions (usePointActions), notMine (also offer "Not mine"),
 * children (an extra line under the text, for example the meeting).
 */
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import Button from 'components/ui/button'
import { circleTasksUrl, formatDay, tasksApi } from './api'
import Avatars from './Avatars'

const fieldClasses = 'h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const quietClasses = 'bg-transparent border-none p-0 text-sm underline text-muted-foreground hover:text-foreground'

/** People chips with a remove button and an "Add person" list. */
function PeoplePicker ({ ids, members, names, onChange, label }) {
  const { t } = useTranslation()
  const byId = { ...names, ...Object.fromEntries(members.map(m => [String(m.id), m.name])) }
  const free = members.filter(m => !ids.includes(String(m.id)))
  return (
    <span className='inline-flex flex-wrap items-center gap-1'>
      {ids.map(id => (
        <span key={id} className='inline-flex items-center gap-1 rounded-full bg-selected px-2 py-0.5 text-xs text-foreground'>
          {byId[id] || id}
          <button type='button' aria-label={t('Remove {{name}}', { name: byId[id] || id })} onClick={() => onChange(ids.filter(x => x !== id))}>×</button>
        </span>
      ))}
      {free.length > 0 && (
        <select className={fieldClasses} aria-label={label} value='' onChange={e => e.target.value && onChange([...ids, e.target.value])}>
          <option value=''>{t('Add a person')}</option>
          {free.map(m => <option key={m.id} value={String(m.id)}>{m.name}</option>)}
        </select>
      )}
    </span>
  )
}

export default function ActionPointRow ({ s, actions, notMine = false, children }) {
  const { t } = useTranslation()
  const [changing, setChanging] = useState(false)
  const [meta, setMeta] = useState(null)
  const [changes, setChanges] = useState({}) // only what was changed is sent
  const open = s.status === 'open'
  const named = s.people.filter(p => p.status !== 'declined')
  const ids = changes.assigneeIds || named.map(p => String(p.id))
  const due = changes.dueDate !== undefined ? (changes.dueDate || '') : (s.dueDate || '')
  const projectId = changes.projectId !== undefined ? (changes.projectId || '') : (s.projectId ? String(s.projectId) : '')
  const shown = s.status === 'accepted' && s.taskPeople && s.taskPeople.length ? s.taskPeople : named
  const taskLink = s.taskId ? circleTasksUrl(s.groupSlug, s.taskId) : null

  const toggle = () => {
    if (changing) { setChanging(false); setChanges({}); return }
    setChanging(true)
    if (!meta) tasksApi(`/meta?groupId=${encodeURIComponent(s.groupId)}`).then(setMeta).catch(() => {})
  }
  const change = patch => setChanges(c => ({ ...c, ...patch }))

  return (
    <li className='rounded-md border border-border bg-card p-3 flex flex-col gap-2' data-testid='action-point' data-suggestion-id={s.id}>
      <p className='m-0 font-semibold text-foreground break-words'>
        {s.forMe && <span className='mr-2 inline-block rounded-full bg-selected px-2 py-0.5 align-middle text-xs font-semibold text-foreground'>{t('For you')}</span>}
        {s.what}
      </p>
      {children}
      {!(changing && open) && (
        <p className='m-0 flex flex-wrap items-center gap-2 text-sm text-muted-foreground'>
          <Avatars people={shown} max={4} />
          <span>{shown.map(p => p.name).join(', ') || s.whoText || t('Nobody yet')}</span>
          {s.dueDate && <span>{formatDay(s.dueDate)}</span>}
          {s.projectName && <span>{s.projectName}</span>}
        </p>
      )}
      {changing && open && s.canDecide && (
        <div className='flex flex-wrap items-center gap-2 text-sm'>
          <PeoplePicker ids={ids} members={meta ? meta.members : []} names={Object.fromEntries(named.map(p => [String(p.id), p.name]))} onChange={list => change({ assigneeIds: list })} label={t('Add a person to {{what}}', { what: s.what })} />
          <input type='date' className={fieldClasses} aria-label={t('Due date')} value={due} onChange={e => change({ dueDate: e.target.value || null })} />
          <select className={fieldClasses} aria-label={t('Project')} value={projectId} onChange={e => change({ projectId: e.target.value || null })}>
            <option value=''>{t('No project')}</option>
            {(meta ? meta.projects : []).map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
          </select>
        </div>
      )}
      {open && (s.canDecide || s.canTake) && (
        <div className='flex flex-wrap items-center gap-2'>
          {s.canTake && <Button type='button' variant='secondary' disabled={actions.busy} onClick={() => actions.take(s)}>{t('I\'ll do it')}</Button>}
          {s.canDecide && <Button type='button' variant={s.canTake ? 'outline' : 'secondary'} disabled={actions.busy} onClick={() => actions.add(s, changes)}>{t('Add as task')}</Button>}
          {s.canDecide && <Button type='button' variant='outline' disabled={actions.busy} onClick={() => actions.dismiss(s)}>{t('Not a task')}</Button>}
          {s.canDecide && <button type='button' className={quietClasses} aria-expanded={changing} onClick={toggle}>{t('Change')}</button>}
          {notMine && <button type='button' className={quietClasses} disabled={actions.busy} onClick={() => actions.notMine(s)}>{t('Not mine')}</button>}
        </div>
      )}
      {open && !s.canDecide && !s.canTake && <p className='m-0 text-xs text-muted-foreground'>{t('Waiting for a decision')}</p>}
      {s.status === 'accepted' && (
        <p className='m-0 text-sm text-foreground' data-testid='task-added'>
          {t('Task added')}
          {taskLink && <> {' - '}<Link to={taskLink} className='underline'>{t('Open the task')}</Link></>}
          {' '}<span className='text-muted-foreground'>({s.taskStatus === 'done' ? t('done') : t('not done yet')})</span>
        </p>
      )}
      {s.status === 'dismissed' && <p className='m-0 text-sm text-muted-foreground'>{t('Not a task')}</p>}
    </li>
  )
}
