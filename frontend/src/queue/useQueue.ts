import { useCallback, useEffect, useReducer, useRef } from 'react'
import { ApiError, getTrackStatus, processTrack } from '../api/client'
import { isPending, loadQueue, queueReducer, saveQueue, type QueueItem } from './queue'

export const POLL_INTERVAL_MS = 2000

export interface QueueApi {
  items: QueueItem[]
  /** Enfileira e devolve o video_id. */
  add: (url: string) => Promise<string>
  remove: (videoId: string) => void
  move: (videoId: string, delta: -1 | 1) => void
  retry: (videoId: string) => Promise<void>
}

export function useQueue(): QueueApi {
  const [items, dispatch] = useReducer(queueReducer, undefined, () => loadQueue())
  const itemsRef = useRef(items)

  useEffect(() => {
    itemsRef.current = items
    saveQueue(items)
  }, [items])

  const add = useCallback(async (url: string) => {
    // Erros (URL inválida, backend fora) sobem para o formulário mostrar.
    const track = await processTrack(url)
    dispatch({ type: 'add', url, track })
    return track.video_id
  }, [])

  const retry = useCallback(async (videoId: string) => {
    const item = itemsRef.current.find((i) => i.videoId === videoId)
    if (!item) return
    const track = await processTrack(item.url)
    dispatch({ type: 'update', track })
  }, [])

  const remove = useCallback((videoId: string) => dispatch({ type: 'remove', videoId }), [])
  const move = useCallback(
    (videoId: string, delta: -1 | 1) => dispatch({ type: 'move', videoId, delta }),
    [],
  )

  // Consulta o status das músicas em processamento.
  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()

    async function poll() {
      const pending = itemsRef.current.filter(isPending)
      await Promise.all(
        pending.map(async (item) => {
          try {
            const track = await getTrackStatus(item.videoId, controller.signal)
            if (!cancelled) dispatch({ type: 'update', track })
          } catch (error) {
            // 404: o backend reiniciou e perdeu o job em memória; reenvia a URL.
            if (error instanceof ApiError && error.status === 404 && !cancelled) {
              const track = await processTrack(item.url).catch(() => null)
              if (track && !cancelled) dispatch({ type: 'update', track })
            }
          }
        }),
      )
    }

    void poll()
    const timer = setInterval(() => void poll(), POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      controller.abort()
      clearInterval(timer)
    }
  }, [])

  return { items, add, remove, move, retry }
}
