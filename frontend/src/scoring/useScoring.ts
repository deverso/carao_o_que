import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { getMelody } from '../api/client'
import type { Melody } from '../api/types'
import { Scorer, type Feedback, type ScoreSummary } from './scorer'

export const SAMPLE_MS = 50
/** Tempo total do retorno na tela, incluindo a saída subindo (ver .k-feedback). */
export const FEEDBACK_MS = 2400

export interface ScoringState {
  /** A música tem melodia de referência (dá para pontuar com o microfone ligado). */
  available: boolean
  /** Retorno da última frase; `id` muda a cada um para reanimar. */
  feedback: { label: Feedback; id: number } | null
  /** Resumo da música até agora (chamado no fim). */
  summary: () => ScoreSummary | null
  /** Nota da voz original no instante (MIDI), ou null em pausa/sem melodia. */
  referenceAt: (timeS: number) => number | null
}

/** Ouve o microfone enquanto a música toca e compara com a melodia da voz original. */
export function useScoring({
  videoId,
  mediaRef,
  enabled,
  micLive,
  readNote,
}: {
  videoId: string
  mediaRef: RefObject<HTMLMediaElement | null>
  enabled: boolean
  micLive: boolean
  readNote: () => number | null
}): ScoringState {
  const [melody, setMelody] = useState<{ videoId: string; melody: Melody } | null>(null)
  const [feedback, setFeedback] = useState<ScoringState['feedback']>(null)
  const scorerRef = useRef<{ videoId: string; scorer: Scorer } | null>(null)
  const readRef = useRef(readNote)
  useEffect(() => {
    readRef.current = readNote
  }, [readNote])

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    getMelody(videoId, controller.signal)
      .then((m) => {
        if (Array.isArray(m?.notes) && m.hop_ms > 0) setMelody({ videoId, melody: m })
      })
      .catch(() => {
        // Sem melodia (vídeo de karaokê, faixa antiga sem voz): a música não pontua.
      })
    return () => controller.abort()
  }, [videoId, enabled])

  const current = enabled && melody?.videoId === videoId ? melody.melody : null

  // Um placar novo para cada música.
  useEffect(() => {
    scorerRef.current = current ? { videoId, scorer: new Scorer(current) } : null
  }, [current, videoId])

  useEffect(() => {
    if (!current || !micLive) return
    let nextId = 0
    let hide: ReturnType<typeof setTimeout> | undefined
    const timer = setInterval(() => {
      const media = mediaRef.current
      const entry = scorerRef.current
      if (!media || !entry || entry.videoId !== videoId || media.paused || media.ended) return
      const label = entry.scorer.sample(media.currentTime, readRef.current())
      if (label) {
        nextId += 1
        setFeedback({ label, id: nextId })
        clearTimeout(hide)
        hide = setTimeout(() => setFeedback(null), FEEDBACK_MS)
      }
    }, SAMPLE_MS)
    const media = mediaRef.current
    const onSeek = () => {
      if (media) scorerRef.current?.scorer.seek(media.currentTime)
    }
    // Tocou de novo desde o começo: placar zerado.
    const onPlay = () => {
      if (media && media.currentTime < 1)
        scorerRef.current = { videoId, scorer: new Scorer(current) }
    }
    media?.addEventListener('seeked', onSeek)
    media?.addEventListener('play', onPlay)
    return () => {
      clearInterval(timer)
      clearTimeout(hide)
      media?.removeEventListener('seeked', onSeek)
      media?.removeEventListener('play', onPlay)
    }
  }, [current, micLive, videoId, mediaRef])

  const summary = useCallback(() => {
    const entry = scorerRef.current
    return entry && entry.videoId === videoId ? entry.scorer.summary() : null
  }, [videoId])

  const melodyRef = useRef<Melody | null>(null)
  useEffect(() => {
    melodyRef.current = current
  }, [current])
  const referenceAt = useCallback((timeS: number) => {
    const m = melodyRef.current
    if (!m) return null
    return m.notes[Math.round((timeS * 1000) / m.hop_ms)] ?? null
  }, [])

  return { available: current !== null, feedback, summary, referenceAt }
}
