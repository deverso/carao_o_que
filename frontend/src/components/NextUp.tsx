import { songName } from '../announce/announce'
import { useParticipantProfile } from '../participant/useParticipantProfile'
import type { QueueItem } from '../queue/queue'

/** Canto das telas de nota/ranking (onde fica o QR Code): a próxima música e quem canta. */
export function NextUpCorner({ item, className = '' }: { item: QueueItem; className?: string }) {
  const participant = useParticipantProfile(item.participantId)
  const song = songName(item) || item.videoId
  return (
    <aside
      aria-label="Próxima música"
      className={`flex max-w-[32vw] flex-col items-end gap-[0.4vh] rounded-xl border border-pink-400/60 bg-neutral-900/90 px-[1.6vh] py-[1.2vh] text-right shadow-lg ${className}`}
    >
      <p className="text-[1.8vh] font-semibold tracking-wide text-pink-300 uppercase">Próxima</p>
      <p className="line-clamp-2 text-[2.6vh] leading-tight font-bold text-white">{song}</p>
      {participant && (
        <p className="truncate text-[2.2vh] text-neutral-200">
          Canta: <span className="font-semibold text-pink-200">{participant.name}</span>
        </p>
      )}
    </aside>
  )
}
