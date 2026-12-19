import { useEffect, useState } from 'react'

/** Quanto tempo parado até esconder os controles em tela cheia. */
export const IDLE_AFTER_MS = 3000

/**
 * True enquanto o usuário mexe o mouse (ou teclado/toque) e por `idleMs` depois disso.
 * Desligado, fica sempre true.
 */
export function useActivity(enabled: boolean, idleMs = IDLE_AFTER_MS): boolean {
  const [active, setActive] = useState(true)

  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const wake = () => {
      setActive(true)
      clearTimeout(timer)
      timer = setTimeout(() => setActive(false), idleMs)
    }
    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel'] as const
    events.forEach((name) => document.addEventListener(name, wake, { passive: true }))
    wake()
    return () => {
      clearTimeout(timer)
      events.forEach((name) => document.removeEventListener(name, wake))
    }
  }, [enabled, idleMs])

  return enabled ? active : true
}
