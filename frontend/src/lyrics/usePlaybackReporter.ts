import { useEffect, type RefObject } from 'react'
import { reportPlayback } from '../api/client'

/** De quanto em quanto tempo o PC repete o estado, mesmo sem mudança (o celular corrige a deriva). */
export const REPORT_EVERY_MS = 2000

/**
 * O player do PC conta ao backend o que está tocando (música, posição, play/pausa e offset),
 * para o celular mostrar a letra no mesmo ponto. Falhas são ignoradas: é só um espelho.
 */
export function usePlaybackReporter(
  audioRef: RefObject<HTMLAudioElement | null>,
  videoId: string,
  offsetMs: number,
) {
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const send = () =>
      void reportPlayback({
        video_id: videoId,
        position_s: audio.currentTime || 0,
        playing: !audio.paused && !audio.ended,
        offset_ms: Math.round(offsetMs),
      }).catch(() => {})
    const events = ['play', 'pause', 'seeked', 'ended', 'ratechange', 'loadedmetadata'] as const
    events.forEach((name) => audio.addEventListener(name, send))
    const timer = setInterval(send, REPORT_EVERY_MS)
    send()
    return () => {
      events.forEach((name) => audio.removeEventListener(name, send))
      clearInterval(timer)
      // Fechou o player: o celular mostra que nada está tocando.
      void reportPlayback({ video_id: null, position_s: 0, playing: false, offset_ms: 0 }).catch(
        () => {},
      )
    }
  }, [audioRef, videoId, offsetMs])
}
