import { describe, expect, it } from 'vitest'
import type { JobStatus, TrackStatus } from '../api/types'
import { isPending, loadQueue, queueReducer, saveQueue, type QueueItem } from './queue'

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

const ids = (items: QueueItem[]) => items.map((i) => i.videoId)

describe('queueReducer', () => {
  it('adiciona no fim e não duplica o mesmo vídeo', () => {
    let s = queueReducer([], { type: 'add', url: 'u1', track: track('aaa') })
    s = queueReducer(s, { type: 'add', url: 'u2', track: track('bbb') })
    s = queueReducer(s, { type: 'add', url: 'u1-de-novo', track: track('aaa', 'ready') })
    expect(ids(s)).toEqual(['aaa', 'bbb'])
    expect(s[0]!.track?.status).toBe('ready')
    expect(s[0]!.url).toBe('u1')
  })

  it('atualiza status, remove e reordena', () => {
    let s = ['a', 'b', 'c'].reduce<QueueItem[]>(
      (acc, id) => queueReducer(acc, { type: 'add', url: id, track: track(id) }),
      [],
    )
    s = queueReducer(s, { type: 'update', track: track('b', 'separating') })
    expect(s[1]!.track?.status).toBe('separating')

    s = queueReducer(s, { type: 'move', videoId: 'c', delta: -1 })
    expect(ids(s)).toEqual(['a', 'c', 'b'])
    expect(queueReducer(s, { type: 'move', videoId: 'a', delta: -1 })).toBe(s)
    expect(queueReducer(s, { type: 'move', videoId: 'b', delta: 1 })).toBe(s)

    s = queueReducer(s, { type: 'remove', videoId: 'c' })
    expect(ids(s)).toEqual(['a', 'b'])
  })

  it('isPending só é falso para ready e error', () => {
    const item = (status: JobStatus): QueueItem => ({
      videoId: 'x',
      url: 'x',
      track: track('x', status),
    })
    expect(isPending(item('queued'))).toBe(true)
    expect(isPending(item('downloading'))).toBe(true)
    expect(isPending(item('separating'))).toBe(true)
    expect(isPending(item('ready'))).toBe(false)
    expect(isPending(item('error'))).toBe(false)
  })

  it('persiste e restaura do storage, ignorando lixo', () => {
    const items: QueueItem[] = [{ videoId: 'a', url: 'u', track: track('a', 'ready') }]
    saveQueue(items, localStorage)
    expect(loadQueue(localStorage)).toEqual(items)
    localStorage.setItem('karaoke.queue.v1', '{quebrado')
    expect(loadQueue(localStorage)).toEqual([])
  })
})
