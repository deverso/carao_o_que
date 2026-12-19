import { presetById, type PresetId } from './settings'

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

/**
 * Caminho da voz até as caixas:
 *
 *   mic → [corte de graves + compressor] → volume ─┬─────────────→ saída
 *                                                  ├→ reverb → nível ┘
 *                                                  └→ eco ⟲ → nível ─┘
 *
 * O compressor pode ser contornado; reverb e eco ficam em 0 no preset "Desligado".
 */
export class MicEngine {
  private ctx: AudioContext
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private readonly input: GainNode
  private readonly highpass: BiquadFilterNode
  private readonly compressor: DynamicsCompressorNode
  private readonly volume: GainNode
  private readonly reverb: ConvolverNode
  private readonly reverbLevel: GainNode
  private readonly delay: DelayNode
  private readonly feedback: GainNode
  private readonly echoLevel: GainNode
  private compressorOn = true
  private reverbDecay = 0

  constructor(ctx?: AudioContext) {
    this.ctx = ctx ?? new AudioContext({ latencyHint: 'interactive' })
    const c = this.ctx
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
    this.volume = c.createGain()
    this.reverb = c.createConvolver()
    this.reverbLevel = c.createGain()
    this.delay = c.createDelay(1)
    this.feedback = c.createGain()
    this.echoLevel = c.createGain()

    this.wireDynamics()
    this.volume.connect(c.destination)
    this.volume.connect(this.reverb).connect(this.reverbLevel).connect(c.destination)
    this.volume.connect(this.delay)
    this.delay.connect(this.feedback).connect(this.delay)
    this.delay.connect(this.echoLevel).connect(c.destination)
  }

  private wireDynamics() {
    this.input.disconnect()
    this.highpass.disconnect()
    this.compressor.disconnect()
    if (this.compressorOn) {
      this.input.connect(this.highpass).connect(this.compressor).connect(this.volume)
    } else {
      this.input.connect(this.volume)
    }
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
    await this.resume()
  }

  /** O navegador só deixa o áudio tocar depois de um gesto na página. */
  async resume() {
    if (this.ctx.state === 'suspended') await this.ctx.resume()
  }

  get suspended() {
    return this.ctx.state === 'suspended'
  }

  private releaseStream() {
    this.source?.disconnect()
    this.source = null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
  }

  stop() {
    this.releaseStream()
  }

  setVolume(value: number) {
    this.volume.gain.setTargetAtTime(value, this.ctx.currentTime, RAMP_S)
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

  /** Solta o microfone e o áudio do navegador. */
  close() {
    this.releaseStream()
    void this.ctx.close()
  }
}

/** Microfones disponíveis. Os nomes só aparecem depois que a pessoa permite o acesso. */
export async function listMics(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter((d) => d.kind === 'audioinput')
}
