/** Presets de efeito da voz. Todos podem ser desligados escolhendo "Desligado". */
export type PresetId = 'off' | 'light' | 'studio' | 'stage'

export interface EffectPreset {
  id: PresetId
  label: string
  /** Volume do reverb misturado à voz (0 = sem reverb). */
  reverb: number
  /** Duração da cauda do reverb, em segundos. */
  reverbDecay: number
  /** Volume do eco misturado à voz (0 = sem eco). */
  echo: number
  /** Intervalo entre as repetições do eco, em segundos. */
  echoDelay: number
  /** Quanto de cada repetição volta para o eco (0 a <1). */
  echoFeedback: number
}

export const PRESETS: readonly EffectPreset[] = [
  {
    id: 'off',
    label: 'Desligado',
    reverb: 0,
    reverbDecay: 1,
    echo: 0,
    echoDelay: 0.1,
    echoFeedback: 0,
  },
  {
    id: 'light',
    label: 'Leve',
    reverb: 0.18,
    reverbDecay: 1.2,
    echo: 0,
    echoDelay: 0.1,
    echoFeedback: 0,
  },
  {
    id: 'studio',
    label: 'Estúdio',
    reverb: 0.28,
    reverbDecay: 1.8,
    echo: 0.12,
    echoDelay: 0.12,
    echoFeedback: 0.15,
  },
  {
    id: 'stage',
    label: 'Show',
    reverb: 0.38,
    reverbDecay: 2.8,
    echo: 0.22,
    echoDelay: 0.28,
    echoFeedback: 0.32,
  },
]

export function presetById(id: PresetId): EffectPreset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0]!
}

export interface MicSettings {
  /** Microfone ligado (a voz sai pelas caixas). */
  enabled: boolean
  /** deviceId do microfone escolhido; vazio = o padrão do sistema. */
  deviceId: string
  preset: PresetId
  /** Compressor automático: equilibra a voz (sussurro e grito ficam no mesmo nível). */
  compressor: boolean
  /** Volume do microfone, 0 a 1.5 (acima de 1 dá um reforço). */
  micVolume: number
  /** Volume do instrumental ou do vídeo, 0 a 1. */
  instrumentalVolume: number
}

export const DEFAULT_SETTINGS: MicSettings = {
  enabled: false,
  deviceId: '',
  preset: 'light',
  compressor: true,
  micVolume: 1,
  instrumentalVolume: 1,
}

export const SETTINGS_KEY = 'cara-o-que:mic'

const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback

/** Lê as configurações guardadas neste navegador, aceitando só valores válidos. */
export function loadSettings(storage: Storage = localStorage): MicSettings {
  let raw: Partial<Record<keyof MicSettings, unknown>> = {}
  try {
    raw = JSON.parse(storage.getItem(SETTINGS_KEY) ?? '{}') ?? {}
  } catch {
    raw = {}
  }
  const d = DEFAULT_SETTINGS
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : d.enabled,
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : d.deviceId,
    preset: PRESETS.some((p) => p.id === raw.preset) ? (raw.preset as PresetId) : d.preset,
    compressor: typeof raw.compressor === 'boolean' ? raw.compressor : d.compressor,
    micVolume: clamp(raw.micVolume, 0, 1.5, d.micVolume),
    instrumentalVolume: clamp(raw.instrumentalVolume, 0, 1, d.instrumentalVolume),
  }
}

export function saveSettings(settings: MicSettings, storage: Storage = localStorage) {
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // Armazenamento cheio ou bloqueado: as configurações só valem até recarregar.
  }
}
