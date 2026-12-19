import { formatDb, TRIM_LIMIT_DB } from '../audio/trims'
import type { Levels } from '../audio/useLevels'
import type { MicControl } from '../mic/useMic'
import { LatencyMeters } from './LatencyMeters'
import { NativeVoiceControls } from './NativeVoiceControls'
import { PRESETS, TUNE_STRENGTH_MAX, TUNE_STRENGTH_MIN, type PresetId } from '../mic/settings'

/** Ajuste fino em dB sobre o automático; duplo clique volta para 0. */
function TrimSlider({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (value: number) => void
}) {
  return (
    <div className="flex items-center gap-2">
      <label
        className="flex items-center gap-2 text-sm text-neutral-300"
        title="Ajuste só desta música. Duplo clique volta para 0."
      >
        <span className="w-24 shrink-0">{label}</span>
        <input
          type="range"
          min={-TRIM_LIMIT_DB}
          max={TRIM_LIMIT_DB}
          step={0.5}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={() => onChange(0)}
          className="w-32 accent-pink-400"
        />
        <span className="w-14 text-right tabular-nums">{formatDb(value)}</span>
      </label>
      {/* Espaço reservado: o botão aparece sem empurrar os outros controles. */}
      <span className="w-16">
        {value !== 0 && (
          <button
            type="button"
            onClick={() => onChange(0)}
            aria-label={`Voltar ${label} ao padrão`}
            title="Voltar ao volume automático (0 dB)"
            className="rounded px-2 py-0.5 text-xs text-pink-300 hover:bg-neutral-800"
          >
            Padrão
          </button>
        )}
      </span>
    </div>
  )
}

function levelNote(levels: Levels, autoLevel: boolean): string {
  if (!autoLevel) return 'Volume automático desligado: valem só os ajustes.'
  const l = levels.loudness
  if (!l) return 'Medindo o volume da música…'
  const voice =
    l.ratio_source === 'original'
      ? 'voz na proporção da gravação original'
      : l.ratio_source === 'average'
        ? 'voz na proporção média das outras músicas'
        : 'voz na proporção padrão'
  const what = l.source === 'video' ? 'Vídeo' : 'Música'
  return `${what} nivelada (${formatDb(l.gain_db)}), ${voice}. Os sliders ajustam só esta música.`
}

/** Controles do microfone e dos volumes, na barra do player. */
export function MicControls({ mic, levels }: { mic: MicControl; levels: Levels }) {
  const { settings, update, devices, live, waitingGesture, error } = mic
  const { trims, setTrims } = levels
  const status = !settings.enabled
    ? null
    : settings.native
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
        {!settings.native && devices.length > 0 && (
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
        <label
          className="flex items-center gap-2 text-sm text-neutral-300"
          title="Puxa a voz de leve para a nota da música, sem som de robô"
        >
          <input
            type="checkbox"
            checked={settings.tune}
            onChange={(e) => update({ tune: e.target.checked })}
            className="accent-pink-400"
          />
          Afinação suave
        </label>
        {settings.tune && (
          <label className="flex items-center gap-2 text-sm text-neutral-300">
            Intensidade
            <input
              type="range"
              min={TUNE_STRENGTH_MIN * 100}
              max={TUNE_STRENGTH_MAX * 100}
              step={5}
              value={Math.round(settings.tuneStrength * 100)}
              onChange={(e) => update({ tuneStrength: Number(e.target.value) / 100 })}
              className="w-24 accent-pink-400"
            />
            <span className="w-10 text-right tabular-nums">
              {Math.round(settings.tuneStrength * 100)}%
            </span>
          </label>
        )}
      </div>
      <label
        className="flex items-center gap-2 text-sm text-neutral-300"
        title="O backend capta o mic e toca a voz no fone direto, sem passar pelo navegador (menos atraso)"
      >
        <input
          type="checkbox"
          checked={settings.native}
          onChange={(e) => update({ native: e.target.checked })}
          className="accent-pink-400"
        />
        Modo nativo (baixa latência)
      </label>
      {settings.native && <NativeVoiceControls mic={mic} />}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <label
          className="flex items-center gap-2 text-sm text-neutral-300"
          title="Deixa todas as músicas no mesmo volume e a voz na proporção da gravação"
        >
          <input
            type="checkbox"
            checked={settings.autoLevel}
            onChange={(e) => update({ autoLevel: e.target.checked })}
            className="accent-pink-400"
          />
          Volume automático
        </label>
        <TrimSlider
          label="Instrumental"
          value={trims.instrumentalDb}
          onChange={(v) => setTrims({ instrumentalDb: v })}
        />
        <TrimSlider
          label="Microfone"
          value={trims.micDb}
          onChange={(v) => setTrims({ micDb: v })}
        />
      </div>
      <p className="text-xs text-neutral-500">{levelNote(levels, settings.autoLevel)}</p>
      {status && <p className="text-xs text-neutral-400">{status}</p>}
      {settings.enabled && !settings.native && settings.tune && mic.tuneFailed && (
        <p className="text-xs text-amber-300">
          A afinação suave não funciona neste navegador (precisa de AudioWorklet e de abrir pelo
          localhost).
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
      <details className="text-sm text-neutral-300">
        <summary className="cursor-pointer text-xs text-neutral-400">
          Medidores de atraso da voz
        </summary>
        <div className="mt-2">
          <LatencyMeters mic={mic} />
        </div>
      </details>
    </div>
  )
}
