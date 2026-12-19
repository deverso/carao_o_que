import { useRef, useState } from 'react'
import { LyricsDebug } from '../debug/LyricsDebug'
import type { QueueItem } from '../queue/queue'
import { LyricsView } from './LyricsView'

/** Player simples: instrumental, capa ao fundo e letra sincronizada. O player completo vem na Fase 2. */
export function Preview({
  item,
  lyricsRevision = 0,
}: {
  item: QueueItem
  lyricsRevision?: number
}) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [lyricsVersion, setLyricsVersion] = useState(0)
  const track = item.track
  if (!track?.audio_url) return null
  return (
    <section className="relative overflow-hidden rounded-lg border border-neutral-800">
      {track.cover_url && (
        <img src={track.cover_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
      <div className="relative flex flex-col gap-3 bg-black/70 p-4">
        <p className="font-semibold">{track.metadata?.title ?? item.videoId}</p>
        <audio
          ref={audioRef}
          key={item.videoId}
          controls
          autoPlay
          src={track.audio_url}
          className="w-full"
        />
        <LyricsView
          key={`${item.videoId}-${lyricsVersion}-${lyricsRevision}`}
          videoId={item.videoId}
          audioRef={audioRef}
        />
        {/* DEBUG TEMPORÁRIO */}
        <LyricsDebug videoId={item.videoId} onChanged={() => setLyricsVersion((v) => v + 1)} />
      </div>
    </section>
  )
}
