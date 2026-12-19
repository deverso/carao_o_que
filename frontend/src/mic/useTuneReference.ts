import { useEffect, useRef, type RefObject } from 'react'

export const TUNE_REFERENCE_MS = 25

/**
 * Manda para a afinação suave a nota da voz original no ponto da música (ou null quando a
 * música está parada ou sem melodia, e aí a afinação usa o semitom mais próximo).
 */
export function useTuneReference({
  mediaRef,
  active,
  referenceAt,
  setReference,
}: {
  mediaRef: RefObject<HTMLMediaElement | null>
  active: boolean
  referenceAt: (timeS: number) => number | null
  setReference: (midi: number | null) => void
}) {
  const referenceRef = useRef(referenceAt)
  useEffect(() => {
    referenceRef.current = referenceAt
  }, [referenceAt])

  useEffect(() => {
    if (!active) return
    let last: number | null | undefined
    const timer = setInterval(() => {
      const media = mediaRef.current
      const note =
        media && !media.paused && !media.ended ? referenceRef.current(media.currentTime) : null
      if (note !== last) {
        last = note
        setReference(note)
      }
    }, TUNE_REFERENCE_MS)
    return () => {
      clearInterval(timer)
      setReference(null)
    }
  }, [active, mediaRef, setReference])
}
