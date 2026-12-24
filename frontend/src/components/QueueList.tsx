import type { JobStatus, TrackKind } from '../api/types'
import { isAligningLyrics, lacksLyrics, type QueueItem } from '../queue/queue'
import { LyricsPicker } from './LyricsPicker'

const STATUS_LABEL: Record<JobStatus, string> = {
  queued: 'Na fila',
  downloading: 'Baixando',
  separating: 'Separando a voz',
  ready: 'Pronta',
  error: 'Erro',
}

const STATUS_COLOR: Record<JobStatus, string> = {
  queued: 'bg-neutral-700 text-neutral-200',
  downloading: 'bg-sky-900 text-sky-200',
  separating: 'bg-violet-900 text-violet-200',
  ready: 'bg-emerald-900 text-emerald-200',
  error: 'bg-red-900 text-red-200',
}

interface Props {
  items: QueueItem[]
  selectedId: string | null
  onSelect: (videoId: string) => void
  onRemove: (videoId: string) => void
  onMove: (videoId: string, delta: -1 | 1) => void
  onRetry: (videoId: string) => void
  /** Item com a lista de letras aberta. */
  lyricsOpenId?: string | null
  onToggleLyrics?: (videoId: string) => void
  onLyricsChosen?: (videoId: string) => void
  /** Corrige a detecção de karaokê (refaz o preparo). */
  onSetKind?: (videoId: string, kind: TrackKind) => void
}

function title(item: QueueItem): string {
  return item.track?.metadata?.title ?? item.videoId
}

function subtitle(item: QueueItem): string | null {
  const meta = item.track?.metadata
  return meta?.artist ?? meta?.channel ?? null
}

export function QueueList({
  items,
  selectedId,
  onSelect,
  onRemove,
  onMove,
  onRetry,
  lyricsOpenId = null,
  onToggleLyrics,
  onLyricsChosen,
  onSetKind,
}: Props) {
  if (items.length === 0) {
    return <p className="text-sm text-neutral-500">A fila está vazia. Busque uma música acima.</p>
  }

  return (
    <ol aria-label="Fila de músicas" className="flex flex-col gap-2">
      {items.map((item, index) => {
        const status = item.track?.status ?? 'queued'
        const progress = item.track?.progress
        const selected = item.videoId === selectedId
        const isVideo = item.track?.metadata?.kind === 'video'
        return (
          <li
            key={item.videoId}
            className={`rounded-lg border p-3 ${selected ? 'border-pink-400 bg-neutral-900' : 'border-neutral-800 bg-neutral-900/60'}`}
          >
            <div className="flex items-center gap-3">
              <span className="w-5 text-right text-sm text-neutral-500">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium" title={title(item)}>
                  {title(item)}
                </p>
                <p className="flex items-center gap-2 text-xs text-neutral-400">
                  <span className={`rounded px-1.5 py-0.5 ${STATUS_COLOR[status]}`}>
                    {STATUS_LABEL[status]}
                    {status === 'downloading' && progress != null
                      ? ` ${Math.round(progress * 100)}%`
                      : ''}
                  </span>
                  {lacksLyrics(item) &&
                    (onToggleLyrics ? (
                      <button
                        type="button"
                        aria-expanded={lyricsOpenId === item.videoId}
                        onClick={() => onToggleLyrics(item.videoId)}
                        title="A fila pula esta música até ela ter letra"
                        className="rounded bg-rose-900 px-1.5 py-0.5 text-rose-100 hover:bg-rose-800"
                      >
                        {item.lyricsStatus === 'align_failed'
                          ? 'letra sem tempo — pesquisar'
                          : 'sem letra — pesquisar'}
                      </button>
                    ) : (
                      <span className="rounded bg-rose-900 px-1.5 py-0.5 text-rose-100">
                        {item.lyricsStatus === 'align_failed' ? 'letra sem tempo' : 'sem letra'}
                      </span>
                    ))}
                  {isAligningLyrics(item) && (
                    <span
                      title="A letra colada está sendo alinhada à voz; a fila pula esta música até terminar"
                      className="rounded bg-amber-900 px-1.5 py-0.5 text-amber-100"
                    >
                      alinhando letra…
                    </span>
                  )}
                  {isVideo && (
                    <span className="rounded bg-amber-900 px-1.5 py-0.5 text-amber-200">
                      vídeo de karaokê
                    </span>
                  )}
                  {item.track?.cached && status === 'ready' && <span>do cache</span>}
                  {subtitle(item) && <span className="truncate">{subtitle(item)}</span>}
                </p>
              </div>
              <div className="flex shrink-0 gap-1 text-sm">
                {status === 'ready' && (
                  <button
                    type="button"
                    onClick={() => onSelect(item.videoId)}
                    className="rounded px-2 py-1 text-pink-300 hover:bg-neutral-800"
                  >
                    Ouvir
                  </button>
                )}
                {onSetKind && status === 'ready' && (
                  <button
                    type="button"
                    title={
                      isVideo
                        ? 'Não é karaokê: separar a voz e mostrar a letra'
                        : 'Já é um vídeo de karaokê: tocar o vídeo como está'
                    }
                    onClick={() => onSetKind(item.videoId, isVideo ? 'separate' : 'video')}
                    className="rounded px-2 py-1 text-neutral-400 hover:bg-neutral-800"
                  >
                    {isVideo ? 'Separar voz' : 'É karaokê'}
                  </button>
                )}
                {onToggleLyrics && status !== 'error' && !isVideo && !lacksLyrics(item) && (
                  <button
                    type="button"
                    aria-expanded={lyricsOpenId === item.videoId}
                    onClick={() => onToggleLyrics(item.videoId)}
                    className="rounded px-2 py-1 text-neutral-300 hover:bg-neutral-800"
                  >
                    Trocar letra
                  </button>
                )}
                {status === 'error' && (
                  <button
                    type="button"
                    onClick={() => onRetry(item.videoId)}
                    className="rounded px-2 py-1 text-amber-300 hover:bg-neutral-800"
                  >
                    Tentar de novo
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Subir"
                  disabled={index === 0}
                  onClick={() => onMove(item.videoId, -1)}
                  className="rounded px-2 py-1 hover:bg-neutral-800 disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label="Descer"
                  disabled={index === items.length - 1}
                  onClick={() => onMove(item.videoId, 1)}
                  className="rounded px-2 py-1 hover:bg-neutral-800 disabled:opacity-30"
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label="Remover"
                  onClick={() => onRemove(item.videoId)}
                  className="rounded px-2 py-1 text-neutral-400 hover:bg-neutral-800 hover:text-red-300"
                >
                  ✕
                </button>
              </div>
            </div>
            {lyricsOpenId === item.videoId && (
              <div className="mt-2 pl-8">
                <LyricsPicker
                  videoId={item.videoId}
                  ready={Boolean(item.track?.metadata)}
                  onChosen={() => onLyricsChosen?.(item.videoId)}
                />
              </div>
            )}
            {status === 'error' && item.track?.error && (
              <p className="mt-2 line-clamp-3 text-xs text-red-300">{item.track.error}</p>
            )}
            {(status === 'separating' || status === 'downloading') && item.track?.message && (
              <p className="mt-1 pl-8 text-xs text-neutral-500">{item.track.message}</p>
            )}
          </li>
        )
      })}
    </ol>
  )
}
