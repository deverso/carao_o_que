import { useEffect, useState } from 'react'
import { getHealth } from '../api/client'
import type { HealthResponse, ToolStatus } from '../api/types'

type State =
  { kind: 'loading' } | { kind: 'ok'; health: HealthResponse } | { kind: 'error'; message: string }

function toolDetail(tool: ToolStatus): string {
  if (tool.available) return [tool.version, tool.detail].filter(Boolean).join(' · ') || 'disponível'
  return tool.detail ?? 'indisponível'
}

function Row({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  return (
    <li className="flex items-start justify-between gap-4 py-1.5">
      <span>{label}</span>
      <span className={`text-right ${ok ? 'text-emerald-400' : 'text-amber-400'}`}>
        {ok ? '✓' : '⚠'} {detail}
      </span>
    </li>
  )
}

export function HealthPanel() {
  const [state, setState] = useState<State>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    getHealth(controller.signal)
      .then((health) => {
        console.info('[karaoke] backend conectado', health)
        setState({ kind: 'ok', health })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        console.error('[karaoke] backend indisponível', error)
        setState({ kind: 'error', message })
      })
    return () => controller.abort()
  }, [])

  if (state.kind === 'loading') {
    return <p className="text-sm text-neutral-400">Conectando ao backend…</p>
  }

  if (state.kind === 'error') {
    return (
      <div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/40 p-4">
        <p className="font-semibold text-red-300">Backend indisponível</p>
        <p className="mt-1 text-sm text-red-200">{state.message}</p>
        <p className="mt-2 text-sm text-neutral-400">
          Suba o backend com <code>uvicorn app.main:app --reload</code> na pasta backend.
        </p>
      </div>
    )
  }

  const { health } = state
  const sep = health.separation
  return (
    <details className="rounded-lg border border-neutral-800 bg-neutral-900 px-4 py-2 text-sm">
      <summary className="cursor-pointer text-neutral-400">
        Backend v{health.version}:{' '}
        <strong className={health.status === 'ok' ? 'text-emerald-400' : 'text-amber-400'}>
          {health.status === 'ok' ? 'tudo pronto' : 'funcionando com pendências'}
        </strong>
      </summary>
      <ul className="mt-2 divide-y divide-neutral-800">
        <Row label="yt-dlp" ok={health.yt_dlp.available} detail={toolDetail(health.yt_dlp)} />
        <Row label="ffmpeg" ok={health.ffmpeg.available} detail={toolDetail(health.ffmpeg)} />
        <Row
          label="Separação vocal"
          ok={sep.demucs_available}
          detail={
            sep.demucs_available
              ? `Demucs em ${sep.gpu_name ?? sep.device ?? '?'}`
              : (sep.detail ?? 'Demucs não instalado')
          }
        />
      </ul>
      {sep.detail && sep.demucs_available && (
        <p className="mt-2 text-xs text-amber-300">{sep.detail}</p>
      )}
    </details>
  )
}
