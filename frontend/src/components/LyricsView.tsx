import { useEffect, useRef, useState, type RefObject } from 'react'
import { getLyrics } from '../api/client'
import type { Lyrics } from '../api/types'
import { loadOffset, saveOffset } from '../lyrics/sync'
import { useActiveLine } from '../lyrics/useActiveLine'
import { LyricsEditor } from './LyricsEditor'

type Load =
  { kind: 'loading' } | { kind: 'ok'; lyrics: Lyrics } | { kind: 'error'; message: string }

const OFFSET_STEP_MS = 250
export const ALIGN_POLL_MS = 5000

const WORD_TIMING_LABEL: Record<string, string> = {
  aligned: 'palavras alinhadas',
  aligning: 'alinhando palavras…',
}

function formatOffset(ms: number): string {
  const s = (ms / 1000).toFixed(2).replace('.', ',')
  return `${ms > 0 ? '+' : ''}${s} s`
}

const SOURCE_LABEL: Record<Lyrics['source'], string> = {
  lrclib: 'LRCLIB',
  manual: 'manual',
  none: '',
}

/** Linha ativa com as palavras já cantadas pintadas, estilo karaokê. */
function KaraokeLine({ words, activeWord }: { words: string[]; activeWord: number }) {
  return (
    <>
      {words.map((word, i) => (
        <span key={i}>
          <span
            data-sung={i <= activeWord ? 'true' : undefined}
            className={`transition-colors duration-150 ${
              i < activeWord ? 'text-pink-400' : i === activeWord ? 'text-pink-300' : 'text-white'
            }`}
          >
            {word}
          </span>
          {i < words.length - 1 ? ' ' : ''}
        </span>
      ))}
    </>
  )
}

interface Props {
  videoId: string
  audioRef: RefObject<HTMLAudioElement | null>
}

export function LyricsView({ videoId, audioRef }: Props) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [editing, setEditing] = useState(false)
  const [offsetMs, setOffsetMs] = useState(() => loadOffset(videoId))
  const [reloadKey, setReloadKey] = useState(0)
  const refresh = useRef(false)
  const containerRef = useRef<HTMLOListElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    getLyrics(videoId, refresh.current, controller.signal)
      .then((lyrics) => {
        setLoad({ kind: 'ok', lyrics })
        setEditing(lyrics.lines.length === 0)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setLoad({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
      })
    refresh.current = false
    return () => controller.abort()
  }, [videoId, reloadKey])

  // Enquanto o alinhamento palavra por palavra roda no backend, consulta de novo
  // em silêncio (sem piscar a tela) até ele terminar.
  const aligning = load.kind === 'ok' && load.lyrics.word_timing === 'aligning'
  useEffect(() => {
    if (!aligning) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      getLyrics(videoId, false, controller.signal)
        .then((lyrics) => setLoad({ kind: 'ok', lyrics }))
        .catch(() => setLoad((prev) => ({ ...prev })))
    }, ALIGN_POLL_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [aligning, load, videoId])

  const lyrics = load.kind === 'ok' ? load.lyrics : null
  const lines = lyrics?.lines ?? []
  const synced = lyrics?.synced ?? false
  const autoOffsetMs = lyrics?.auto_offset_ms ?? 0
  // O ajuste manual (− / +) soma por cima do offset automático.
  const totalOffsetMs = autoOffsetMs + offsetMs
  const { line: active, word: activeWord } = useActiveLine(
    audioRef,
    lines,
    totalOffsetMs,
    synced && !editing,
  )

  // Rolagem suave mantendo a linha ativa no centro.
  useEffect(() => {
    if (active < 0) return
    const el = containerRef.current?.children[active] as HTMLElement | undefined
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [active])

  function changeOffset(next: number) {
    setOffsetMs(next)
    saveOffset(videoId, next)
  }

  function seekTo(timeMs: number | null) {
    const audio = audioRef.current
    if (!audio || timeMs === null) return
    audio.currentTime = Math.max(0, (timeMs - totalOffsetMs) / 1000)
  }

  function refetch() {
    refresh.current = true
    setLoad({ kind: 'loading' })
    setReloadKey((k) => k + 1)
  }

  if (load.kind === 'loading') return <p className="text-sm text-neutral-300">Buscando letra…</p>
  if (load.kind === 'error') {
    return (
      <p role="alert" className="text-sm text-red-300">
        Erro ao buscar a letra: {load.message}
      </p>
    )
  }

  const current = load.lyrics
  const toolbarButton = 'rounded px-2 py-1 hover:bg-neutral-800'

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-300">
        {current.source !== 'none' && (
          <span className="rounded bg-neutral-800 px-1.5 py-0.5">
            {SOURCE_LABEL[current.source]} · {current.synced ? 'sincronizada' : 'sem tempos'}
          </span>
        )}
        {current.synced &&
          !editing &&
          current.word_timing &&
          WORD_TIMING_LABEL[current.word_timing] && (
            <span
              data-testid="word-timing"
              className={`rounded px-1.5 py-0.5 ${current.word_timing === 'aligned' ? 'bg-pink-900/70 text-pink-200' : 'bg-neutral-800 text-neutral-300'}`}
            >
              {WORD_TIMING_LABEL[current.word_timing]}
            </span>
          )}
        {current.synced && !editing && current.auto_offset_ms !== null && (
          <span
            className="rounded bg-emerald-900/70 px-1.5 py-0.5 text-emerald-200"
            data-testid="auto-offset"
            title={`Detectado pela voz (confiança ${Math.round((current.auto_offset_confidence ?? 0) * 100)}%)`}
          >
            sincronia automática {formatOffset(current.auto_offset_ms)}
          </span>
        )}
        {current.synced && !editing && (
          <span className="flex items-center gap-1" aria-label="Ajuste de offset da letra">
            Ajuste
            <button
              type="button"
              className={toolbarButton}
              aria-label="Atrasar letra"
              onClick={() => changeOffset(offsetMs - OFFSET_STEP_MS)}
            >
              −
            </button>
            <span className="w-16 text-center tabular-nums" data-testid="offset">
              {offsetMs > 0 ? '+' : ''}
              {offsetMs} ms
            </span>
            <button
              type="button"
              className={toolbarButton}
              aria-label="Adiantar letra"
              onClick={() => changeOffset(offsetMs + OFFSET_STEP_MS)}
            >
              +
            </button>
            {offsetMs !== 0 && (
              <button type="button" className={toolbarButton} onClick={() => changeOffset(0)}>
                zerar
              </button>
            )}
          </span>
        )}
        <span className="ml-auto flex gap-1">
          {!editing && (
            <button type="button" className={toolbarButton} onClick={() => setEditing(true)}>
              {current.lines.length ? 'Editar letra' : 'Colar letra'}
            </button>
          )}
          {current.source !== 'manual' && (
            <button type="button" className={toolbarButton} onClick={refetch}>
              Buscar de novo
            </button>
          )}
        </span>
      </div>

      {editing ? (
        <>
          {current.lines.length === 0 && (
            <p className="text-sm text-amber-300">
              Não achei a letra no LRCLIB. Cole abaixo (de preferência em .lrc, para sincronizar).
            </p>
          )}
          <LyricsEditor
            videoId={videoId}
            initial={current.raw ?? ''}
            onSaved={(saved) => {
              setLoad({ kind: 'ok', lyrics: saved })
              setEditing(false)
            }}
            onCancel={current.lines.length ? () => setEditing(false) : undefined}
          />
        </>
      ) : (
        <ol
          ref={containerRef}
          aria-label="Letra"
          className="flex max-h-80 flex-col gap-2 overflow-y-auto py-24 text-center text-2xl leading-snug"
        >
          {current.lines.map((line, index) => {
            const state = !synced
              ? 'plain'
              : index === active
                ? 'active'
                : index < active
                  ? 'past'
                  : 'next'
            return (
              <li
                key={index}
                aria-current={state === 'active' ? 'true' : undefined}
                onClick={() => seekTo(line.time_ms)}
                className={[
                  'transition-all duration-300',
                  synced ? 'cursor-pointer' : '',
                  state === 'active' && 'scale-105 font-bold text-white',
                  state === 'past' && 'text-neutral-500',
                  state === 'next' && 'text-neutral-300',
                  state === 'plain' && 'text-lg text-neutral-100',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {state === 'active' && line.words?.length ? (
                  <KaraokeLine words={line.words.map((w) => w.text)} activeWord={activeWord} />
                ) : (
                  line.text || '♪'
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
