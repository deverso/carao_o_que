import { useEffect, useRef, type CSSProperties } from 'react'

/** Barra no topo da tela que enche em `durationMs`; cheia, chama `onDone`. */
export function TimerBar({ durationMs, onDone }: { durationMs: number; onDone: () => void }) {
  const doneRef = useRef(onDone)
  useEffect(() => {
    doneRef.current = onDone
  }, [onDone])
  useEffect(() => {
    const timer = setTimeout(() => doneRef.current(), durationMs)
    return () => clearTimeout(timer)
  }, [durationMs])
  return (
    <div
      role="progressbar"
      aria-label="Tempo até a próxima tela"
      className="absolute inset-x-0 top-0 h-[0.8vh] min-h-1 bg-white/10"
    >
      <div
        className="k-timer h-full origin-left bg-pink-400"
        style={{ '--k-timer-ms': `${durationMs}ms` } as CSSProperties}
      />
    </div>
  )
}
