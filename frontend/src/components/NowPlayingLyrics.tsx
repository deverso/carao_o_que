import { useCallback, useEffect, useRef, useState } from 'react'
import { getLyrics, getPlayback } from '../api/client'
import type { Lyrics, PlaybackState } from '../api/types'
import { useKeepAwake } from '../hooks/useKeepAwake'
import { useActiveLineAt } from '../lyrics/useActiveLine'
import { LyricsLines } from './LyricsLines'

export const LYRICS_ALIGN_POLL_MS = 5000

interface Props {
  /** Intervalo de consulta do player do PC. */
  pollMs?: number
  /** Título da música para o cabeçalho (vem da fila). */
  titleFor?: (videoId: string) => string | null
  /** Vídeo que já é karaokê: a letra está no próprio vídeo, no telão. */
  isVideo?: (videoId: string) => boolean
}

interface Clock {
  positionS: number
  playing: boolean
  /** performance.now() de quando a resposta chegou. */
  at: number
}

/**
 * Letra da música que está tocando no PC, no mesmo ponto dele. A posição chega do backend a
 * cada `pollMs` e, entre uma consulta e outra, avança pelo relógio do celular.
 */
export function NowPlayingLyrics({ pollMs = 1000, titleFor, isVideo }: Props) {
  const [state, setState] = useState<PlaybackState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const clock = useRef<Clock>({ positionS: 0, playing: false, at: 0 })
  // Na tela da letra, o celular não apaga.
  useKeepAwake(true)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const controller = new AbortController()
    const poll = () => {
      getPlayback(controller.signal)
        .then((next) => {
          if (stopped) return
          clock.current = {
            positionS: next.position_s,
            playing: next.playing,
            at: performance.now(),
          }
          setState(next)
          setError(null)
        })
        .catch((err: unknown) => {
          if (!stopped) setError(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          if (!stopped) timer = setTimeout(poll, pollMs)
        })
    }
    poll()
    return () => {
      stopped = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [pollMs])

  const videoId = state?.live ? state.video_id : null
  const [lyrics, setLyrics] = useState<{ videoId: string; data: Lyrics } | null>(null)
  const [lyricsError, setLyricsError] = useState<string | null>(null)
  const current = lyrics && lyrics.videoId === videoId ? lyrics.data : null
  const aligning = current?.word_timing === 'aligning'

  useEffect(() => {
    if (!videoId) return
    const controller = new AbortController()
    // Já tem a letra e ela não está alinhando: nada a buscar.
    if (current && !aligning) return
    const timer = setTimeout(
      () => {
        getLyrics(videoId, false, controller.signal)
          .then((data) => {
            setLyrics({ videoId, data })
            setLyricsError(null)
          })
          .catch((err: unknown) => {
            if (!controller.signal.aborted)
              setLyricsError(err instanceof Error ? err.message : String(err))
          })
      },
      current ? LYRICS_ALIGN_POLL_MS : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [videoId, current, aligning])

  const getTimeS = useCallback(() => {
    const c = clock.current
    return c.playing ? c.positionS + (performance.now() - c.at) / 1000 : c.positionS
  }, [])
  const lines = current?.lines ?? []
  const synced = current?.synced ?? false
  const { line: active, word: activeWord } = useActiveLineAt(
    getTimeS,
    lines,
    state?.offset_ms ?? 0,
    synced,
  )

  if (error && !state) {
    return (
      <p role="alert" className="text-sm text-red-300">
        Não consegui falar com o PC: {error}
      </p>
    )
  }
  if (!state) return <p className="text-sm text-neutral-400">Conectando ao PC…</p>
  if (!videoId) {
    return (
      <p className="text-sm text-neutral-400">
        Nada tocando no PC agora. Quando uma música começar, a letra aparece aqui.
      </p>
    )
  }

  if (isVideo?.(videoId)) {
    return (
      <section aria-label="Letra atual" className="flex flex-col gap-2">
        <p className="text-sm font-medium text-neutral-300">
          {titleFor?.(videoId) ?? 'Tocando no PC'}
        </p>
        <p className="rounded-lg bg-neutral-900 p-4 text-lg">
          Esta música é um vídeo de karaokê: a letra está no telão. 🎤
        </p>
      </section>
    )
  }

  return (
    <section aria-label="Letra atual" className="flex flex-col gap-3">
      <p className="text-sm font-medium text-neutral-300">
        {titleFor?.(videoId) ?? 'Tocando no PC'}
        {!state.playing && <span className="ml-2 text-neutral-500">(pausada)</span>}
      </p>
      {lyricsError && !current ? (
        <p role="alert" className="text-sm text-red-300">
          Erro ao buscar a letra: {lyricsError}
        </p>
      ) : !current ? (
        <p className="text-sm text-neutral-400">Buscando letra…</p>
      ) : lines.length === 0 ? (
        <p className="text-sm text-neutral-400">Essa música ainda não tem letra.</p>
      ) : (
        <LyricsLines
          lines={lines}
          synced={synced}
          active={active}
          activeWord={activeWord}
          className="h-[70vh] py-[30vh] text-3xl"
        />
      )}
    </section>
  )
}
