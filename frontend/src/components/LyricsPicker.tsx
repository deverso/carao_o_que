import { useEffect, useState, type FormEvent } from 'react'
import { chooseLyrics, getLyricsOptions } from '../api/client'
import type { LyricsOptions } from '../api/types'
import { formatDuration } from '../lib/format'

interface Props {
  videoId: string
  /** Só busca depois que o backend leu os metadados do vídeo (título, duração). */
  ready: boolean
  onChosen: () => void
}

/** Quanto a letra bate com a voz da música, pela nota do alinhador. */
function matchLabel(score: number | null | undefined): string | null {
  if (score == null) return null
  if (score >= -2.5) return 'bate com a voz'
  if (score >= -5) return 'bate em parte'
  return 'não bate com a voz'
}

/** Lista as letras do LRCLIB para a música, com destaque para as que batem com a duração. */
export function LyricsPicker({ videoId, ready, onChosen }: Props) {
  const [data, setData] = useState<LyricsOptions | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [reload, setReload] = useState(0)
  // Pesquisa digitada pela pessoa (null: a que o backend deduz do vídeo).
  const [query, setQuery] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    getLyricsOptions(videoId, controller.signal, query ?? undefined)
      .then((options) => {
        setData(options)
        setError(null)
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err))
      })
    return () => controller.abort()
  }, [videoId, ready, reload, query])

  function search(event: FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!text) return
    setData(null)
    setError(null)
    setQuery(text)
  }

  async function choose(lrclibId: number) {
    setBusyId(lrclibId)
    try {
      await chooseLyrics(videoId, lrclibId)
      onChosen()
      setReload((r) => r + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  if (!ready) return <p className="text-xs text-neutral-400">Lendo dados do vídeo…</p>

  // Pesquisa livre (título e/ou artista): para quando o LRCLIB não achou pelo vídeo.
  const searchForm = (
    <form onSubmit={search} className="flex gap-1">
      <input
        type="search"
        aria-label="Pesquisar letra"
        placeholder="Artista e nome da música"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={200}
        className="min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs"
      />
      <button
        type="submit"
        disabled={!draft.trim()}
        className="shrink-0 rounded bg-neutral-800 px-2 py-1 text-xs text-pink-300 hover:bg-neutral-700 disabled:opacity-40"
      >
        Pesquisar
      </button>
    </form>
  )

  let body
  if (error) body = <p className="text-xs text-red-300">Erro ao buscar letras: {error}</p>
  else if (!data) body = <p className="text-xs text-neutral-400">Buscando letras…</p>
  else if (data.error) body = <p className="text-xs text-red-300">{data.error}</p>
  else if (data.options.length === 0)
    body = (
      <p className="text-xs text-neutral-400">
        Nenhuma letra encontrada para “{data.query}”. Pesquise com outro nome ou artista (ou cole a
        letra no player).
      </p>
    )
  else body = <OptionList data={data} busyId={busyId} onChoose={(id) => void choose(id)} />

  return (
    <div className="flex flex-col gap-2">
      {searchForm}
      {body}
    </div>
  )
}

function OptionList({
  data,
  busyId,
  onChoose,
}: {
  data: LyricsOptions
  busyId: number | null
  onChoose: (lrclibId: number) => void
}) {
  const videoDuration = formatDuration(data.video_duration_s)
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs text-neutral-400">
        Letras encontradas{videoDuration ? ` (vídeo tem ${videoDuration})` : ''}:
      </p>
      <ul aria-label="Letras disponíveis" className="flex flex-col gap-1">
        {data.options.map((option) => {
          const duration = formatDuration(option.duration_s)
          return (
            <li
              key={option.lrclib_id ?? option.track_name}
              className={`flex items-start gap-2 rounded border px-2 py-1.5 text-xs ${
                option.selected
                  ? 'border-pink-400 bg-pink-950/40'
                  : option.best
                    ? 'border-emerald-700 bg-emerald-950/30'
                    : 'border-neutral-800'
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5">
                  {option.best && (
                    <span className="rounded bg-emerald-700 px-1.5 font-semibold text-white">
                      Melhor escolha
                    </span>
                  )}
                  <span className="font-medium text-neutral-100">
                    {[option.artist_name, option.track_name].filter(Boolean).join(' – ')}
                  </span>
                  {option.album_name && (
                    <span className="text-neutral-400">· {option.album_name}</span>
                  )}
                </p>
                <p className="text-neutral-400">
                  {duration || '?'}
                  {option.delta_s != null &&
                    ` (${option.delta_s === 0 ? 'igual' : `±${option.delta_s} s`})`}
                  {' · '}
                  {option.synced ? 'sincronizada' : 'só texto'}
                  {matchLabel(option.match_score) && ` · ${matchLabel(option.match_score)}`}
                </p>
                {option.preview && (
                  <p className="truncate text-neutral-500" title={option.preview}>
                    {option.preview}
                  </p>
                )}
              </div>
              {option.selected ? (
                <span className="shrink-0 py-1 text-pink-300">Em uso</span>
              ) : (
                <button
                  type="button"
                  disabled={busyId !== null || option.lrclib_id === null}
                  onClick={() => option.lrclib_id !== null && onChoose(option.lrclib_id)}
                  className="shrink-0 rounded px-2 py-1 text-pink-300 hover:bg-neutral-800 disabled:opacity-40"
                >
                  {busyId === option.lrclib_id ? 'Trocando…' : 'Usar esta'}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
