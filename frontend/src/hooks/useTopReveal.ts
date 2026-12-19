import { useEffect, useState, type RefObject } from 'react'

/** Faixa do topo da tela que mostra os controles: 12% da altura, no mínimo 80 px. */
export function topZone(height: number): number {
  return Math.max(80, height * 0.12)
}

/** Folga abaixo dos controles antes de escondê-los de novo. */
export const HOLD_MARGIN_PX = 24

/**
 * Em tela cheia, os controles só aparecem com o mouse no topo da tela e somem quando ele
 * desce para fora deles (elementos marcados com `data-reveal` dentro de `container`).
 * Desligado (fora da tela cheia), fica sempre true.
 */
export function useTopReveal(enabled: boolean, container: RefObject<HTMLElement | null>): boolean {
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!enabled) return
    const holdBottom = () => {
      let bottom = 0
      container.current?.querySelectorAll('[data-reveal]').forEach((el) => {
        bottom = Math.max(bottom, el.getBoundingClientRect().bottom)
      })
      return bottom + HOLD_MARGIN_PX
    }
    const onMove = (event: MouseEvent) => {
      const y = event.clientY
      setShown((was) => (y <= topZone(window.innerHeight) ? true : was ? y <= holdBottom() : false))
    }
    const hide = () => setShown(false)
    document.addEventListener('mousemove', onMove, { passive: true })
    document.documentElement.addEventListener('mouseleave', hide)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.documentElement.removeEventListener('mouseleave', hide)
      setShown(false)
    }
  }, [enabled, container])

  return enabled ? shown : true
}
