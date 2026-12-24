import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getVoiceStatus,
  listVoiceDevices,
  startVoice,
  stopVoice,
  updateVoiceParams,
} from '../api/client'
import type { VoiceDevices, VoiceParams, VoiceStatus } from '../api/types'
import type { MicSettings } from './settings'

/** De quanto em quanto tempo lê a nota cantada e o estado do áudio nativo. */
export const NATIVE_POLL_MS = 50
/** Se o backend desligou a voz sozinho, religa no máximo uma vez nesse intervalo. */
export const NATIVE_RESTART_MS = 3000

export interface NativeVoice {
  /** Aparelhos que o backend consegue abrir (null enquanto carrega). */
  devices: VoiceDevices | null
  /** Estado de ligado/erro/aparelhos (muda pouco; a nota fica em `latest`). */
  status: VoiceStatus | null
  /** Último estado lido do backend, com nota e latência (sem re-renderizar a página). */
  latest: () => VoiceStatus | null
  refreshDevices: () => void
}

function paramsFrom(settings: MicSettings, autoTarget: number | null, trimDb: number): VoiceParams {
  return {
    preset: settings.preset,
    compressor: settings.compressor,
    auto_target_db: autoTarget,
    trim_db: trimDb,
    tune: settings.tune,
    tune_strength: settings.tuneStrength,
    inputs: settings.nativeInputs.map((i) => ({ on: i.on, gain_db: i.gainDb })),
  }
}

const sameShape = (a: VoiceStatus | null, b: VoiceStatus | null) =>
  a?.state === b?.state &&
  a?.error === b?.error &&
  a?.mode === b?.mode &&
  a?.input === b?.input &&
  a?.output === b?.output &&
  a?.exclusive_input === b?.exclusive_input &&
  a?.exclusive_output === b?.exclusive_output &&
  a?.input_channels === b?.input_channels

/**
 * Retorno de voz nativo: o backend abre o mic e o fone direto (sem o navegador no caminho) e
 * aplica os mesmos efeitos. Aqui só liga/desliga, manda os ajustes e lê a nota para pontuar.
 */
export function useNativeVoice(
  settings: MicSettings,
  { autoTarget, trimDb }: { autoTarget: number | null; trimDb: number },
): NativeVoice {
  const wanted = settings.native
  const active = settings.enabled && settings.native
  const [devices, setDevices] = useState<VoiceDevices | null>(null)
  const [status, setStatus] = useState<VoiceStatus | null>(null)
  const latestRef = useRef<VoiceStatus | null>(null)
  const params = paramsFrom(settings, autoTarget, trimDb)
  const paramsRef = useRef(params)
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    paramsRef.current = JSON.parse(paramsKey) as VoiceParams
  }, [paramsKey])

  const refreshDevices = useCallback(() => {
    void listVoiceDevices()
      .then(setDevices)
      .catch(() =>
        setDevices({
          available: false,
          reason: 'O backend não respondeu.',
          hostapi: null,
          devices: [],
        }),
      )
  }, [])

  useEffect(() => {
    if (wanted) refreshDevices()
  }, [wanted, refreshDevices])

  const publish = useCallback((next: VoiceStatus | null) => {
    latestRef.current = next
    setStatus((current) => (sameShape(current, next) ? current : next))
  }, [])

  // Liga com os aparelhos escolhidos; trocar aparelho, modo ou bloco religa.
  const { nativeInput, nativeOutput, nativeExclusiveInput, nativeExclusiveOutput, nativeBlock } =
    settings
  useEffect(() => {
    if (!active) return
    let cancelled = false
    let starting = false
    let startedAt = 0
    const start = () => {
      starting = true
      startedAt = Date.now()
      publish({ ...(latestRef.current ?? ({} as VoiceStatus)), state: 'starting', error: null })
      startVoice({
        input_device: nativeInput || null,
        output_device: nativeOutput || null,
        exclusive_input: nativeExclusiveInput,
        exclusive_output: nativeExclusiveOutput,
        block_size: nativeBlock,
        params: paramsRef.current,
      })
        .then((s) => {
          if (!cancelled) publish(s)
        })
        .catch((err: unknown) => {
          if (!cancelled)
            publish({
              state: 'error',
              error: err instanceof Error ? err.message : 'Não foi possível ligar o áudio nativo.',
            } as VoiceStatus)
        })
        .finally(() => {
          starting = false
        })
    }
    start()
    const timer = setInterval(() => {
      void getVoiceStatus()
        .then((s) => {
          if (cancelled) return
          if (s.state !== 'off') {
            publish(s)
            return
          }
          // O backend desligou a voz (página parada por muito tempo, backend reiniciado):
          // com o microfone ainda ligado aqui, religa em vez de mostrar "ao vivo" sem som.
          if (!starting && Date.now() - startedAt > NATIVE_RESTART_MS) start()
        })
        .catch(() => {})
    }, NATIVE_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
      publish(null)
      void stopVoice().catch(() => {})
    }
  }, [
    active,
    nativeInput,
    nativeOutput,
    nativeExclusiveInput,
    nativeExclusiveOutput,
    nativeBlock,
    publish,
  ])

  // Efeitos mudam sem religar o áudio.
  const running = status?.state === 'running'
  useEffect(() => {
    if (running) void updateVoiceParams(paramsRef.current).catch(() => {})
  }, [running, paramsKey])

  const latest = useCallback(() => latestRef.current, [])
  return { devices, status, latest, refreshDevices }
}
