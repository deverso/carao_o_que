import { useEffect, useState, type RefObject } from 'react'
import type { LyricLine } from '../api/types'
import { findActiveIndex, findActiveWord, lyricTime } from './sync'

export interface ActivePosition {
  line: number
  word: number
}

const NONE: ActivePosition = { line: -1, word: -1 }

/**
 * Relógio único ancorado no áudio: lê `audio.currentTime` a cada frame
 * (requestAnimationFrame) e só re-renderiza quando a linha ou a palavra ativa muda.
 */
export function useActiveLine(
  audioRef: RefObject<HTMLAudioElement | null>,
  lines: LyricLine[],
  offsetMs: number,
  enabled: boolean,
): ActivePosition {
  const [active, setActive] = useState<ActivePosition>(NONE)

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !enabled || lines.length === 0) {
      setActive(NONE)
      return
    }
    let frame = 0
    const tick = () => {
      const t = lyricTime(audio.currentTime, offsetMs)
      const line = findActiveIndex(lines, t)
      const word = line >= 0 ? findActiveWord(lines[line]!.words, t) : -1
      setActive((prev) => (prev.line === line && prev.word === word ? prev : { line, word }))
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
