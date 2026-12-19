import { describe, expect, it } from 'vitest'
import type { JobStatus, TrackStatus } from '../api/types'
import {
  clearLegacyQueue,
  fromEntry,
  isPending,
  moveItem,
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
