/// <reference lib="webworker" />
// Detector do teste de ida e volta: acha o clique (que saiu pelo fone) chegando no microfone.
declare const sampleRate: number
declare const currentFrame: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void

export interface ProbeArm {
  /** Antes disso só mede o ruído de fundo (tempo do AudioContext, em s). */
  noiseFrom: number
  /** O clique sai neste instante; a partir daqui procura a chegada. */
  from: number
  /** Desiste depois disso. */
  until: number
}
export interface ProbeResult {
  /** Instante (s) em que o clique chegou ao microfone, ou null se não chegou. */
  time: number | null
}

const MIN_THRESHOLD = 0.02

class LatencyProbe extends AudioWorkletProcessor {
  private arm: ProbeArm | null = null
  private noisePeak = 0

  constructor() {
    super()
    this.port.onmessage = (event: MessageEvent<ProbeArm>) => {
      this.arm = event.data
      this.noisePeak = 0
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const x = inputs[0]?.[0]
    const arm = this.arm
    if (!x || !arm) return true
    const start = currentFrame / sampleRate
    for (let i = 0; i < x.length; i++) {
      const t = start + i / sampleRate
      const v = Math.abs(x[i]!)
      if (t < arm.from) {
        if (t >= arm.noiseFrom && v > this.noisePeak) this.noisePeak = v
      } else if (t <= arm.until) {
        if (v > Math.max(MIN_THRESHOLD, this.noisePeak * 4)) {
          this.port.postMessage({ time: t } satisfies ProbeResult)
          this.arm = null
          return true
        }
      } else {
        this.port.postMessage({ time: null } satisfies ProbeResult)
        this.arm = null
        return true
      }
    }
    return true
  }
}

registerProcessor('latency-probe', LatencyProbe)
