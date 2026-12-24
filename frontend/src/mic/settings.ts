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

/** Uma entrada da interface no modo nativo: liga/desliga e volume próprio. */
export interface NativeInput {
  on: boolean
  /** Ganho em dB sobre o sinal da interface (−12 a +12). */
  gainDb: number
}

export const INPUT_GAIN_LIMIT_DB = 12

export interface MicSettings {
  /** Microfone ligado (a voz sai pelas caixas). */
  enabled: boolean
  /** deviceId do microfone escolhido; vazio = o padrão do sistema. */
  deviceId: string
  preset: PresetId
  /** Compressor automático: equilibra a voz (sussurro e grito ficam no mesmo nível). */
  compressor: boolean
  /**
   * Nivelamento automático: todas as músicas no mesmo volume e a voz na proporção da
   * gravação original. Desligado, só valem os sliders.
   */
  autoLevel: boolean
  /** Afinação suave: puxa a voz de leve para a nota certa. */
  tune: boolean
  /** Quanto a afinação corrige, de 0 a 1 (0,4 = 40% da distância até a nota). */
  tuneStrength: number
  /**
   * Retorno de voz nativo: um processo do backend capta o mic e toca a voz no fone com
   * buffer mínimo (WASAPI no Windows), em vez do navegador.
   */
  native: boolean
  /** Nome do microfone no modo nativo; vazio = padrão do Windows. */
  nativeInput: string
  /** Nome do fone no modo nativo; vazio = padrão do Windows. */
  nativeOutput: string
  /** Microfone em modo exclusivo (menor atraso; outros programas não o abrem). */
  nativeExclusiveInput: boolean
  /** Fone em modo exclusivo: só se a música sair por outro aparelho. */
  nativeExclusiveOutput: boolean
  /** Tamanho do bloco de áudio nativo, em amostras (menor = menos atraso, mais CPU). */
  nativeBlock: number
  /** Entradas do aparelho no modo nativo: [Mic 1 (esquerdo), Mic 2 (direito)]. */
  nativeInputs: [NativeInput, NativeInput]
}

export const NATIVE_BLOCKS = [128, 256, 512] as const

export const TUNE_STRENGTH_MIN = 0.1
export const TUNE_STRENGTH_MAX = 0.8

export const DEFAULT_SETTINGS: MicSettings = {
  enabled: false,
  deviceId: '',
  preset: 'light',
  compressor: true,
  autoLevel: true,
  tune: true,
  tuneStrength: 0.4,
  native: false,
  nativeInput: '',
  nativeOutput: '',
  nativeExclusiveInput: true,
  nativeExclusiveOutput: false,
  nativeBlock: 256,
  nativeInputs: [
    { on: true, gainDb: 0 },
    { on: true, gainDb: 0 },
  ],
}

function loadInputs(raw: unknown): [NativeInput, NativeInput] {
  const list = Array.isArray(raw) ? raw : []
  const one = (value: unknown, fallback: NativeInput): NativeInput => {
    const v = (value ?? {}) as Partial<Record<keyof NativeInput, unknown>>
    return {
      on: typeof v.on === 'boolean' ? v.on : fallback.on,
      gainDb:
        typeof v.gainDb === 'number' && Number.isFinite(v.gainDb)
          ? Math.min(INPUT_GAIN_LIMIT_DB, Math.max(-INPUT_GAIN_LIMIT_DB, v.gainDb))
          : fallback.gainDb,
    }
  }
  const [a, b] = DEFAULT_SETTINGS.nativeInputs
  return [one(list[0], a), one(list[1], b)]
}

export const SETTINGS_KEY = 'cara-o-que:mic'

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
    autoLevel: typeof raw.autoLevel === 'boolean' ? raw.autoLevel : d.autoLevel,
    tune: typeof raw.tune === 'boolean' ? raw.tune : d.tune,
    tuneStrength:
      typeof raw.tuneStrength === 'number' && Number.isFinite(raw.tuneStrength)
        ? Math.min(TUNE_STRENGTH_MAX, Math.max(TUNE_STRENGTH_MIN, raw.tuneStrength))
        : d.tuneStrength,
    native: typeof raw.native === 'boolean' ? raw.native : d.native,
    nativeInput: typeof raw.nativeInput === 'string' ? raw.nativeInput : d.nativeInput,
    nativeOutput: typeof raw.nativeOutput === 'string' ? raw.nativeOutput : d.nativeOutput,
    nativeExclusiveInput:
      typeof raw.nativeExclusiveInput === 'boolean'
        ? raw.nativeExclusiveInput
        : d.nativeExclusiveInput,
    nativeExclusiveOutput:
      typeof raw.nativeExclusiveOutput === 'boolean'
        ? raw.nativeExclusiveOutput
        : d.nativeExclusiveOutput,
    nativeBlock: (NATIVE_BLOCKS as readonly unknown[]).includes(raw.nativeBlock)
      ? (raw.nativeBlock as number)
      : d.nativeBlock,
    nativeInputs: loadInputs(raw.nativeInputs),
  }
}

export function saveSettings(settings: MicSettings, storage: Storage = localStorage) {
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // Armazenamento cheio ou bloqueado: as configurações só valem até recarregar.
  }
}
