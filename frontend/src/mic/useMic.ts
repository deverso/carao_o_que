import { useCallback, useEffect, useRef, useState } from 'react'
import { listMics, MicEngine } from './engine'
import { loadSettings, saveSettings, type MicSettings } from './settings'

export interface MicControl {
  settings: MicSettings
  update: (patch: Partial<MicSettings>) => void
  devices: MediaDeviceInfo[]
  /** Microfone aberto e tocando nas caixas. */
  live: boolean
  /** Ligado, mas esperando um clique na página para o navegador liberar o som. */
  waitingGesture: boolean
  error: string | null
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

/**
 * Microfone do PC tocando nas caixas, com efeitos e volumes guardados neste navegador.
 * O volume do instrumental fica aqui também, para os dois sliders andarem juntos.
 */
export function useMic(createEngine: () => MicEngine = () => new MicEngine()): MicControl {
  const [settings, setSettings] = useState<MicSettings>(() => loadSettings())
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [live, setLive] = useState(false)
  const [waitingGesture, setWaitingGesture] = useState(false)
  const [error, setError] = useState<string | null>(null)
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
  const { enabled, deviceId } = settings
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

  const { micVolume, preset, compressor } = settings
  useEffect(() => {
    if (enabled) engineRef.current?.setVolume(micVolume)
  }, [enabled, micVolume])
  useEffect(() => {
    if (enabled) engineRef.current?.setPreset(preset)
  }, [enabled, preset])
  useEffect(() => {
    if (enabled) engineRef.current?.setCompressor(compressor)
  }, [enabled, compressor])

  // Fecha tudo ao sair do player.
  useEffect(
    () => () => {
      engineRef.current?.close()
      engineRef.current = null
    },
    [],
  )

  return { settings, update, devices, live, waitingGesture, error }
}
