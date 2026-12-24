import { useEffect, useState } from 'react'
import { getBackgrounds } from '../api/client'

/** Enquanto o backend ainda baixa, pergunta de novo nesse intervalo (vídeos novos entram). */
export const BACKGROUNDS_REFRESH_MS = 60_000

/** URLs dos vídeos de fundo já baixados. Vazio = backend sem fundos (fica a capa). */
export function useBackgrounds(): string[] {
  const [urls, setUrls] = useState<string[]>([])

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      getBackgrounds(controller.signal)
        .then((list) => {
          const videos = Array.isArray(list.videos) ? list.videos : []
          const next = videos.map((v) => v.url).filter((u) => typeof u === 'string')
          setUrls((prev) => (prev.join('\n') === next.join('\n') ? prev : next))
          const busy = ['idle', 'listing', 'downloading'].includes(list.status)
          if (busy || next.length < list.total) timer = setTimeout(load, BACKGROUNDS_REFRESH_MS)
        })
        .catch(() => {
          // backend fora ou antigo: sem fundo em vídeo, a capa continua
        })
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [])

  return urls
}
