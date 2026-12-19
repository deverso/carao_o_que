import { useEffect, useState } from 'react'

export const COUNT_UP_MS = 4500

/** Sobe rápido e desacelera nos últimos pontos (curva "ease out" de 5ª potência). */
export function countUpValue(target: number, progress: number): number {
  const p = Math.min(1, Math.max(0, progress))
  return Math.round(target * (1 - Math.pow(1 - p, 5)))
}

/** Número que sai de zero e chega em `target` em `durationMs`. */
export function useCountUp(target: number, durationMs = COUNT_UP_MS): number {
  const [value, setValue] = useState(0)
  useEffect(() => {
    let frame = 0
    const start = performance.now()
    const tick = (now: number) => {
      const progress = (now - start) / durationMs
      setValue(countUpValue(target, progress))
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, durationMs])
  return value
}
