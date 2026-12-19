import { useCallback, useEffect, useRef, useState } from 'react'
import {
  addToQueue,
  getQueue,
  moveInQueue,
  removeFromQueue,
  retryInQueue,
  setKindInQueue,
} from '../api/client'
import type { QueueResponse, TrackKind } from '../api/types'
import { clearLegacyQueue, fromEntry, moveItem, takeLegacyQueue, type QueueItem } from './queue'

export const POLL_INTERVAL_MS = 2000

export interface QueueApi {
  items: QueueItem[]
  /** false até a primeira resposta do backend. */
  loaded: boolean
  /** Erro da última consulta (backend fora do ar); null quando está tudo certo. */
  error: string | null
  /** Enfileira e devolve o video_id. */
  add: (url: string, participantId?: string | null) => Promise<string>
  remove: (videoId: string) => void
  move: (videoId: string, delta: -1 | 1) => void
  retry: (videoId: string) => Promise<void>
  /** Corrige a detecção de karaokê e refaz o preparo. */
  setKind: (videoId: string, kind: TrackKind) => void
}

/**
 * Fila compartilhada: mora no backend e é a mesma no PC e nos celulares.
 * Consulta a cada `pollMs` (traz músicas adicionadas em outro aparelho e o andamento do preparo).
 */
export function useQueue(pollMs: number = POLL_INTERVAL_MS): QueueApi {
  const [items, setItems] = useState<QueueItem[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Respostas podem chegar fora de ordem: uma mais antiga nunca sobrescreve uma mais nova.
  const requestSeq = useRef(0)
  const appliedSeq = useRef(0)

  const apply = useCallback((response: QueueResponse, seq: number) => {
    if (seq < appliedSeq.current) return
    appliedSeq.current = seq
    setItems(response.items.map(fromEntry))
    setLoaded(true)
    setError(null)
  }, [])

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++requestSeq.current
      apply(await getQueue(signal), seq)
    },
    [apply],
  )

  const mutate = useCallback(
    (call: () => Promise<QueueResponse>) => {
      const seq = ++requestSeq.current
      call()
        .then((response) => apply(response, seq))
        .catch((err: unknown) => {
          console.error(err)
          void refresh().catch(() => {})
        })
    },
    [apply, refresh],
  )

  const add = useCallback(
    async (url: string, participantId?: string | null) => {
      // Erros (URL inválida, backend fora) sobem para o formulário mostrar.
      const entry = await addToQueue(url, participantId)
      const item = fromEntry(entry)
      setItems((current) =>
        current.some((i) => i.videoId === item.videoId) ? current : [...current, item],
      )
      void refresh().catch(() => {})
      return entry.video_id
    },
    [refresh],
  )

  const remove = useCallback(
    (videoId: string) => {
      setItems((current) => current.filter((item) => item.videoId !== videoId))
      mutate(() => removeFromQueue(videoId))
    },
    [mutate],
  )

  const move = useCallback(
    (videoId: string, delta: -1 | 1) => {
      setItems((current) => moveItem(current, videoId, delta))
      mutate(() => moveInQueue(videoId, delta))
    },
    [mutate],
  )

  const retry = useCallback(
    async (videoId: string) => {
      const seq = ++requestSeq.current
      apply(await retryInQueue(videoId), seq)
    },
    [apply],
  )

  // Leva a fila antiga deste navegador (localStorage) para o backend, uma vez.
  useEffect(() => {
    const legacy = takeLegacyQueue()
    if (legacy.length === 0) return
    clearLegacyQueue()
    void (async () => {
      for (const url of legacy) await addToQueue(url).catch(console.error)
      await refresh().catch(() => {})
    })()
  }, [refresh])

  useEffect(() => {
    const controller = new AbortController()
    const poll = () =>
      refresh(controller.signal).catch((err: unknown) => {
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : String(err))
      })
    void poll()
    const timer = setInterval(() => void poll(), pollMs)
    // Ao voltar para a aba (celular desbloqueado), atualiza na hora.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void poll()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh, pollMs])

  const setKind = useCallback(
    (videoId: string, kind: TrackKind) => mutate(() => setKindInQueue(videoId, kind)),
    [mutate],
  )

  return { items, loaded, error, add, remove, move, retry, setKind }
}
