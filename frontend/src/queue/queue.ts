import type { LyricsStatus, QueueEntry, TrackStatus } from '../api/types'

export interface QueueItem {
  videoId: string
  url: string
  track: TrackStatus | null
  /** Quem pediu pelo celular (perfil com nome e foto). */
  participantId?: string
  /** Se a faixa pronta tem letra (ver LyricsStatus). */
  lyricsStatus?: LyricsStatus
}

export function fromEntry(entry: QueueEntry): QueueItem {
  return {
    videoId: entry.video_id,
    url: entry.url,
    track: entry.track,
    participantId: entry.participant_id ?? undefined,
    lyricsStatus: entry.lyrics_status ?? undefined,
  }
}

/** Música sem letra: fica na fila, mas a reprodução pula até alguém escolher uma. */
export function lacksLyrics(item: QueueItem): boolean {
  return item.lyricsStatus === 'missing'
}

/** A próxima música que vai tocar depois de `currentId`, pulando as sem letra. */
export function nextPlayable(
  items: readonly QueueItem[],
  currentId: string | null,
): QueueItem | null {
  const index = items.findIndex((item) => item.videoId === currentId)
  if (index < 0) return null
  return items.slice(index + 1).find((item) => !lacksLyrics(item)) ?? null
}

/** Reordena localmente, para a seta responder na hora enquanto o backend confirma. */
export function moveItem(items: QueueItem[], videoId: string, delta: -1 | 1): QueueItem[] {
  const from = items.findIndex((item) => item.videoId === videoId)
  const to = from + delta
  if (from < 0 || to < 0 || to >= items.length) return items
  const next = [...items]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  return next
}

/** Itens que ainda estão sendo preparados. */
export function isPending(item: QueueItem): boolean {
  const status = item.track?.status
  return status !== 'ready' && status !== 'error'
}

// A fila ficava no localStorage de cada navegador antes de ir para o backend.
const LEGACY_STORAGE_KEY = 'karaoke.queue.v1'

/** URLs da fila antiga deste navegador (para levar ao backend uma vez). */
export function takeLegacyQueue(storage: Storage = localStorage): string[] {
  try {
    const raw = storage.getItem(LEGACY_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((item) => (typeof item === 'object' && item !== null ? (item as QueueItem).url : null))
      .filter((url): url is string => typeof url === 'string' && url.length > 0)
  } catch {
    return []
  }
}

export function clearLegacyQueue(storage: Storage = localStorage): void {
  storage.removeItem(LEGACY_STORAGE_KEY)
}
