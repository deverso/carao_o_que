import { useEffect, useRef, useState, type RefObject } from 'react'
import type { LyricLine } from '../api/types'
import { activeAt, lyricTime, type ActivePosition } from './sync'

export type { ActivePosition }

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
      const { line, word } = activeAt(lines, lyricTime(audio.currentTime, offsetMs))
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

/**
 * Mesmo relógio, mas para quem não tem o <audio> (o celular): `getTimeS` diz a posição do
 * player em segundos, e o rAF roda enquanto `enabled`.
 */
export function useActiveLineAt(
  getTimeS: () => number,
  lines: LyricLine[],
  offsetMs: number,
  enabled: boolean,
): ActivePosition {
  const [active, setActive] = useState<ActivePosition>(NONE)
  const getTime = useRef(getTimeS)
  useEffect(() => {
    getTime.current = getTimeS
  }, [getTimeS])

  useEffect(() => {
    if (!enabled || lines.length === 0) return
    let frame = 0
    const tick = () => {
      const next = activeAt(lines, lyricTime(getTime.current(), offsetMs))
      setActive((prev) => (prev.line === next.line && prev.word === next.word ? prev : next))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [lines, offsetMs, enabled])

  return enabled && lines.length > 0 ? active : NONE
}
