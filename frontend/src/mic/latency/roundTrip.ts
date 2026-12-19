import probeUrl from './probe-worklet.ts?worker&url'
import type { ProbeArm, ProbeResult } from './probe-worklet'

const loaded = new WeakMap<BaseAudioContext, Promise<void>>()

export const CLICKS = 5

/** Mediana das medições válidas (precisa de pelo menos 3 de 5). */
export function medianMs(values: number[]): number | null {
  if (values.length < 3) return null
  const sorted = [...values].sort((a, b) => a - b)
  return Math.round(sorted[Math.floor(sorted.length / 2)]!)
}

function click(ctx: AudioContext, at: number) {
  const length = Math.round(ctx.sampleRate * 0.005)
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i++)
    data[i] = 0.8 * Math.sin((2 * Math.PI * 2000 * i) / ctx.sampleRate)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(ctx.destination)
  source.start(at)
}

/**
 * Teste de ida e volta: toca 5 cliques pelo fone/caixa e mede quanto cada um demora para
 * voltar pelo microfone (fone encostado no mic). É o atraso de saída + entrada do sistema.
 */
export async function measureRoundTrip(
  ctx: AudioContext,
  input: AudioNode,
): Promise<number | null> {
  if (!ctx.audioWorklet) throw new Error('AudioWorklet indisponível neste navegador')
  let ready = loaded.get(ctx)
  if (!ready) {
    ready = ctx.audioWorklet.addModule(probeUrl)
    loaded.set(ctx, ready)
  }
  await ready
  const probe = new AudioWorkletNode(ctx, 'latency-probe', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: 'explicit',
  })
  const sink = ctx.createGain()
  sink.gain.value = 0
  input.connect(probe)
  probe.connect(sink).connect(ctx.destination)

  const results: number[] = []
  try {
    for (let k = 0; k < CLICKS; k++) {
      const from = ctx.currentTime + 0.25
      const arm: ProbeArm = { noiseFrom: from - 0.15, from, until: from + 0.6 }
      const answer = new Promise<ProbeResult>((resolve) => {
        const timer = setTimeout(() => resolve({ time: null }), 2000)
        probe.port.onmessage = (event: MessageEvent<ProbeResult>) => {
          clearTimeout(timer)
          resolve(event.data)
        }
      })
      probe.port.postMessage(arm)
      click(ctx, from)
      const { time } = await answer
      if (time !== null) results.push((time - from) * 1000)
      await new Promise((r) => setTimeout(r, 250))
    }
  } finally {
    input.disconnect(probe)
    probe.disconnect()
  }
  return medianMs(results)
}
