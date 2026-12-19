import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { searchTracks } from '../api/client'
import type { SearchResponse, SearchResult } from '../api/types'
import { formatDuration } from '../lib/format'
import { looksLikeUrl } from '../search/search'

export const SEARCH_DEBOUNCE_MS = 350

const watchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`

export function AddTrackForm({ onAdd }: { onAdd: (url: string) => Promise<void> }) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<SearchResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(-1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listId = useId()

  const query = text.trim()
  const isUrl = looksLikeUrl(query)
  // Resultados só valem para a busca que os gerou (evita mostrar a lista antiga).
  const current = results && results.query === query ? results : null
  const options: SearchResult[] = current ? [...current.cached, ...current.youtube] : []
  const showList = open && !isUrl && query.length !== 1 && (loading || current !== null)

  // Busca com debounce. Busca vazia (campo focado) lista as músicas já processadas.
  useEffect(() => {
    if (!open || isUrl || query.length === 1) return
    const controller = new AbortController()
    const timer = setTimeout(
      async () => {
        setLoading(true)
        try {
          const response = await searchTracks(query, controller.signal)
          setResults(response)
          setActive(-1)
        } catch (err) {
          if (controller.signal.aborted) return
          setResults({
            query,
            cached: [],
            youtube: [],
            youtube_error: err instanceof Error ? err.message : String(err),
          })
        } finally {
          if (!controller.signal.aborted) setLoading(false)
        }
      },
      query ? SEARCH_DEBOUNCE_MS : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, isUrl, query])

  async function add(url: string) {
    setBusy(true)
    setError(null)
    try {
      await onAdd(url)
      setText('')
      setResults(null)
      setOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !query) return
    const chosen = active >= 0 ? options[active] : undefined
    if (chosen) void add(watchUrl(chosen.video_id))
    else if (isUrl) void add(query)
    else setOpen(true)
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      setOpen(false)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (!showList) {
      setOpen(true)
      return
    }
    if (options.length === 0) return
    // Percorre -1 (nenhum) .. n-1, dando a volta nas pontas.
    const delta = event.key === 'ArrowDown' ? 1 : -1
    const slots = options.length + 1
    setActive((i) => ((i + 1 + delta + slots) % slots) - 1)
  }

  function renderOption(result: SearchResult, index: number) {
    const duration = formatDuration(result.duration_s)
    const selected = index === active
    return (
      <li
        key={`${result.cached ? 'c' : 'y'}-${result.video_id}`}
        id={`${listId}-${index}`}
        role="option"
        aria-selected={selected}
        // mousedown em vez de click: evita que o blur do campo feche a lista antes.
        onMouseDown={(e) => {
          e.preventDefault()
          void add(watchUrl(result.video_id))
        }}
        onMouseEnter={() => setActive(index)}
        className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${selected ? 'bg-neutral-800' : ''}`}
      >
        {result.thumbnail_url ? (
          <img
            src={result.thumbnail_url}
            alt=""
            loading="lazy"
            className="aspect-video w-20 shrink-0 rounded object-cover"
          />
        ) : (
          <div className="aspect-video w-20 shrink-0 rounded bg-neutral-800" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={result.title}>
            {result.title}
          </p>
          <p className="flex items-center gap-2 truncate text-xs text-neutral-400">
            {result.channel && <span className="truncate">{result.channel}</span>}
            {duration && <span className="shrink-0">{duration}</span>}
            {result.cached && (
              <span className="shrink-0 rounded bg-emerald-900 px-1.5 text-emerald-200">
                Em cache
              </span>
            )}
          </p>
        </div>
      </li>
    )
  }

  const heading = (label: string) => (
    <li
      role="presentation"
      className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-neutral-500 uppercase"
    >
      {label}
    </li>
  )

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label htmlFor="track-url" className="text-sm text-neutral-400">
        Buscar música ou colar URL do YouTube
      </label>
      <div className="relative flex gap-2">
        <input
          id="track-url"
          type="search"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          value={text}
          disabled={busy}
          onChange={(e) => {
            setText(e.target.value)
            setActive(-1)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          placeholder="Nome da música ou https://www.youtube.com/watch?v=…"
          className="min-w-0 flex-1 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 outline-none focus:border-pink-400"
        />
        <button
          type="submit"
          disabled={busy || !query}
          className="rounded-md bg-pink-500 px-4 py-2 font-semibold text-white hover:bg-pink-400 disabled:opacity-50"
        >
          {busy ? 'Adicionando…' : isUrl ? 'Adicionar' : 'Buscar'}
        </button>
        {showList && (
          <ul
            id={listId}
            role="listbox"
            aria-label="Resultados da busca"
            aria-busy={loading}
            className="absolute top-full right-0 left-0 z-20 mt-1 max-h-96 overflow-y-auto rounded-md border border-neutral-700 bg-neutral-900 py-1 shadow-xl"
          >
            {current && current.cached.length > 0 && heading('Já processadas')}
            {current?.cached.map((r, i) => renderOption(r, i))}
            {current && current.youtube.length > 0 && heading('YouTube')}
            {current?.youtube.map((r, i) => renderOption(r, current.cached.length + i))}
            {loading && (
              <li role="presentation" className="px-3 py-2 text-sm text-neutral-400">
                Buscando…
              </li>
            )}
            {current?.youtube_error && (
              <li role="presentation" className="px-3 py-2 text-sm text-red-300">
                {current.youtube_error}
              </li>
            )}
            {current && !loading && options.length === 0 && !current.youtube_error && (
              <li role="presentation" className="px-3 py-2 text-sm text-neutral-500">
                {query ? 'Nada encontrado.' : 'Nenhuma música processada ainda. Digite um nome.'}
              </li>
            )}
          </ul>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </form>
  )
}
