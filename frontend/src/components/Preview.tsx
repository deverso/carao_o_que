import type { QueueItem } from '../queue/queue'

/** Pré-escuta simples do instrumental. O player completo vem na Fase 2. */
export function Preview({ item }: { item: QueueItem }) {
  const track = item.track
  if (!track?.audio_url) return null
  return (
    <section className="relative overflow-hidden rounded-lg border border-neutral-800">
      {track.cover_url && (
        <img src={track.cover_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
      <div className="relative flex flex-col gap-3 bg-black/60 p-4">
        <p className="font-semibold">{track.metadata?.title ?? item.videoId}</p>
        <audio key={item.videoId} controls autoPlay src={track.audio_url} className="w-full" />
      </div>
    </section>
  )
}
