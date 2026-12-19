import { useCallback, useEffect, useState } from 'react'
import { getLoudness } from '../api/client'
import type { TrackLoudness } from '../api/types'
import { loadTrims, saveTrims, type Trims } from './trims'

const finite = (n: unknown) => typeof n === 'number' && Number.isFinite(n)
const valid = (l: TrackLoudness | null | undefined): l is TrackLoudness =>
  !!l && finite(l.gain_db) && finite(l.voice_target_lufs)

export interface Levels {
  loudness: TrackLoudness | null
  trims: Trims
  setTrims: (patch: Partial<Trims>) => void
}

/** Nível automático da música (do backend) e o ajuste fino dela (deste navegador). */
export function useLevels(videoId: string): Levels {
  const [state, setState] = useState<{ videoId: string; loudness: TrackLoudness | null }>({
    videoId,
    loudness: null,
  })
  const [trimState, setTrimState] = useState(() => ({ videoId, trims: loadTrims(videoId) }))

  useEffect(() => {
    const controller = new AbortController()
    getLoudness(videoId, controller.signal)
      .then((loudness) => setState({ videoId, loudness: valid(loudness) ? loudness : null }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ videoId, loudness: null })
      })
    return () => controller.abort()
  }, [videoId])

  const trims = trimState.videoId === videoId ? trimState.trims : loadTrims(videoId)
  const setTrims = useCallback(
    (patch: Partial<Trims>) => {
      setTrimState((current) => {
        const base = current.videoId === videoId ? current.trims : loadTrims(videoId)
        const next = { ...base, ...patch }
        saveTrims(videoId, next)
        return { videoId, trims: next }
      })
    },
    [videoId],
  )

  return { loudness: state.videoId === videoId ? state.loudness : null, trims, setTrims }
}
