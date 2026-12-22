/**
 * Agora: how many action points from meeting minutes wait for my answer, for the small number
 * on the My tasks button. Looked up again after I answer one, when I come back to the window
 * and every few minutes.
 */
import { useEffect, useState } from 'react'
import { tasksApi } from './api'

const CHANGED = 'agora:points-changed'
const EVERY_MS = 3 * 60000

/** Call after an action point was answered, so the number is looked up again. */
export function pointsChanged () {
  window.dispatchEvent(new Event(CHANGED))
}

export default function useWaitingPoints (enabled = true) {
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (!enabled) return undefined
    let cancelled = false
    const look = () => tasksApi('/suggestions/mine/count')
      .then(d => { if (!cancelled) setCount(Number(d.count) || 0) })
      .catch(() => {})
    look()
    const timer = setInterval(look, EVERY_MS)
    window.addEventListener(CHANGED, look)
    window.addEventListener('focus', look)
    return () => {
      cancelled = true
      clearInterval(timer)
      window.removeEventListener(CHANGED, look)
      window.removeEventListener('focus', look)
    }
  }, [enabled])

  return count
}
