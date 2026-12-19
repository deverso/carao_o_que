import { useEffect, useState } from 'react'
import { ApiError, getTrackStatus, processTrack, searchTracks } from '../api/client'
import type { SearchResult, TrackStatus } from '../api/types'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { formatDuration } from '../lib/format'

const MIN_QUERY_LENGTH = 2

interface Props {
  /** Espera após a última tecla antes de buscar. Os testes passam 0. */
  debounceMs?: number
  /** Intervalo de consulta do andamento das músicas adicionadas. */
  pollMs?: number
}

interface SearchOutcome {
  query: string
  results: SearchResult[]
  error: string | null
}

interface AddedTrack {
  result: SearchResult
  status: TrackStatus | null
  error: string | null
}

const FINISHED = new Set(['ready', 'error'])

function statusLabel(track: AddedTrack): string {
  if (track.error) return track.error
  const status = track.status
  if (!status) return 'Enviando…'
  switch (status.status) {
    case 'queued':
      return 'Na fila de preparo'
    case 'downloading':
      return status.progress === null
        ? 'Baixando o áudio…'
        : `Baixando o áudio… ${Math.round(status.progress * 100)}%`
    case 'separating':
      return 'Separando os vocais… (pode levar alguns minutos)'
    case 'ready':
      return 'Pronta para cantar ✓'
    case 'error':
      return status.error ?? 'Algo deu errado ao preparar a música'
  }
}

function isFailed(track: AddedTrack): boolean {
  return track.error !== null || track.status?.status === 'error'
}

function isActive(track: AddedTrack): boolean {
  return track.error === null && track.status !== null && !FINISHED.has(track.status.status)
}

export default function RemotePage({ debounceMs = 350, pollMs = 1500 }: Props) {
  const [text, setText] = useState('')
  const typed = text.trim().replace(/\s+/g, ' ')
  const query = useDebouncedValue(typed, debounceMs)
  // Apagar o texto volta ao aviso na hora, sem esperar o debounce.
  const searchable = query.length >= MIN_QUERY_LENGTH && typed.length >= MIN_QUERY_LENGTH

  const [outcome, setOutcome] = useState<SearchOutcome | null>(null)
  const [retry, setRetry] = useState(0)
  const [added, setAdded] = useState<AddedTrack[]>([])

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

  function patchTrack(videoId: string, patch: Partial<AddedTrack>) {
    setAdded((tracks) =>
      tracks.map((track) => (track.result.video_id === videoId ? { ...track, ...patch } : track)),
    )
  }

  function submit(result: SearchResult) {
    setAdded((tracks) => {
      const existing = tracks.find((track) => track.result.video_id === result.video_id)
      if (existing && !isFailed(existing)) return tracks
      const fresh: AddedTrack = { result, status: null, error: null }
      return existing
        ? tracks.map((track) => (track === existing ? fresh : track))
        : [...tracks, fresh]
    })
    processTrack(`https://www.youtube.com/watch?v=${result.video_id}`)
      .then((status) => patchTrack(result.video_id, { status, error: null }))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        patchTrack(result.video_id, { error: message })
      })
  }

  // Acompanha o preparo (download + separação) das músicas adicionadas.
  const activeIds = added
    .filter(isActive)
    .map((track) => track.result.video_id)
    .join(',')
  useEffect(() => {
    if (!activeIds) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>

    const tick = async () => {
      await Promise.all(
        activeIds.split(',').map(async (videoId) => {
          try {
            patchTrack(videoId, { status: await getTrackStatus(videoId, controller.signal) })
          } catch (error) {
            if (controller.signal.aborted) return
            if (error instanceof ApiError && error.status === 404) {
              patchTrack(videoId, { error: 'O servidor perdeu essa música. Adicione de novo.' })
            }
            // Falha de rede passageira: tenta de novo no próximo ciclo.
          }
        }),
      )
      if (!controller.signal.aborted) timer = setTimeout(tick, pollMs)
    }

    timer = setTimeout(tick, pollMs)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [activeIds, pollMs])

  const addedIds = new Set(added.filter((track) => !isFailed(track)).map((t) => t.result.video_id))

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 p-4 pb-16">
      <header className="space-y-1 pt-2">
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
              const done = addedIds.has(result.video_id)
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
                      {done ? 'Adicionada' : 'Adicionar'}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {added.length > 0 && (
        <section aria-label="Músicas adicionadas" aria-live="polite" className="space-y-2">
          <h2 className="text-lg font-semibold">Suas músicas</h2>
          <ul className="space-y-2">
            {added.map((track) => {
              const progress = track.status?.status === 'downloading' ? track.status.progress : null
              return (
                <li
                  key={track.result.video_id}
                  className="rounded-lg border border-neutral-800 bg-neutral-900 p-3"
                >
                  <p className="line-clamp-2 text-sm font-medium">{track.result.title}</p>
                  <p
                    className={`mt-1 text-xs ${
                      isFailed(track)
                        ? 'text-red-300'
                        : track.status?.status === 'ready'
                          ? 'text-emerald-400'
                          : 'text-neutral-400'
                    }`}
                  >
                    {statusLabel(track)}
                  </p>
                  {progress !== null && (
                    <div className="mt-2 h-1 overflow-hidden rounded bg-neutral-800">
                      <div
                        className="h-full bg-pink-400"
                        style={{ width: `${Math.round(progress * 100)}%` }}
                      />
                    </div>
                  )}
                  {isFailed(track) && (
                    <button
                      type="button"
                      onClick={() => submit(track.result)}
                      className="mt-2 rounded-full border border-neutral-600 px-3 py-1 text-xs"
                    >
                      Tentar de novo
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </main>
  )
}
