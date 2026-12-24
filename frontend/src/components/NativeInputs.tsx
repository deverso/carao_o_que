import { useEffect, useRef } from 'react'
import { formatDb } from '../audio/trims'
import { INPUT_GAIN_LIMIT_DB, type NativeInput } from '../mic/settings'
import type { MicControl } from '../mic/useMic'
import { CLIP_WARN_DB, meterFraction } from '../mic/meter'

/**
 * Mic 1 e Mic 2 de uma interface de 2 canais (esquerdo e direito do mesmo aparelho): cada um
 * liga/desliga, tem volume próprio e um medidor do sinal que chega da interface.
 */
export function NativeInputs({ mic }: { mic: MicControl }) {
  const { settings, update, native } = mic
  const channels = native.status?.input_channels ?? 0
  const bars = useRef<(HTMLDivElement | null)[]>([])

  // Medidores leem o último estado sem re-renderizar a página.
  useEffect(() => {
    if (channels < 2) return
    let frame = 0
    const draw = () => {
      const levels = native.latest()?.input_levels_db ?? []
      bars.current.forEach((bar, i) => {
        if (!bar) return
        const db = levels[i]
        bar.style.width = `${meterFraction(db) * 100}%`
        bar.dataset.hot = db !== undefined && db > CLIP_WARN_DB ? 'true' : 'false'
      })
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [channels, native])

  if (channels < 2) return null

  const set = (index: 0 | 1, patch: Partial<NativeInput>) => {
    const next = [...settings.nativeInputs] as [NativeInput, NativeInput]
    next[index] = { ...next[index], ...patch }
    update({ nativeInputs: next })
  }

  return (
    <div role="group" aria-label="Entradas da interface" className="flex flex-col gap-1">
      {([0, 1] as const).map((i) => {
        const input = settings.nativeInputs[i]
        const label = `Mic ${i + 1}`
        return (
          <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label
              className="flex w-36 items-center gap-2 text-sm text-neutral-300"
              title={`Entrada ${i + 1} da interface (canal ${i === 0 ? 'esquerdo' : 'direito'})`}
            >
              <input
                type="checkbox"
                checked={input.on}
                onChange={(e) => set(i, { on: e.target.checked })}
                className="accent-pink-400"
              />
              {label}
              <span className="text-xs text-neutral-500">(entrada {i + 1})</span>
            </label>
            <div
              className="h-2 w-32 overflow-hidden rounded bg-neutral-800"
              title="Sinal que chega da interface. Se ficar vermelho, baixe o ganho na interface."
            >
              <div
                ref={(el) => {
                  bars.current[i] = el
                }}
                data-testid={`meter-${i + 1}`}
                className="h-full w-0 bg-lime-400 data-[hot=true]:bg-red-500"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-neutral-300">
              <span className="sr-only">Volume do {label}</span>
              <input
                type="range"
                aria-label={`Volume do ${label}`}
                min={-INPUT_GAIN_LIMIT_DB}
                max={INPUT_GAIN_LIMIT_DB}
                step={0.5}
                value={input.gainDb}
                disabled={!input.on}
                onChange={(e) => set(i, { gainDb: Number(e.target.value) })}
                onDoubleClick={() => set(i, { gainDb: 0 })}
                className="w-28 accent-pink-400 disabled:opacity-40"
              />
              <span className="w-14 text-right tabular-nums">{formatDb(input.gainDb)}</span>
            </label>
          </div>
        )
      })}
      <p className="text-xs text-neutral-500">
        Desligue a entrada sem microfone para não somar o chiado dela na voz.
      </p>
    </div>
  )
}
