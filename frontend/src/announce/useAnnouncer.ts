import { useCallback, useState } from 'react'
import { getParticipant } from '../api/client'
import { setPlayerDuck } from '../audio/usePlayerGain'
import type { QueueItem } from '../queue/queue'
import {
  announceItem,
  cancelSpeech,
  loadAnnounceEnabled,
  saveAnnounceEnabled,
  speak,
} from './announce'

export interface Announcer {
  enabled: boolean
  setEnabled: (enabled: boolean) => void
  /** Anuncia a música que vai começar (se o anúncio estiver ligado). */
  announce: (item: QueueItem) => void
  /** Corta o anúncio em andamento (e devolve o volume da música). */
  cancel: () => void
}

export function useAnnouncer(): Announcer {
  const [enabled, setEnabledState] = useState(loadAnnounceEnabled)
  const setEnabled = useCallback((value: boolean) => {
    setEnabledState(value)
    saveAnnounceEnabled(value)
    if (!value) cancelSpeech()
  }, [])
  const announce = useCallback(
    (item: QueueItem) => {
      if (!enabled) return
      void announceItem(item, {
        getName: async (id, signal) => (await getParticipant(id, signal)).name,
        speak,
        duck: setPlayerDuck,
      })
    },
    [enabled],
  )
  return { enabled, setEnabled, announce, cancel: cancelSpeech }
}
