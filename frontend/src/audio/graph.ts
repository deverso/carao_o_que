/**
 * Áudio compartilhado do player e do microfone: um AudioContext só, com um limitador
 * na saída para a soma da música com a voz nunca estourar.
 *
 *   player → ganho ─┐
 *   microfone ──────┴→ limitador → caixas
 */
export interface AudioBus {
  ctx: AudioContext
  output: AudioNode
}

let bus: AudioBus | null = null

export function audioSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.AudioContext === 'function'
}

export function getAudioBus(): AudioBus {
  if (bus && bus.ctx.state !== 'closed') return bus
  const ctx = new AudioContext({ latencyHint: 'interactive' })
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -1.5
  limiter.knee.value = 0
  limiter.ratio.value = 20
  limiter.attack.value = 0.002
  limiter.release.value = 0.1
  limiter.connect(ctx.destination)
  bus = { ctx, output: limiter }
  return bus
}

/** O navegador só libera o som depois de um gesto na página. */
export function resumeAudio(): Promise<void> {
  if (bus && bus.ctx.state === 'suspended') return bus.ctx.resume()
  return Promise.resolve()
}

export const dbToGain = (db: number) => Math.pow(10, db / 20)
