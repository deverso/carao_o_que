import { useCallback, useEffect, useRef, useState } from 'react'
import { listMics, MicEngine, type LatencyReport } from './engine'
import { loadSettings, saveSettings, type MicSettings } from './settings'
import { useNativeVoice, type NativeVoice } from './useNativeVoice'

export interface MicControl {
  settings: MicSettings
  update: (patch: Partial<MicSettings>) => void
  devices: MediaDeviceInfo[]
  /** Microfone aberto e tocando nas caixas. */
  live: boolean
  /** Ligado, mas esperando um clique na página para o navegador liberar o som. */
  waitingGesture: boolean
  error: string | null
  /** Nota cantada agora (MIDI) para a pontuação; null sem microfone ou em silêncio. */
  readNote: () => number | null
  /** Atrasos conhecidos (navegador, aparelho e etapas do app); null sem microfone. */
  latency: () => LatencyReport | null
  /** Teste de ida e volta com o fone encostado no microfone (ms), null se não ouviu. */
  measureRoundTrip: () => Promise<number | null>
  /** Nota da melodia original agora (MIDI), para onde a afinação suave puxa. */
  setTuneReference: (midi: number | null) => void
  /** A afinação suave não pôde ser carregada neste navegador. */
  tuneFailed: boolean
  /** Retorno de voz nativo (quando `settings.native`): aparelhos, estado e latência. */
  native: NativeVoice
}

const GESTURES = ['pointerdown', 'keydown'] as const

function describe(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError')
    return 'O navegador não deixou usar o microfone. Libere o acesso no cadeado da barra de endereço.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return 'Microfone não encontrado. Confira se ele está conectado.'
  if (name === 'NotReadableError') return 'O microfone está ocupado por outro programa.'
  return 'Não foi possível abrir o microfone.'
}

export interface MicLevel {
  /** Alvo de loudness da voz desta música; null = sem nível automático. */
  targetDb: number | null
  /** Ajuste fino desta música, em dB. */
  trimDb: number
}

/** Microfone do PC tocando nas caixas, com efeitos guardados neste navegador. */
export function useMic(
  { targetDb, trimDb }: MicLevel,
  createEngine: () => MicEngine = () => new MicEngine(),
): MicControl {
  const [settings, setSettings] = useState<MicSettings>(() => loadSettings())
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [live, setLive] = useState(false)
  const [waitingGesture, setWaitingGesture] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tuneFailed, setTuneFailed] = useState(false)
  const engineRef = useRef<MicEngine | null>(null)
  const createRef = useRef(createEngine)

  const update = useCallback((patch: Partial<MicSettings>) => {
    if ('enabled' in patch || 'deviceId' in patch) setError(null)
    setSettings((current) => {
      const next = { ...current, ...patch }
      saveSettings(next)
      return next
    })
  }, [])

  // Lista de microfones, atualizada quando um é plugado ou tirado.
  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media) return
    const refresh = () =>
      void listMics()
        .then(setDevices)
        .catch(() => setDevices([]))
    refresh()
    media.addEventListener?.('devicechange', refresh)
    return () => media.removeEventListener?.('devicechange', refresh)
  }, [live])

  // Liga, desliga ou troca o microfone.
  const { deviceId } = settings
  // No modo nativo o navegador não abre o microfone: a voz vai direto pelo backend.
  const enabled = settings.enabled && !settings.native
  const native = useNativeVoice(settings, {
    autoTarget: settings.autoLevel ? targetDb : null,
    trimDb,
  })
  const nativeLive = settings.enabled && settings.native && native.status?.state === 'running'
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const engine = (engineRef.current ??= createRef.current())
    engine
      .start(deviceId)
      .then(() => {
        if (cancelled) return
        setError(null)
        setLive(true)
        setWaitingGesture(engine.suspended)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setLive(false)
        setError(describe(err))
      })
    return () => {
      cancelled = true
      engine.stop()
      setLive(false)
      setWaitingGesture(false)
    }
  }, [enabled, deviceId])

  // Ligado ao abrir a página: o som só sai depois do primeiro clique ou tecla.
  useEffect(() => {
    if (!waitingGesture) return
    const resume = () => {
      void engineRef.current?.resume().then(() => setWaitingGesture(false))
    }
    GESTURES.forEach((g) => window.addEventListener(g, resume))
    return () => GESTURES.forEach((g) => window.removeEventListener(g, resume))
  }, [waitingGesture])

  const { preset, compressor } = settings
  useEffect(() => {
    if (enabled) engineRef.current?.setTrim(trimDb)
  }, [enabled, trimDb])
  const autoTarget = settings.autoLevel ? targetDb : null
  useEffect(() => {
    if (enabled) engineRef.current?.setAutoTarget(autoTarget)
  }, [enabled, autoTarget])
  useEffect(() => {
    if (enabled) engineRef.current?.setPreset(preset)
  }, [enabled, preset])
  useEffect(() => {
    if (enabled) engineRef.current?.setCompressor(compressor)
  }, [enabled, compressor])
  const { tune, tuneStrength } = settings
  useEffect(() => {
    const engine = engineRef.current
    if (!enabled || !engine) return
    let cancelled = false
    void engine.setTune(tune, tuneStrength).then(() => {
      if (!cancelled) setTuneFailed(engine.tuneFailed)
    })
    return () => {
      cancelled = true
    }
  }, [enabled, tune, tuneStrength])

  // Fecha tudo ao sair do player.
  useEffect(
    () => () => {
      engineRef.current?.close()
      engineRef.current = null
    },
    [],
  )

  const { latest } = native
  const readNote = useCallback(() => {
    if (nativeLive) return latest()?.note ?? null
    return live && !waitingGesture ? (engineRef.current?.readNote() ?? null) : null
  }, [live, waitingGesture, nativeLive, latest])

  const setTuneReference = useCallback((midi: number | null) => {
    engineRef.current?.setTuneReference(midi)
  }, [])

  const latency = useCallback(
    () => (live && enabled ? (engineRef.current?.latencyReport() ?? null) : null),
    [live, enabled],
  )
  const measureRoundTrip = useCallback(async () => {
    const engine = engineRef.current
    if (!engine || !live || !enabled) return null
    await engine.resume()
    return engine.measureRoundTrip()
  }, [live, enabled])

  return {
    latency,
    measureRoundTrip,
    settings,
    update,
    devices,
    live: enabled ? live : nativeLive,
    waitingGesture: enabled && waitingGesture,
    error: enabled ? error : null,
    native,
    readNote,
    setTuneReference,
    tuneFailed,
  }
}
