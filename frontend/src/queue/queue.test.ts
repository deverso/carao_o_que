import { describe, expect, it } from 'vitest'
import type { JobStatus, TrackStatus } from '../api/types'
import {
  clearLegacyQueue,
  fromEntry,
  isPending,
  lacksLyrics,
  moveItem,
  nextPlayable,
  takeLegacyQueue,
  type QueueItem,
} from './queue'

function track(id: string, status: JobStatus = 'queued'): TrackStatus {
  return {
    video_id: id,
    status,
    progress: null,
    message: null,
    error: null,
    cached: false,
    metadata: null,
    audio_url: null,
    cover_url: null,
  }
}

const item = (id: string, status: JobStatus = 'queued'): QueueItem => ({
  videoId: id,
  url: `u-${id}`,
  track: track(id, status),
})
const ids = (items: QueueItem[]) => items.map((i) => i.videoId)

describe('fila', () => {
  it('converte o item do backend', () => {
    expect(fromEntry({ video_id: 'a', url: 'u', added_at: 1, track: null })).toEqual({
      videoId: 'a',
      url: 'u',
      track: null,
    })
  })

  it('lê se a música tem letra', () => {
    const entry = { video_id: 'a', url: 'u', added_at: 1, track: null }
    expect(fromEntry({ ...entry, lyrics_status: 'missing' }).lyricsStatus).toBe('missing')
    expect(lacksLyrics(fromEntry({ ...entry, lyrics_status: 'missing' }))).toBe(true)
    expect(lacksLyrics(fromEntry({ ...entry, lyrics_status: 'pending' }))).toBe(false)
    expect(lacksLyrics(fromEntry({ ...entry, lyrics_status: null }))).toBe(false)
  })

  it('a próxima que vai tocar pula as sem letra', () => {
    const s: QueueItem[] = [
      item('a'),
      { ...item('b'), lyricsStatus: 'missing' },
      { ...item('c'), lyricsStatus: 'missing' },
      { ...item('d'), lyricsStatus: 'not_needed' },
      item('e'),
    ]
    expect(nextPlayable(s, 'a')?.videoId).toBe('d')
    expect(nextPlayable(s, 'd')?.videoId).toBe('e')
    expect(nextPlayable(s, 'e')).toBeNull()
    expect(nextPlayable(s.slice(0, 3), 'a')).toBeNull() // só sobraram sem letra
    expect(nextPlayable(s, 'x')).toBeNull()
    // A letra apareceu: volta a tocar na posição em que estava.
    const found = s.map((i) => (i.videoId === 'b' ? { ...i, lyricsStatus: 'found' as const } : i))
    expect(nextPlayable(found, 'a')?.videoId).toBe('b')
  })

  it('reordena e ignora as pontas', () => {
    const s = ['a', 'b', 'c'].map((id) => item(id))
    expect(ids(moveItem(s, 'c', -1))).toEqual(['a', 'c', 'b'])
    expect(moveItem(s, 'a', -1)).toBe(s)
    expect(moveItem(s, 'c', 1)).toBe(s)
    expect(moveItem(s, 'zzz', 1)).toBe(s)
  })

  it('isPending só é falso para ready e error', () => {
    expect(isPending(item('x', 'queued'))).toBe(true)
    expect(isPending(item('x', 'downloading'))).toBe(true)
    expect(isPending(item('x', 'separating'))).toBe(true)
    expect(isPending(item('x', 'ready'))).toBe(false)
    expect(isPending(item('x', 'error'))).toBe(false)
  })

  it('lê as URLs da fila antiga do localStorage, ignorando lixo', () => {
    localStorage.setItem(
      'karaoke.queue.v1',
      JSON.stringify([item('a'), { videoId: 'b' }, null, item('c')]),
    )
    expect(takeLegacyQueue(localStorage)).toEqual(['u-a', 'u-c'])
    clearLegacyQueue(localStorage)
    expect(takeLegacyQueue(localStorage)).toEqual([])
    localStorage.setItem('karaoke.queue.v1', '{quebrado')
    expect(takeLegacyQueue(localStorage)).toEqual([])
  })
})
