import { dbToGain, getAudioBus, type AudioBus } from '../audio/graph'
import { detectNote } from '../scoring/pitch'
import { presetById, type PresetId } from './settings'
import type { SoftTuneNode } from './tune/node'
import { TUNE_LATENCY_S } from './tune/core'

/**
 * Pedido ao navegador com a menor latência possível: sem cancelamento de eco, sem
 * supressão de ruído e sem ganho automático (todos atrasam e "achatam" a voz).
 */
export function micConstraints(deviceId: string): MediaStreamConstraints {
  return {
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    },
    video: false,
  }
}

/** Resposta ao impulso sintética (ruído com decaimento) para o reverb. */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds))
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3)
    }
  }
  return buffer
}

const RAMP_S = 0.05
/** O DynamicsCompressor do navegador olha 6 ms à frente: atrasa o sinal nesse tanto. */
export const COMPRESSOR_LATENCY_S = 0.006

export interface LatencyStage {
  name: string
  ms: number
}

/** Números para os medidores de atraso (ms). null = o navegador não informa. */
export interface LatencyReport {
  sampleRate: number
  inputSampleRate: number | null
  /** Buffer de processamento do áudio do navegador. */
  baseMs: number | null
  /** Do navegador até sair no fone/caixa (driver + aparelho). */
  outputMs: number | null
  /** Do microfone até o navegador, como o navegador informa. */
  inputMs: number | null
  /** Etapas do próprio app no caminho da voz. */
  stages: LatencyStage[]
}

const toMs = (s: number | undefined | null) =>
  typeof s === 'number' && Number.isFinite(s) ? Math.round(s * 10000) / 10 : null

// Nível automático: mede a voz só quando a pessoa está cantando (acima do portão).
export const LEVEL_GATE_DB = -45
const LEVEL_INTERVAL_MS = 100
// Média móvel: ~3 s de canto para chegar perto do nível real.
const LEVEL_SMOOTHING = 0.04
export const AUTO_MIN_DB = -12
export const AUTO_MAX_DB = 18

/** Ganho automático para a voz medida (dBFS) chegar no alvo, dentro dos limites. */
export function autoGainDb(levelDb: number, targetDb: number): number {
  return Math.min(AUTO_MAX_DB, Math.max(AUTO_MIN_DB, targetDb - levelDb))
}

/**
 * Caminho da voz até as caixas:
 *
 *   mic → [corte de graves + compressor] → [afinação suave] → automático → ajuste ─┬──────────→ saída
 *                                       ↘ medidor (voz original: pontuação)          ├→ reverb ┘
 *                                                                                    └→ eco ⟲ ─┘
 *
 * O compressor e a afinação podem ser contornados; reverb e eco ficam em 0 no preset
 * "Desligado". A pontuação ouve a voz antes da afinação.
 * O automático mira o alvo de loudness da música (voz original sobre o instrumental).
 */
export class MicEngine {
  private ctx: AudioContext
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private readonly input: GainNode
  private readonly highpass: BiquadFilterNode
  private readonly compressor: DynamicsCompressorNode
  private readonly auto: GainNode
  private readonly meter: AnalyserNode
  private readonly meterData: Float32Array<ArrayBuffer>
  private meterTimer: ReturnType<typeof setInterval> | null = null
  private level: number | null = null
  private target: number | null = null
  private readonly volume: GainNode
  private readonly reverb: ConvolverNode
  private readonly reverbLevel: GainNode
  private readonly delay: DelayNode
  private readonly feedback: GainNode
  private readonly echoLevel: GainNode
  private compressorOn = true
  private reverbDecay = 0
  private tune: SoftTuneNode | null = null
  private tuneLoading: Promise<void> | null = null
  private tuneOn = false
  private tuneStrength = 0.4
  /** A afinação não pôde ser carregada (navegador sem AudioWorklet, página sem https). */
  tuneFailed = false

  constructor(bus: AudioBus = getAudioBus()) {
    this.ctx = bus.ctx
    const c = this.ctx
    // A voz vai direto para a saída: o limitador do player olha 6 ms à frente e atrasaria
    // o retorno de quem canta.
    const out = c.destination
    this.input = c.createGain()
    this.highpass = c.createBiquadFilter()
    this.highpass.type = 'highpass'
    this.highpass.frequency.value = 90
    this.compressor = c.createDynamicsCompressor()
    this.compressor.threshold.value = -24
    this.compressor.knee.value = 12
    this.compressor.ratio.value = 4
    this.compressor.attack.value = 0.005
    this.compressor.release.value = 0.2
    this.auto = c.createGain()
    this.meter = c.createAnalyser()
    this.meter.fftSize = 2048
    this.meterData = new Float32Array(this.meter.fftSize)
    this.volume = c.createGain()
    this.reverb = c.createConvolver()
    this.reverbLevel = c.createGain()
    this.delay = c.createDelay(1)
    this.feedback = c.createGain()
    this.echoLevel = c.createGain()

    this.wireDynamics()
    this.auto.connect(this.volume)
    this.volume.connect(out)
    this.volume.connect(this.reverb).connect(this.reverbLevel).connect(out)
    this.volume.connect(this.delay)
    this.delay.connect(this.feedback).connect(this.delay)
    this.delay.connect(this.echoLevel).connect(out)
  }

  private wireDynamics() {
    this.input.disconnect()
    this.highpass.disconnect()
    this.compressor.disconnect()
    const last = this.compressorOn
      ? this.input.connect(this.highpass).connect(this.compressor)
      : this.input
    this.tune?.node.disconnect()
    if (this.tuneOn && this.tune) last.connect(this.tune.node).connect(this.auto)
    else last.connect(this.auto)
    last.connect(this.meter)
  }

  get running() {
    return this.stream !== null
  }

  /** Abre o microfone (troca de aparelho se já estiver aberto). */
  async start(deviceId: string) {
    const stream = await navigator.mediaDevices.getUserMedia(micConstraints(deviceId))
    this.releaseStream()
    this.stream = stream
    this.source = this.ctx.createMediaStreamSource(stream)
    this.source.connect(this.input)
    this.level = null
    this.startMeter()
    await this.resume()
  }

  private startMeter() {
    if (this.meterTimer !== null) return
    this.meterTimer = setInterval(() => this.measure(), LEVEL_INTERVAL_MS)
  }

  private measure() {
    if (this.target === null) return
    this.meter.getFloatTimeDomainData(this.meterData)
    let sum = 0
    for (const v of this.meterData) sum += v * v
    const db = 10 * Math.log10(sum / this.meterData.length + 1e-12)
    if (db < LEVEL_GATE_DB) return
    this.level = this.level === null ? db : this.level + (db - this.level) * LEVEL_SMOOTHING
    this.applyAuto(0.8)
  }

  private applyAuto(ramp: number) {
    const db = this.target === null || this.level === null ? 0 : autoGainDb(this.level, this.target)
    this.auto.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, ramp)
  }

  /** Nota que a pessoa está cantando agora (MIDI), ou null em silêncio. */
  readNote(): number | null {
    if (!this.stream) return null
    this.meter.getFloatTimeDomainData(this.meterData)
    return detectNote(this.meterData, this.ctx.sampleRate)
  }

  /** Alvo de loudness da voz (LUFS ≈ dBFS RMS); null desliga o automático. */
  setAutoTarget(targetDb: number | null) {
    this.target = targetDb
    this.applyAuto(RAMP_S)
  }

  /** O navegador só deixa o áudio tocar depois de um gesto na página. */
  async resume() {
    if (this.ctx.state === 'suspended') await this.ctx.resume()
  }

  get suspended() {
    return this.ctx.state === 'suspended'
  }

  private releaseStream() {
    if (this.meterTimer !== null) clearInterval(this.meterTimer)
    this.meterTimer = null
    this.source?.disconnect()
    this.source = null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
  }

  stop() {
    this.releaseStream()
  }

  /** Afinação suave: liga/desliga e quanto corrige (0 a 1). Resolve quando está pronta. */
  setTune(on: boolean, strength: number): Promise<void> {
    this.tuneStrength = strength
    this.tune?.configure({ strength })
    if (on === this.tuneOn && (!on || this.tune)) return Promise.resolve()
    this.tuneOn = on
    if (on && !this.tune) return this.loadTune()
    this.wireDynamics()
    return Promise.resolve()
  }

  private loadTune(): Promise<void> {
    this.tuneLoading ??= import('./tune/node')
      .then(({ SoftTuneNode }) => SoftTuneNode.create(this.ctx, { strength: this.tuneStrength }))
      .then((tune) => {
        this.tune = tune
        tune.configure({ strength: this.tuneStrength })
        this.wireDynamics()
      })
      .catch((err: unknown) => {
        console.warn('afinação suave indisponível', err)
        this.tuneFailed = true
      })
    return this.tuneLoading
  }

  /** Nota da melodia de referência neste instante (MIDI), para onde a afinação puxa. */
  setTuneReference(midi: number | null) {
    this.tune?.setReference(midi)
  }

  /** Ajuste fino sobre o automático, em dB. */
  setTrim(db: number) {
    this.volume.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, RAMP_S)
  }

  setCompressor(on: boolean) {
    if (on === this.compressorOn) return
    this.compressorOn = on
    this.wireDynamics()
  }

  setPreset(id: PresetId) {
    const p = presetById(id)
    const now = this.ctx.currentTime
    if (p.reverb > 0 && p.reverbDecay !== this.reverbDecay) {
      this.reverb.buffer = impulse(this.ctx, p.reverbDecay)
      this.reverbDecay = p.reverbDecay
    }
    this.reverbLevel.gain.setTargetAtTime(p.reverb, now, RAMP_S)
    this.delay.delayTime.setTargetAtTime(p.echoDelay, now, RAMP_S)
    this.feedback.gain.setTargetAtTime(p.echoFeedback, now, RAMP_S)
    this.echoLevel.gain.setTargetAtTime(p.echo, now, RAMP_S)
  }

  /** Atrasos conhecidos no caminho da voz, para os medidores. */
  latencyReport(): LatencyReport {
    const settings = this.stream?.getAudioTracks()[0]?.getSettings() as
      (MediaTrackSettings & { latency?: number }) | undefined
    const stages: LatencyStage[] = [
      { name: 'Volume da voz automático', ms: this.compressorOn ? COMPRESSOR_LATENCY_S * 1000 : 0 },
      {
        name: 'Afinação suave',
        ms: this.tuneOn && this.tune ? Math.round(TUNE_LATENCY_S * 10000) / 10 : 0,
      },
      { name: 'Reverb e eco (em paralelo, não atrasam a voz)', ms: 0 },
    ]
    return {
      sampleRate: this.ctx.sampleRate,
      inputSampleRate: settings?.sampleRate ?? null,
      baseMs: toMs(this.ctx.baseLatency),
      outputMs: toMs((this.ctx as AudioContext & { outputLatency?: number }).outputLatency),
      inputMs: toMs(settings?.latency),
      stages,
    }
  }

  /** Teste de ida e volta (fone encostado no microfone). A voz fica muda durante o teste. */
  async measureRoundTrip(): Promise<number | null> {
    if (!this.source) throw new Error('microfone desligado')
    const { measureRoundTrip } = await import('./latency/roundTrip')
    const now = this.ctx.currentTime
    const gain = this.volume.gain.value
    this.volume.gain.cancelScheduledValues(now)
    this.volume.gain.setValueAtTime(0, now)
    try {
      return await measureRoundTrip(this.ctx, this.source)
    } finally {
      this.volume.gain.setTargetAtTime(gain, this.ctx.currentTime, RAMP_S)
    }
  }

  /** Solta o microfone e tira a voz da saída (o áudio do player continua). */
  close() {
    this.releaseStream()
    this.volume.disconnect()
    this.tune?.node.disconnect()
    this.echoLevel.disconnect()
    this.reverbLevel.disconnect()
  }
}

/** Microfones disponíveis. Os nomes só aparecem depois que a pessoa permite o acesso. */
export async function listMics(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter((d) => d.kind === 'audioinput')
}
