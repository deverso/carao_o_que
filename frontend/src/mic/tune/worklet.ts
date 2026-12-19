/// <reference lib="webworker" />
// Processador da afinação suave. Carregado com audioWorklet.addModule (ver node.ts).
import { SoftTuneCore, type TuneConfig } from './core'

declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(
  name: string,
  ctor: new (options?: {
    processorOptions?: { config?: Partial<TuneConfig> }
  }) => AudioWorkletProcessor,
): void

export type TuneMessage =
  { type: 'config'; config: Partial<TuneConfig> } | { type: 'reference'; midi: number | null }

class SoftTuneProcessor extends AudioWorkletProcessor {
  private readonly core = new SoftTuneCore(sampleRate)

  constructor(options?: { processorOptions?: { config?: Partial<TuneConfig> } }) {
    super()
    const initial = options?.processorOptions?.config
    if (initial) this.core.setConfig(initial)
    this.port.onmessage = (event: MessageEvent<TuneMessage>) => {
      const msg = event.data
      if (msg.type === 'config') this.core.setConfig(msg.config)
      else this.core.setReference(msg.midi)
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0]?.[0]
    const output = outputs[0]
    if (!output) return true
    if (input) {
      this.core.process(input, output[0]!)
      for (let c = 1; c < output.length; c++) output[c]!.set(output[0]!)
    }
    return true
  }
}

registerProcessor('soft-tune', SoftTuneProcessor)
