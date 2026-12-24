import { useEffect, useRef, useState } from 'react'
import { nextRound } from '../background/shuffle'

/**
 * Vídeo de fundo do player: mudo, um por música, em loop, sorteado em ordem aleatória a
 * cada música (`songId`). Em loop, a música pausada ou mais longa que o vídeo não deixa o
 * fundo acabar nem trocar no meio. É só enfeite: não tem som nem controles e não mexe no
 * relógio da letra (que é o player de áudio). Some enquanto não está tocando, e aí aparece
 * o que estiver por baixo (a capa).
 */
export function BackgroundVideo({
  urls,
  songId = null,
  className = '',
}: {
  urls: string[]
  songId?: string | null
  className?: string
}) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  // Sorteio do primeiro vídeo, feito uma vez (os outros entram nas rodadas seguintes).
  const [seed] = useState(Math.random)
  const queueRef = useRef<string[]>([])
  const errorsRef = useRef(0)
  const songRef = useRef(songId)
  const current =
    chosen && urls.includes(chosen) ? chosen : (urls[Math.floor(seed * urls.length)] ?? null)

  function advance() {
    let queue = queueRef.current.filter((u) => urls.includes(u) && u !== current)
    if (queue.length === 0) queue = nextRound(urls, current)
    const [next = null, ...rest] = queue
    queueRef.current = rest
    setChosen(next)
  }

  // Música nova: sorteia outro vídeo (passa por todos antes de repetir).
  useEffect(() => {
    if (songRef.current === songId) return
    songRef.current = songId
    advance()
    // advance lê o estado atual; só a troca de música dispara o sorteio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId])

  if (!current) return null
  return (
    <video
      src={current}
      muted
      autoPlay
      playsInline
      disablePictureInPicture
      preload="auto"
      aria-hidden
      tabIndex={-1}
      data-testid="background-video"
      loop
      onLoadedMetadata={(e) => {
        // Começa num ponto qualquer, para não abrir sempre pela mesma cena.
        const video = e.currentTarget
        if (Number.isFinite(video.duration) && video.duration > 120) {
          video.currentTime = Math.random() * (video.duration - 60)
        }
      }}
      onPlaying={() => {
        errorsRef.current = 0
        setPlaying(true)
      }}
      onError={() => {
        setPlaying(false)
        // Um arquivo ruim pula para o próximo; se todos falharem, fica a capa.
        errorsRef.current += 1
        if (errorsRef.current < urls.length) advance()
      }}
      className={`pointer-events-none object-cover transition-opacity duration-700 ${
        playing ? 'opacity-100' : 'opacity-0'
      } ${className}`}
    />
  )
}
