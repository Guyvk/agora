/**
 * Agora: the Circles line in the menu of the 7BP Home only. It opens the
 * Circles page inside the app. Like the Tasks line it is part of the menu
 * itself, so it is there on an existing installation without any data change.
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { CircleDot } from 'lucide-react'
import MenuLink from 'routes/AuthLayoutRouter/components/ContextMenu/MenuLink'
import useMainCircle, { isMainCircleGroup } from '@/agora/mainCircle/mainCircle'
import { circlesUrl } from './api'

export default function CirclesMenuLink ({ group }) {
  const { t } = useTranslation()
  const mainCircle = useMainCircle()
  if (!isMainCircleGroup(mainCircle, group)) return null
  return (
    <div className='px-1.5 pb-2 border-t border-foreground/10 pt-2'>
      <MenuLink
        to={circlesUrl(mainCircle.slug)}
        data-testid='agora-circles-menu-link'
        className='flex items-center gap-2 text-base font-medium text-foreground hover:text-foreground border-2 border-transparent hover:border-foreground/50 hover:bg-card rounded-md p-1 pl-2 w-full transition-all opacity-85 hover:opacity-100'
      >
        <CircleDot className='w-4 h-4 shrink-0' />
        <span>{t('Circles')}</span>
      </MenuLink>
    </div>
  )
}
