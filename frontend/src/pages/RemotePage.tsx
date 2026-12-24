import { useEffect, useState } from 'react'
import { searchTracks } from '../api/client'
import type { SearchResult, TrackStatus } from '../api/types'
import { LyricsPicker } from '../components/LyricsPicker'
import { NowPlayingLyrics } from '../components/NowPlayingLyrics'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { formatDuration } from '../lib/format'
import { useParticipant } from '../participant/context'
import { isAligningLyrics, lacksLyrics } from '../queue/queue'
import { useQueue } from '../queue/useQueue'

const MIN_QUERY_LENGTH = 2

interface Props {
  /** Espera após a última tecla antes de buscar. Os testes passam 0. */
  debounceMs?: number
  /** Intervalo de consulta da fila (músicas novas e andamento do preparo). */
  pollMs?: number
}

interface SearchOutcome {
  query: string
  results: SearchResult[]
  error: string | null
}

/** Música que não entrou na fila (o servidor recusou ou estava fora do ar). */
interface FailedAdd {
  result: SearchResult
  message: string
}

function statusLabel(track: TrackStatus | null): string {
  if (!track) return 'Enviando…'
  switch (track.status) {
    case 'queued':
      return 'Na fila de preparo'
    case 'downloading':
      return track.progress === null
        ? 'Baixando o áudio…'
        : `Baixando o áudio… ${Math.round(track.progress * 100)}%`
    case 'separating':
      return 'Separando os vocais… (pode levar alguns minutos)'
    case 'ready':
      return track.metadata?.kind === 'video'
        ? 'Pronta para cantar ✓ (vídeo de karaokê)'
        : 'Pronta para cantar ✓'
    case 'error':
      return track.error ?? 'Algo deu errado ao preparar a música'
  }
}

type Mode = 'choose' | 'lyrics'

const watchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`

export default function RemotePage({ debounceMs = 350, pollMs = 1500 }: Props) {
  // A mesma fila do PC: o que entra aqui aparece lá, e vice-versa.
  const queue = useQueue(pollMs)
  // Quem está usando este celular (fica guardado junto com a música na fila).
  const participant = useParticipant()
  const [text, setText] = useState('')
  const typed = text.trim().replace(/\s+/g, ' ')
  const query = useDebouncedValue(typed, debounceMs)
  // Apagar o texto volta ao aviso na hora, sem esperar o debounce.
  const searchable = query.length >= MIN_QUERY_LENGTH && typed.length >= MIN_QUERY_LENGTH

  const [outcome, setOutcome] = useState<SearchOutcome | null>(null)
  const [retry, setRetry] = useState(0)
  const [sending, setSending] = useState<Set<string>>(() => new Set())
  const [failed, setFailed] = useState<FailedAdd[]>([])
  // Títulos vistos na busca, para mostrar algo enquanto o backend lê os metadados.
  const [titles, setTitles] = useState<Record<string, string>>({})
  // Música com a lista de letras aberta (só quando a pessoa pede para trocar; fecha ao escolher).
  const [lyricsOpenId, setLyricsOpenId] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('choose')

  // Busca enquanto digita. `outcome` só é gravado quando a resposta chega; "buscando" é derivado
  // (consulta atual ainda sem resposta), e uma resposta velha nunca sobrescreve uma mais nova.
  useEffect(() => {
    if (!searchable) return
    const controller = new AbortController()
    searchTracks(query, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return
        // O cache (músicas já preparadas) vem antes do YouTube. Se o YouTube falhar e o cache
        // não tiver nada, conta como falha da busca.
        const results = [...response.cached, ...response.youtube]
        const error = results.length === 0 ? response.youtube_error : null
        setOutcome({ query, results, error })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        setOutcome({ query, results: [], error: message })
      })
    return () => controller.abort()
  }, [query, searchable, retry])

  const answered = searchable && outcome?.query === query
  const loading = searchable && !answered
  const failedSearch = answered ? outcome.error : null
  // Enquanto a nova busca não chega, mantém a lista anterior (como o Spotify).
  const shown = searchable && outcome && !outcome.error ? outcome.results : []

  function submit(result: SearchResult) {
    const id = result.video_id
    setTitles((t) => ({ ...t, [id]: result.title }))
    setFailed((list) => list.filter((f) => f.result.video_id !== id))
    setSending((set) => new Set(set).add(id))
    queue
      .add(watchUrl(id), participant?.id)
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        setFailed((list) => [...list, { result, message }])
      })
      .finally(() =>
        setSending((set) => {
          const next = new Set(set)
          next.delete(id)
          return next
        }),
      )
  }

  const queuedIds = new Set([...queue.items.map((item) => item.videoId), ...sending])

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 p-4 pb-16">
      <nav aria-label="Modo" className="grid grid-cols-2 gap-2 pt-2">
        {(
          [
            ['lyrics', 'Ver letra atual'],
            ['choose', 'Escolher música'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => setMode(value)}
            className={`rounded-full px-3 py-2 text-sm font-semibold ${
              mode === value
                ? 'bg-pink-500 text-white'
                : 'border border-neutral-700 text-neutral-300'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {mode === 'lyrics' ? (
        <NowPlayingLyrics
          isVideo={(id) =>
            queue.items.find((item) => item.videoId === id)?.track?.metadata?.kind === 'video'
          }
          titleFor={(id) =>
            queue.items.find((item) => item.videoId === id)?.track?.metadata?.title ??
            titles[id] ??
            null
          }
        />
      ) : (
        <>
          <header className="space-y-1">
            <h1 className="text-2xl font-bold text-pink-400">Escolha a música</h1>
            <p className="text-sm text-neutral-400">
              Copie o nome da música no SoundCloud e cole aqui. As que já foram preparadas aparecem
              primeiro; o resto vem do YouTube.
            </p>
          </header>

          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault()
              ;(document.activeElement as HTMLElement | null)?.blur() // fecha o teclado do celular
            }}
            className="sticky top-0 z-10 -mx-4 bg-neutral-950/95 px-4 py-2 backdrop-blur"
          >
            <label htmlFor="song-search" className="sr-only">
              Nome da música
            </label>
            <div className="relative">
              <input
                id="song-search"
                type="search"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="Nome da música ou do artista"
                value={text}
                onChange={(event) => setText(event.target.value)}
                className="w-full rounded-full border border-neutral-700 bg-neutral-900 py-3 pr-12 pl-4 text-base placeholder:text-neutral-500 focus:border-pink-400 focus:outline-none"
              />
              {text && (
                <button
                  type="button"
                  aria-label="Limpar busca"
                  onClick={() => setText('')}
                  className="absolute top-1/2 right-2 h-9 w-9 -translate-y-1/2 rounded-full text-neutral-400 hover:text-neutral-100"
                >
                  ✕
                </button>
              )}
            </div>
          </form>

          <section aria-label="Resultados da busca" aria-live="polite" className="space-y-2">
            {!searchable && (
              <p className="text-sm text-neutral-500">
                Digite pelo menos {MIN_QUERY_LENGTH} letras. As músicas parecidas aparecem aqui.
              </p>
            )}

            {loading && <p className="text-sm text-neutral-400">Buscando…</p>}

            {failedSearch && (
              <div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/40 p-3">
                <p className="text-sm text-red-200">Não consegui buscar: {failedSearch}</p>
                <button
                  type="button"
                  onClick={() => setRetry((n) => n + 1)}
                  className="mt-2 rounded-full border border-red-400/60 px-3 py-1 text-sm text-red-100"
                >
                  Tentar de novo
                </button>
              </div>
            )}

            {answered && !failedSearch && shown.length === 0 && (
              <p className="text-sm text-neutral-400">Nenhuma música encontrada para “{query}”.</p>
            )}

            {shown.length > 0 && (
              <ul className={`space-y-2 ${loading ? 'opacity-60' : ''}`}>
                {shown.map((result) => {
                  const done = queuedIds.has(result.video_id)
                  return (
                    <li key={result.video_id}>
                      <button
                        type="button"
                        disabled={done}
                        onClick={() => submit(result)}
                        className="flex w-full items-center gap-3 rounded-lg bg-neutral-900 p-2 text-left active:bg-neutral-800 disabled:opacity-60"
                      >
                        {result.thumbnail_url ? (
                          <img
                            src={result.thumbnail_url}
                            alt=""
                            loading="lazy"
                            className="aspect-video w-24 shrink-0 rounded bg-neutral-800 object-cover"
                          />
                        ) : (
                          <span className="aspect-video w-24 shrink-0 rounded bg-neutral-800" />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 text-sm font-medium">{result.title}</span>
                          <span className="mt-0.5 block truncate text-xs text-neutral-400">
                            {[result.channel, formatDuration(result.duration_s)]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          {result.cached && (
                            <span className="mt-1 inline-block rounded bg-emerald-900 px-1.5 text-xs text-emerald-200">
                              Pronta, sem espera
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 pr-1 text-sm font-semibold text-pink-300">
                          {done ? 'Na fila' : 'Adicionar'}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          {(queue.items.length > 0 || failed.length > 0) && (
            <section aria-label="Fila de músicas" aria-live="polite" className="space-y-2">
              <h2 className="text-lg font-semibold">Fila ({queue.items.length})</h2>
              <ol className="space-y-2">
                {queue.items.map((item, index) => {
                  const track = item.track
                  const progress = track?.status === 'downloading' ? track.progress : null
                  const failedPrep = track?.status === 'error'
                  return (
                    <li
                      key={item.videoId}
                      className="rounded-lg border border-neutral-800 bg-neutral-900 p-3"
                    >
                      <p className="line-clamp-2 text-sm font-medium">
                        <span className="mr-2 text-neutral-500">{index + 1}.</span>
                        {track?.metadata?.title ?? titles[item.videoId] ?? item.videoId}
                      </p>
                      <p
                        className={`mt-1 text-xs ${
                          failedPrep
                            ? 'text-red-300'
                            : track?.status === 'ready'
                              ? 'text-emerald-400'
                              : 'text-neutral-400'
                        }`}
                      >
                        {statusLabel(track)}
                      </p>
                      {lacksLyrics(item) && (
                        <p className="mt-1 text-xs text-rose-300">
                          {item.lyricsStatus === 'align_failed'
                            ? 'A letra não sincronizou com a voz: fica na fila, mas é pulada até alguém pesquisar outra letra.'
                            : 'Sem letra: fica na fila, mas é pulada até alguém pesquisar a letra.'}
                        </p>
                      )}
                      {isAligningLyrics(item) && (
                        <p className="mt-1 text-xs text-amber-300">
                          Sincronizando a letra com a voz: a música entra na vez quando terminar.
                        </p>
                      )}
                      {progress != null && (
                        <div className="mt-2 h-1 overflow-hidden rounded bg-neutral-800">
                          <div
                            className="h-full bg-pink-400"
                            style={{ width: `${Math.round(progress * 100)}%` }}
                          />
                        </div>
                      )}
                      {failedPrep ? (
                        <button
                          type="button"
                          onClick={() => void queue.retry(item.videoId).catch(console.error)}
                          className="mt-2 rounded-full border border-neutral-600 px-3 py-1 text-xs"
                        >
                          Tentar de novo
                        </button>
                      ) : track?.metadata?.kind === 'video' ? null : (
                        <button
                          type="button"
                          aria-expanded={lyricsOpenId === item.videoId}
                          onClick={() =>
                            setLyricsOpenId((open) => (open === item.videoId ? null : item.videoId))
                          }
                          className="mt-2 rounded-full border border-neutral-600 px-3 py-1 text-xs"
                        >
                          {lyricsOpenId === item.videoId
                            ? 'Fechar letras'
                            : lacksLyrics(item)
                              ? 'Pesquisar letra'
                              : 'Trocar letra'}
                        </button>
                      )}
                      {lyricsOpenId === item.videoId && !failedPrep && (
                        <div className="mt-2">
                          <LyricsPicker
                            videoId={item.videoId}
                            ready={Boolean(track?.metadata)}
                            onChosen={() => setLyricsOpenId(null)}
                          />
                        </div>
                      )}
                    </li>
                  )
                })}
                {failed.map(({ result, message }) => (
                  <li
                    key={`falhou-${result.video_id}`}
                    className="rounded-lg border border-red-500/40 bg-red-950/40 p-3"
                  >
                    <p className="line-clamp-2 text-sm font-medium">{result.title}</p>
                    <p className="mt-1 text-xs text-red-300">{message}</p>
                    <button
                      type="button"
                      onClick={() => submit(result)}
                      className="mt-2 rounded-full border border-neutral-600 px-3 py-1 text-xs"
                    >
                      Tentar de novo
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </>
      )}
    </main>
  )
}
