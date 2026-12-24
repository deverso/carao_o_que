import { useEffect, useState } from 'react'
import { getParticipant } from '../api/client'
import type { Participant } from '../api/types'

/** Perfil (nome e foto) de um participante pelo id; null enquanto carrega ou se não existir. */
export function useParticipantProfile(id: string | undefined): Participant | null {
  const [state, setState] = useState<{ id: string; participant: Participant } | null>(null)
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    getParticipant(id, controller.signal)
      .then((participant) => setState({ id, participant }))
      .catch(() => {
        // Perfil apagado ou backend fora: a tela segue sem nome e foto.
      })
    return () => controller.abort()
  }, [id])
  return id && state?.id === id ? state.participant : null
}
