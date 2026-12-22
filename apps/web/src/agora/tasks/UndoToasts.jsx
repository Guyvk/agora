// Agora: the little "Undo" bars at the bottom of a tasks page. items: [{ key, message, ariaLabel, onUndo }]
// All of them go into one stack at the bottom of the screen, so two lists never cover each other.
import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import Button from 'components/ui/button'

function stack () {
  let el = document.getElementById('agora-undo')
  if (!el) {
    el = document.createElement('div')
    el.id = 'agora-undo'
    el.className = 'fixed bottom-4 left-1/2 -translate-x-1/2 z-[1000] flex flex-col gap-2 w-max max-w-[calc(100vw-2rem)]'
    document.body.appendChild(el)
  }
  return el
}

export default function UndoToasts ({ items }) {
  const { t } = useTranslation()
  if (!items.length) return null
  return createPortal(
    <>
      {items.map(item => (
        <div key={item.key} role='status' className='flex items-center gap-3 rounded-md bg-foreground text-background px-4 py-2 text-sm shadow-lg'>
          {item.message}
          <Button type='button' size='sm' variant='secondary' onClick={item.onUndo} aria-label={item.ariaLabel}>{t('Undo')}</Button>
        </div>
      ))}
    </>,
    stack()
  )
}
