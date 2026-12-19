import { useEffect, useState, type RefObject } from 'react'
import type { LyricLine } from '../api/types'
import { findActiveIndex, lyricTime } from './sync'

/**
 * Relógio único ancorado no áudio: lê `audio.currentTime` a cada frame
 * (requestAnimationFrame) e só re-renderiza quando a linha ativa muda.
 */
export function useActiveLine(
  audioRef: RefObject<HTMLAudioElement | null>,
  lines: LyricLine[],
  offsetMs: number,
  enabled: boolean,
): number {
  const [active, setActive] = useState(-1)

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !enabled || lines.length === 0) {
      setActive(-1)
      return
    }
    let frame = 0
    const tick = () => {
      setActive(findActiveIndex(lines, lyricTime(audio.currentTime, offsetMs)))
      if (!audio.paused) frame = requestAnimationFrame(tick)
    }
    const start = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(tick)
    }
    // Pausado, ainda atualiza em seek; tocando, o rAF cuida.
    audio.addEventListener('play', start)
    audio.addEventListener('seeked', start)
    audio.addEventListener('loadedmetadata', start)
    start()
    return () => {
      cancelAnimationFrame(frame)
      audio.removeEventListener('play', start)
      audio.removeEventListener('seeked', start)
      audio.removeEventListener('loadedmetadata', start)
    }
  }, [audioRef, lines, offsetMs, enabled])

  return active
}
