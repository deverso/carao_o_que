import type { MicControl } from '../mic/useMic'
import { PRESETS, type PresetId } from '../mic/settings'

function Slider({
  label,
  value,
  max,
  onChange,
}: {
  label: string
  value: number
  max: number
  onChange: (value: number) => void
}) {
  return (
    <label className="flex items-center gap-2 text-sm text-neutral-300">
      <span className="w-24 shrink-0">{label}</span>
      <input
        type="range"
        min={0}
        max={max}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-32 accent-pink-400"
      />
      <span className="w-10 text-right tabular-nums">{Math.round(value * 100)}%</span>
    </label>
  )
}

/** Controles do microfone e dos volumes, na barra do player. */
export function MicControls({ mic }: { mic: MicControl }) {
  const { settings, update, devices, live, waitingGesture, error } = mic
  const status = !settings.enabled
    ? null
    : error
      ? null
      : waitingGesture
        ? 'Clique na página para liberar o som do microfone'
        : live
          ? 'Microfone ao vivo'
          : 'Abrindo o microfone…'

  return (
    <div aria-label="Som" role="group" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          aria-pressed={settings.enabled}
          onClick={() => update({ enabled: !settings.enabled })}
          className={`rounded px-3 py-1 text-sm font-semibold ${
            settings.enabled ? 'bg-pink-500 text-white' : 'bg-neutral-800 text-neutral-200'
          }`}
        >
          {settings.enabled ? 'Microfone ligado' : 'Ligar microfone'}
        </button>
        {devices.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-neutral-300">
            Aparelho
            <select
              value={settings.deviceId}
              onChange={(e) => update({ deviceId: e.target.value })}
              className="max-w-56 rounded bg-neutral-800 px-2 py-1 text-neutral-100"
            >
              <option value="">Padrão do sistema</option>
              {devices
                .filter((d) => d.deviceId && d.deviceId !== 'default')
                .map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Microfone ${i + 1}`}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label className="flex items-center gap-2 text-sm text-neutral-300">
          Efeito
          <select
            value={settings.preset}
            onChange={(e) => update({ preset: e.target.value as PresetId })}
            className="rounded bg-neutral-800 px-2 py-1 text-neutral-100"
          >
            {PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label
          className="flex items-center gap-2 text-sm text-neutral-300"
          title="Equilibra a voz: partes baixas sobem e gritos não estouram"
        >
          <input
            type="checkbox"
            checked={settings.compressor}
            onChange={(e) => update({ compressor: e.target.checked })}
            className="accent-pink-400"
          />
          Volume da voz automático
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Slider
          label="Instrumental"
          value={settings.instrumentalVolume}
          max={1}
          onChange={(v) => update({ instrumentalVolume: v })}
        />
        <Slider
          label="Microfone"
          value={settings.micVolume}
          max={1.5}
          onChange={(v) => update({ micVolume: v })}
        />
      </div>
      {status && <p className="text-xs text-neutral-400">{status}</p>}
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  )
}
