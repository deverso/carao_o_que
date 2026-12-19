import { useEffect, useState } from 'react'
import { getHealth } from './api/client'
import type { HealthResponse, ToolStatus } from './api/types'
import ConnectPhone from './components/ConnectPhone'

type State =
  { kind: 'loading' } | { kind: 'ok'; health: HealthResponse } | { kind: 'error'; message: string }

function Row({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  return (
    <li className="flex items-start justify-between gap-4 py-2">
      <span className="font-medium">{label}</span>
      <span className={`text-right text-sm ${ok ? 'text-emerald-400' : 'text-amber-400'}`}>
        {ok ? '✓' : '⚠'} {detail}
      </span>
    </li>
  )
}

function toolDetail(tool: ToolStatus): string {
  if (tool.available) return [tool.version, tool.detail].filter(Boolean).join(' · ') || 'disponível'
  return tool.detail ?? 'indisponível'
}

export default function App() {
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

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 p-6">
      <h1 className="text-3xl font-bold text-pink-400">Karaokê Local</h1>

      {state.kind === 'loading' && <p className="text-neutral-400">Conectando ao backend…</p>}

      {state.kind === 'error' && (
        <div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/40 p-4">
          <p className="font-semibold text-red-300">Backend indisponível</p>
          <p className="mt-1 text-sm text-red-200">{state.message}</p>
          <p className="mt-2 text-sm text-neutral-400">
            Suba o backend com <code>uvicorn app.main:app --reload</code> na pasta backend.
          </p>
        </div>
      )}

      {state.kind === 'ok' && (
        <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
          <p className="mb-2 text-sm text-neutral-400">
            Backend v{state.health.version}:{' '}
            <strong
              className={state.health.status === 'ok' ? 'text-emerald-400' : 'text-amber-400'}
            >
              {state.health.status === 'ok' ? 'tudo pronto' : 'funcionando com pendências'}
            </strong>
          </p>
          <ul className="divide-y divide-neutral-800">
            <Row
              label="yt-dlp"
              ok={state.health.yt_dlp.available}
              detail={toolDetail(state.health.yt_dlp)}
            />
            <Row
              label="ffmpeg"
              ok={state.health.ffmpeg.available}
              detail={toolDetail(state.health.ffmpeg)}
            />
            <Row
              label="Separação vocal"
              ok={state.health.separation.demucs_available}
              detail={
                state.health.separation.demucs_available
                  ? `Demucs em ${state.health.separation.gpu_name ?? state.health.separation.device ?? '?'}`
                  : (state.health.separation.detail ?? 'Demucs não instalado')
              }
            />
          </ul>
          {state.health.separation.detail && state.health.separation.demucs_available && (
            <p className="mt-2 text-xs text-amber-300">{state.health.separation.detail}</p>
          )}
        </section>
      )}

      <ConnectPhone />
    </main>
  )
}
