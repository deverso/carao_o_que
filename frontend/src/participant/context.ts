import { createContext, useContext } from 'react'
import type { Participant } from '../api/types'

/** Perfil de quem está usando este celular; null fora da tela do celular. */
export const ParticipantContext = createContext<Participant | null>(null)

export function useParticipant(): Participant | null {
  return useContext(ParticipantContext)
}
