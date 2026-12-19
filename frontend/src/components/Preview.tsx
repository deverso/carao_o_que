import { useEffect, useRef, useState } from 'react'
import { LyricsDebug } from '../debug/LyricsDebug'
import { useActivity } from '../hooks/useActivity'
import type { QueueItem } from '../queue/queue'
import { LyricsView } from './LyricsView'

/** Player do karaokê: instrumental, capa ao fundo e letra sincronizada, com tela cheia. */
export function Preview({
  item,
  lyricsRevision = 0,
}: {
  item: QueueItem
  lyricsRevision?: number
}) {
  const sectionRef = useRef<HTMLElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const [lyricsVersion, setLyricsVersion] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  // Mouse em cima da barra: não esconde enquanto a pessoa mexe nos controles.
  const [hovering, setHovering] = useState(false)
  const active = useActivity(fullscreen)
  const showControls = !fullscreen || active || hovering

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === sectionRef.current)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void sectionRef.current?.requestFullscreen()
  }

  const track = item.track
  if (!track?.audio_url) return null
  return (
    <section
      ref={sectionRef}
      aria-label="Player"
      className={`relative overflow-hidden border-neutral-800 bg-black ${
        fullscreen ? 'h-screen w-screen' : 'rounded-lg border'
      } ${showControls ? '' : 'cursor-none'}`}
    >
      {track.cover_url && (
        <img src={track.cover_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
      <div
        className={`relative flex flex-col gap-3 bg-black/70 ${fullscreen ? 'h-full px-6' : 'p-4'}`}
      >
        <div
          data-testid="player-bar"
          aria-hidden={!showControls || undefined}
          onMouseEnter={() => setHovering(true)}
          onMouseLeave={() => setHovering(false)}
          className={`flex flex-col gap-2 transition-opacity duration-300 ${
            fullscreen
              ? 'absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/90 to-black/50 px-6 pt-4 pb-2'
              : ''
          } ${showControls ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 truncate font-semibold">
              {track.metadata?.title ?? item.videoId}
            </p>
            <button
              type="button"
              onClick={toggleFullscreen}
              className="shrink-0 rounded px-2 py-1 text-sm text-pink-300 hover:bg-neutral-800"
            >
              {fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            </button>
          </div>
          <audio
            ref={audioRef}
            key={item.videoId}
            controls
            autoPlay
            src={track.audio_url}
            className="w-full"
          />
        </div>
        <div className={fullscreen ? 'min-h-0 flex-1' : ''}>
          <LyricsView
            key={`${item.videoId}-${lyricsVersion}-${lyricsRevision}`}
            videoId={item.videoId}
            audioRef={audioRef}
            fullscreen={fullscreen}
            toolbarVisible={showControls}
          />
        </div>
        {/* DEBUG TEMPORÁRIO (fica fora da tela cheia) */}
        {!fullscreen && (
          <LyricsDebug videoId={item.videoId} onChanged={() => setLyricsVersion((v) => v + 1)} />
        )}
      </div>
    </section>
  )
}
