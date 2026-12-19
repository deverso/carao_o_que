import { useEffect, useState } from 'react'
import { getParticipant } from '../api/client'
import type { Participant } from '../api/types'
import { TimerBar } from './TimerBar'

/** Tempo da tela final do vídeo de karaokê antes da próxima música. */
export const SHOW_END_MS = 15000

function useParticipant(id: string | undefined): Participant | null {
  const [state, setState] = useState<{ id: string; participant: Participant } | null>(null)
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    getParticipant(id, controller.signal)
      .then((participant) => setState({ id, participant }))
      .catch(() => {
        // Perfil apagado ou backend fora: a tela final aparece sem nome e foto.
      })
    return () => controller.abort()
  }, [id])
  return id && state?.id === id ? state.participant : null
}

/** Tela do fim da música: quem cantou e o veredito (por enquanto, a frase sem nota). */
export function EndScreen({
  participantId,
  message,
  onNext,
  onClose,
}: {
  participantId?: string
  message: string
  onNext: () => void
  onClose: () => void
}) {
  const participant = useParticipant(participantId)
  return (
    <div
      role="dialog"
      aria-label="Fim da música"
      className="k-in absolute inset-0 z-40 flex flex-col items-center justify-center gap-[3vh] bg-black p-6 text-center"
    >
      <TimerBar durationMs={SHOW_END_MS} onDone={onNext} />
      {participant && (
        <div className="flex flex-col items-center gap-[1.5vh]">
          {participant.photo_url ? (
            <img
              src={participant.photo_url}
              alt={`Foto de ${participant.name}`}
              className="h-[18vh] min-h-24 w-[18vh] min-w-24 rounded-full border-4 border-pink-400 object-cover"
            />
          ) : (
            <div
              aria-hidden
              className="flex h-[18vh] min-h-24 w-[18vh] min-w-24 items-center justify-center rounded-full border-4 border-pink-400 bg-neutral-800 text-[6vh] font-bold"
            >
              {participant.name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <p className="text-[4vh] font-bold text-pink-300">{participant.name}</p>
        </div>
      )}
      <p className="max-w-[80%] text-[3.6vh] leading-snug font-semibold text-white">{message}</p>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={onNext}
          className="rounded-full bg-pink-500 px-5 py-2 text-sm font-semibold text-white hover:bg-pink-400"
        >
          Próxima música
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full bg-neutral-800 px-5 py-2 text-sm text-neutral-200 hover:bg-neutral-700"
        >
          Ficar nesta música
        </button>
      </div>
    </div>
  )
}
