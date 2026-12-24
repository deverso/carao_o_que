import { useEffect, type RefObject } from 'react'
import { audioSupported, dbToGain, getAudioBus, resumeAudio } from './graph'

// Um elemento só pode ser ligado ao Web Audio uma vez: guarda o ganho de cada um.
const gains = new WeakMap<HTMLMediaElement, GainNode>()

/** Quanto a música abaixa enquanto o app fala (anúncio da próxima música). */
export const DUCK_DB = -14

// Players montados e o ganho de cada um, para o "duck" alcançar todos.
const live = new Map<HTMLMediaElement, number>()
let ducked = false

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

/** Aplica o ganho; devolve true se passou pelo Web Audio. */
function apply(element: HTMLMediaElement, gainDb: number, timeConstant: number): boolean {
  const linear = dbToGain(gainDb + (ducked ? DUCK_DB : 0))
  const gain = audioSupported() ? gainFor(element) : null
  if (!gain) {
    element.volume = Math.min(1, linear)
    return false
  }
  element.volume = 1
  gain.gain.setTargetAtTime(linear, gain.context.currentTime, timeConstant)
  return true
}

/** Abaixa (true) ou devolve (false) o volume de todos os players, com rampa suave. */
export function setPlayerDuck(on: boolean) {
  if (ducked === on) return
  ducked = on
  for (const [element, gainDb] of live) apply(element, gainDb, on ? 0.08 : 0.3)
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
    live.set(element, gainDb)
    if (!apply(element, gainDb, 0.05)) {
      return () => {
        live.delete(element)
      }
    }
    const resume = () => void resumeAudio()
    element.addEventListener('play', resume)
    resume()
    return () => {
      live.delete(element)
      element.removeEventListener('play', resume)
    }
  }, [ref, gainDb, elementKey])
}
