/**
 * Afinação suave em tempo real (roda dentro do AudioWorklet, sem alocar memória no loop).
 *
 * 1. Detecção: YIN numa janela de ~43 ms (reduzida para ~24 kHz), a cada ~10 ms.
 * 2. Alvo: a nota da melodia de referência (voz original), na oitava de quem canta; sem
 *    referência, ou se a pessoa estiver longe dela, o semitom mais próximo.
 * 3. Correção parcial: só `strength` (30–50%) da distância até o alvo, aplicada aos poucos
 *    (`retuneMs`, ~120 ms) sobre a altura média, para não apagar o vibrato nem soar robótico.
 * 4. Deslocamento: duas "cabeças de leitura" numa linha de atraso de ~21 ms, com
 *    crossfade seno² (latência média de ~11 ms). Com correção quase nula, sai a voz sem
 *    processar (mesmo atraso), para não colorir o som.
 */
export interface TuneConfig {
  /** 0 a 1: quanto da distância até a nota certa é corrigido. */
  strength: number
  /** Tempo para chegar na correção (maior = mais natural). */
  retuneMs: number
}

export const DEFAULT_TUNE: TuneConfig = { strength: 0.4, retuneMs: 120 }

const MIN_HZ = 75
const MAX_HZ = 1000
const YIN_THRESHOLD = 0.15
const SILENCE_RMS = 0.003 // ~ -50 dBFS
/** Pessoa mais longe que isso da melodia: corrige só para o semitom mais próximo. */
const MAX_REFERENCE_PULL = 2
const PITCH_SMOOTH_MS = 60
const WINDOW_S = 0.0213
/** Atraso médio que a afinação acrescenta (meia janela das cabeças de leitura). */
export const TUNE_LATENCY_S = WINDOW_S / 2
const MIN_WET_SHIFT = 0.03 // semitons

const hzToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440)

/** Nota alvo (MIDI) para a altura cantada, dada a referência (ou null). */
export function targetNote(sung: number, reference: number | null): number {
  if (reference !== null) {
    const ref = Math.round(reference)
    const octave = ref + 12 * Math.round((sung - ref) / 12)
    if (Math.abs(octave - sung) <= MAX_REFERENCE_PULL) return octave
  }
  return Math.round(sung)
}

export class SoftTuneCore {
  readonly sampleRate: number
  private config: TuneConfig = { ...DEFAULT_TUNE }
  private reference: number | null = null

  // Detecção
  private readonly step: number
  private readonly analysis: Float32Array // entrada reduzida, circular
  private analysisPos = 0
  private readonly frame: Float32Array // janela linear para o YIN
  private readonly cmnd: Float32Array
  private readonly minLag: number
  private readonly maxLag: number
  private readonly hop: number
  private sinceDetect = 0
  private decimAcc = 0
  private decimCount = 0
  private smoothPitch: number | null = null

  // Correção (semitons)
  private shift = 0
  private wet = 0

  // Deslocador
  private readonly buffer: Float32Array
  private readonly mask: number
  private writePos = 0
  private readonly window: number
  private phase = 0

  /** Última nota detectada (para testes e depuração). */
  detected: number | null = null

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate
    this.step = sampleRate > 32000 ? 2 : 1
    const rate = sampleRate / this.step
    this.minLag = Math.floor(rate / MAX_HZ)
    this.maxLag = Math.ceil(rate / MIN_HZ)
    const frameLen = 2 ** Math.ceil(Math.log2(this.maxLag * 2.5))
    this.analysis = new Float32Array(frameLen)
    this.frame = new Float32Array(frameLen)
    this.cmnd = new Float32Array(this.maxLag + 1)
    this.hop = Math.round(sampleRate * 0.01)
    this.window = Math.round(sampleRate * WINDOW_S)
    const size = 2 ** Math.ceil(Math.log2(this.window * 2 + 8))
    this.buffer = new Float32Array(size)
    this.mask = size - 1
  }

  setConfig(config: Partial<TuneConfig>) {
    this.config = { ...this.config, ...config }
  }

  /** Nota da melodia de referência agora (MIDI), ou null quando a voz original está calada. */
  setReference(midi: number | null) {
    this.reference = midi
  }

  /** Correção aplicada agora, em semitons. */
  get currentShift(): number {
    return this.shift
  }

  get latencySamples(): number {
    return Math.round(this.window / 2)
  }

  private pushAnalysis(x: number) {
    this.decimAcc += x
    this.decimCount += 1
    if (this.decimCount < this.step) return
    this.analysis[this.analysisPos] = this.decimAcc / this.step
    this.analysisPos = (this.analysisPos + 1) % this.analysis.length
    this.decimAcc = 0
    this.decimCount = 0
  }

  private detect(): number | null {
    const n = this.frame.length
    let sum = 0
    for (let i = 0; i < n; i++) {
      const v = this.analysis[(this.analysisPos + i) % n]!
      this.frame[i] = v
      sum += v * v
    }
    if (Math.sqrt(sum / n) < SILENCE_RMS) return null
    const x = this.frame
    const window = n - this.maxLag
    const cmnd = this.cmnd
    cmnd[0] = 1
    let running = 0
    let tau = -1
    for (let t = 1; t <= this.maxLag; t++) {
      let d = 0
      for (let j = 0; j < window; j++) {
        const diff = x[j]! - x[j + t]!
        d += diff * diff
      }
      running += d
      cmnd[t] = running > 0 ? (d * t) / running : 1
      // Para no primeiro mínimo abaixo do limiar (economiza o resto da busca).
      if (
        tau < 0 &&
        t > this.minLag + 1 &&
        cmnd[t - 1]! < YIN_THRESHOLD &&
        cmnd[t]! >= cmnd[t - 1]!
      ) {
        tau = t - 1
        break
      }
    }
    if (tau < 0) return null
    const a = cmnd[tau - 1]!
    const b = cmnd[tau]!
    const c = cmnd[tau + 1] ?? b
    const denom = a - 2 * b + c
    const shift = Math.abs(denom) > 1e-9 ? (0.5 * (a - c)) / denom : 0
    return hzToMidi(this.sampleRate / this.step / (tau + shift))
  }

  private updateShift() {
    const hopMs = (this.hop / this.sampleRate) * 1000
    const note = this.detect()
    this.detected = note
    let goal = 0
    if (note === null) {
      this.smoothPitch = null
    } else {
      const k = 1 - Math.exp(-hopMs / PITCH_SMOOTH_MS)
      // Salto grande (troca de nota): recomeça a média na nota nova.
      if (this.smoothPitch === null || Math.abs(note - this.smoothPitch) > 1.5) {
        this.smoothPitch = note
      } else {
        this.smoothPitch += (note - this.smoothPitch) * k
      }
      const sung = this.smoothPitch
      goal = (targetNote(sung, this.reference) - sung) * this.config.strength
    }
    const r = 1 - Math.exp(-hopMs / Math.max(1, this.config.retuneMs))
    this.shift += (goal - this.shift) * r
    const wantWet = Math.abs(this.shift) > MIN_WET_SHIFT ? 1 : 0
    this.wet += (wantWet - this.wet) * Math.min(1, r * 2)
  }

  private read(delay: number): number {
    const pos = this.writePos - delay
    const i = Math.floor(pos)
    const frac = pos - i
    const a = this.buffer[i & this.mask]!
    const b = this.buffer[(i + 1) & this.mask]!
    return a + (b - a) * frac
  }

  /** Processa um bloco. `input` e `output` podem ser o mesmo array. */
  process(input: Float32Array, output: Float32Array) {
    const ratio = 2 ** (this.shift / 12)
    const W = this.window
    const dryDelay = W / 2 + 1
    for (let n = 0; n < input.length; n++) {
      const x = input[n]!
      this.buffer[this.writePos & this.mask] = x
      this.pushAnalysis(x)

      const dry = this.read(dryDelay)
      let y = dry
      if (this.wet > 0.001) {
        this.phase += (1 - ratio) / W
        this.phase -= Math.floor(this.phase)
        const p2 = this.phase + 0.5 - Math.floor(this.phase + 0.5)
        const g1 = Math.sin(Math.PI * this.phase) ** 2
        const g2 = 1 - g1
        const shifted = g1 * this.read(this.phase * W + 1) + g2 * this.read(p2 * W + 1)
        y = dry + (shifted - dry) * this.wet
      } else {
        this.phase = 0.5 // cabeça principal centrada no mesmo atraso da voz sem processar
      }
      output[n] = y
      this.writePos += 1

      this.sinceDetect += 1
      if (this.sinceDetect >= this.hop) {
        this.sinceDetect = 0
        this.updateShift()
      }
    }
  }
}
