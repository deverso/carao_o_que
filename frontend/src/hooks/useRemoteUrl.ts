import { useEffect, useState } from 'react'
import { getNetworkInfo } from '../api/client'
import { buildRemoteUrl } from '../lib/remoteUrl'

export type RemoteUrlState =
  | { kind: 'loading' }
  | { kind: 'ok'; url: string }
  | { kind: 'no-ip' }
  | { kind: 'error'; message: string }

/** Endereço da tela do celular (/remote) pelo IP do PC na rede. */
export function useRemoteUrl(): RemoteUrlState {
  const [state, setState] = useState<RemoteUrlState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    getNetworkInfo(controller.signal)
      .then((info) => {
        setState(
          info.lan_ip
            ? { kind: 'ok', url: buildRemoteUrl(info.lan_ip, window.location) }
            : { kind: 'no-ip' },
        )
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
      })
    return () => controller.abort()
  }, [])

  return state
}
