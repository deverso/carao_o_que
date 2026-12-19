import workletUrl from './worklet.ts?worker&url'
import type { TuneConfig } from './core'
import type { TuneMessage } from './worklet'

const loaded = new WeakMap<BaseAudioContext, Promise<void>>()

/** Nó da afinação suave. Precisa de contexto seguro (localhost ou https) para o AudioWorklet. */
export class SoftTuneNode {
  readonly node: AudioWorkletNode

  private constructor(node: AudioWorkletNode) {
    this.node = node
  }

  static async create(
    ctx: BaseAudioContext,
    config: Partial<TuneConfig> = {},
  ): Promise<SoftTuneNode> {
    if (!ctx.audioWorklet) throw new Error('AudioWorklet indisponível neste navegador')
    let ready = loaded.get(ctx)
    if (!ready) {
      ready = ctx.audioWorklet.addModule(workletUrl)
      loaded.set(ctx, ready)
    }
    await ready
    const node = new AudioWorkletNode(ctx, 'soft-tune', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
      processorOptions: { config },
    })
    return new SoftTuneNode(node)
  }

  private send(message: TuneMessage) {
    this.node.port.postMessage(message)
  }

  configure(config: Partial<TuneConfig>) {
    this.send({ type: 'config', config })
  }

  setReference(midi: number | null) {
    this.send({ type: 'reference', midi })
  }
}
