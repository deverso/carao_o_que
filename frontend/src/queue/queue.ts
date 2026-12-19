import type { TrackStatus } from '../api/types'

export interface QueueItem {
  videoId: string
  url: string
  track: TrackStatus | null
}

export type QueueAction =
  | { type: 'add'; url: string; track: TrackStatus }
  | { type: 'update'; track: TrackStatus }
  | { type: 'remove'; videoId: string }
  | { type: 'move'; videoId: string; delta: -1 | 1 }

export function queueReducer(state: QueueItem[], action: QueueAction): QueueItem[] {
  switch (action.type) {
    case 'add': {
      const { track, url } = action
      if (state.some((item) => item.videoId === track.video_id)) {
        return queueReducer(state, { type: 'update', track })
      }
      return [...state, { videoId: track.video_id, url, track }]
    }
    case 'update':
      return state.map((item) =>
        item.videoId === action.track.video_id ? { ...item, track: action.track } : item,
      )
    case 'remove':
      return state.filter((item) => item.videoId !== action.videoId)
    case 'move': {
      const from = state.findIndex((item) => item.videoId === action.videoId)
      const to = from + action.delta
      if (from < 0 || to < 0 || to >= state.length) return state
      const next = [...state]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved!)
      return next
    }
  }
}

/** Itens que ainda precisam de consulta de status. */
export function isPending(item: QueueItem): boolean {
  const status = item.track?.status
  return status !== 'ready' && status !== 'error'
}

const STORAGE_KEY = 'karaoke.queue.v1'

export function loadQueue(storage: Storage = localStorage): QueueItem[] {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is QueueItem =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as QueueItem).videoId === 'string' &&
        typeof (item as QueueItem).url === 'string',
    )
  } catch {
    return []
  }
}

export function saveQueue(items: QueueItem[], storage: Storage = localStorage): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(items))
}
