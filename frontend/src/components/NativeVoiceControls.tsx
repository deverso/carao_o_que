import { NATIVE_BLOCKS } from '../mic/settings'
import type { MicControl } from '../mic/useMic'
import { NativeInputs } from './NativeInputs'

/** Escolha de aparelhos e modo do retorno de voz nativo (aparece com o modo ligado). */
export function NativeVoiceControls({ mic }: { mic: MicControl }) {
  const { settings, update, native } = mic
  const { devices, status } = native
  if (!devices) return <p className="text-xs text-neutral-500">Procurando aparelhos de som…</p>
  if (!devices.available) {
    return (
      <p role="alert" className="text-xs text-amber-300">
        Modo nativo indisponível: {devices.reason ?? 'erro desconhecido'}
      </p>
    )
  }
  const inputs = devices.devices.filter((d) => d.inputs > 0)
  const outputs = devices.devices.filter((d) => d.outputs > 0)
  const select = (
    label: string,
    value: string,
    list: typeof inputs,
    onChange: (name: string) => void,
  ) => (
    <label className="flex items-center gap-2 text-sm text-neutral-300">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="max-w-56 rounded bg-neutral-800 px-2 py-1 text-neutral-100"
      >
        <option value="">Padrão do Windows</option>
        {list.map((d) => (
          <option key={d.name} value={d.name}>
            {d.name} ({Math.round(d.sample_rate / 100) / 10} kHz)
          </option>
        ))}
      </select>
    </label>
  )
  const latency = status?.latency

  return (
    <div className="flex flex-col gap-2 rounded bg-neutral-900 p-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {select('Mic', settings.nativeInput, inputs, (name) => update({ nativeInput: name }))}
        {select('Fone', settings.nativeOutput, outputs, (name) => update({ nativeOutput: name }))}
        <button
          type="button"
          onClick={native.refreshDevices}
          className="rounded px-2 py-0.5 text-xs text-pink-300 hover:bg-neutral-800"
        >
          Atualizar lista
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label
          className="flex items-center gap-2 text-sm text-neutral-300"
          title="Menor atraso. Enquanto estiver ligado, outros programas não conseguem usar este mic."
        >
          <input
            type="checkbox"
            checked={settings.nativeExclusiveInput}
            onChange={(e) => update({ nativeExclusiveInput: e.target.checked })}
            className="accent-pink-400"
          />
          Mic exclusivo
        </label>
        <label
          className="flex items-center gap-2 text-sm text-neutral-300"
          title="Só marque se a música sair por outro aparelho: no modo exclusivo o fone toca apenas a voz."
        >
          <input
            type="checkbox"
            checked={settings.nativeExclusiveOutput}
            onChange={(e) => update({ nativeExclusiveOutput: e.target.checked })}
            className="accent-pink-400"
          />
          Fone exclusivo
        </label>
        <label className="flex items-center gap-2 text-sm text-neutral-300">
          Bloco
          <select
            value={settings.nativeBlock}
            onChange={(e) => update({ nativeBlock: Number(e.target.value) })}
            className="rounded bg-neutral-800 px-2 py-1 text-neutral-100"
          >
            {NATIVE_BLOCKS.map((b) => (
              <option key={b} value={b}>
                {b} amostras
              </option>
            ))}
          </select>
        </label>
      </div>
      {settings.enabled && status?.state === 'starting' && (
        <p className="text-xs text-neutral-400">Abrindo o áudio nativo…</p>
      )}
      {settings.enabled && status?.state === 'running' && (
        <p className="text-xs text-lime-300">
          Voz nativa ao vivo ({status.mode}
          {status.exclusive_input ? ', mic exclusivo' : ', mic compartilhado'}
          {status.exclusive_output ? ', fone exclusivo' : ''})
          {latency ? ` · atraso estimado ${latency.total_ms.toFixed(1).replace('.', ',')} ms` : ''}
        </p>
      )}
      {settings.enabled && status?.state === 'running' && <NativeInputs mic={mic} />}
      {settings.enabled && status?.state === 'error' && (
        <p role="alert" className="text-xs text-red-300">
          {status.error ?? 'O áudio nativo parou.'}
        </p>
      )}
      {settings.enabled && settings.nativeExclusiveOutput && (
        <p className="text-xs text-amber-300">
          Com o fone exclusivo, a música do navegador precisa sair por outro aparelho.
        </p>
      )}
    </div>
  )
}
