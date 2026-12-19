import { useEffect, type RefObject } from 'react'
import { audioSupported, dbToGain, getAudioBus, resumeAudio } from './graph'

// Um elemento só pode ser ligado ao Web Audio uma vez: guarda o ganho de cada um.
const gains = new WeakMap<HTMLMediaElement, GainNode>()

function gainFor(element: HTMLMediaElement): GainNode | null {
  const existing = gains.get(element)
  if (existing) return existing
  try {
    const { ctx, output } = getAudioBus()
    const gain = ctx.createGain()
    ctx.createMediaElementSource(element).connect(gain).connect(output)
    gains.set(element, gain)
    return gain
  } catch {
    return null
  }
}

/**
 * Aplica o ganho (dB) no player. Passa pelo Web Audio para poder também aumentar o volume
 * de músicas baixas; sem Web Audio, só consegue abaixar (element.volume vai até 1).
 */
export function usePlayerGain(
  ref: RefObject<HTMLMediaElement | null>,
  gainDb: number,
  elementKey: string,
) {
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const linear = dbToGain(gainDb)
    const gain = audioSupported() ? gainFor(element) : null
    if (!gain) {
      element.volume = Math.min(1, linear)
      return
    }
    element.volume = 1
    gain.gain.setTargetAtTime(linear, gain.context.currentTime, 0.05)
    const resume = () => void resumeAudio()
    element.addEventListener('play', resume)
    resume()
    return () => element.removeEventListener('play', resume)
  }, [ref, gainDb, elementKey])
}
