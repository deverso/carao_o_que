import type { QueueEntry, QueueResponse, TrackStatus } from '../api/types'
import { vi } from 'vitest'

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>

/** Troca o fetch global por um dublê. Cada chamada deve devolver uma Response nova. */
export function stubFetch(handler: Handler) {
  const mock = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init)),
  )
  vi.stubGlobal('fetch', mock)
  return mock
}

/** Fila do backend em memória, para os testes de tela (GET/POST/DELETE em /api/queue). */
export class FakeQueue {
  version = 0
  items: QueueEntry[] = []
  /** Status devolvido para uma música (troque durante o teste para simular o preparo). */
  track: (videoId: string) => TrackStatus | null = () => null
  /** Resposta do POST /api/queue; devolva uma Response para simular erro. */
  onAdd: (url: string) => Response | null = () => null

  private snapshot(): QueueResponse {
    return {
      version: this.version,
      items: this.items.map((item) => ({ ...item, track: this.track(item.video_id) })),
    }
  }

  /** Responde se a URL for da fila; senão devolve null. */
  handle(url: string, init?: RequestInit): Response | null {
    if (!url.startsWith('/api/queue')) return null
    const method = init?.method ?? 'GET'
    if (url === '/api/queue' && method === 'GET') return json(this.snapshot())
    if (url === '/api/queue' && method === 'POST') {
      const { url: videoUrl } = JSON.parse(String(init?.body)) as { url: string }
      const failure = this.onAdd(videoUrl)
      if (failure) return failure
      const videoId = videoUrl.slice(-11)
      if (!this.items.some((item) => item.video_id === videoId)) {
        this.items.push({ video_id: videoId, url: videoUrl, added_at: 0, track: null })
        this.version += 1
      }
      return json(
        { ...this.items.find((i) => i.video_id === videoId)!, track: this.track(videoId) },
        201,
      )
    }
    const videoId = url.split('/')[3]
    if (method === 'DELETE') {
      this.items = this.items.filter((item) => item.video_id !== videoId)
      this.version += 1
    }
    // move/retry: a fila de teste não muda.
    return json(this.snapshot())
  }
}
