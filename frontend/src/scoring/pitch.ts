/**
 * Pitch do microfone em tempo real pelo YIN (o mesmo método da melodia de referência no
 * backend): diferença quadrática normalizada, primeiro mínimo abaixo do limiar e
 * interpolação parabólica.
 */
export const MIN_HZ = 70
export const MAX_HZ = 1000
const THRESHOLD = 0.2
/** Abaixo disso é silêncio (ou ruído de fundo), não canto. */
export const SILENCE_DB = -50

export function rmsDb(buffer: Float32Array): number {
  let sum = 0
  for (const v of buffer) sum += v * v
  return 10 * Math.log10(sum / Math.max(1, buffer.length) + 1e-12)
}

export function yinPitch(buffer: Float32Array, sampleRate: number): number | null {
  // Reduz para ~24 kHz: sobra precisão para voz e corta o custo pela metade.
  const step = sampleRate > 32000 ? 2 : 1
  const rate = sampleRate / step
  const length = Math.floor(buffer.length / step)
  const x = new Float32Array(length)
  for (let i = 0; i < length; i++) x[i] = buffer[i * step]!
  const minLag = Math.floor(rate / MAX_HZ)
  const maxLag = Math.min(Math.ceil(rate / MIN_HZ), Math.floor(length / 2))
  const window = length - maxLag
  if (window <= 0 || maxLag <= minLag) return null

  const cmnd = new Float32Array(maxLag + 1)
  cmnd[0] = 1
  let running = 0
  for (let tau = 1; tau <= maxLag; tau++) {
    let d = 0
    for (let j = 0; j < window; j++) {
      const diff = x[j]! - x[j + tau]!
      d += diff * diff
    }
    running += d
    cmnd[tau] = running > 0 ? (d * tau) / running : 1
  }
  let tau = -1
  for (let t = minLag; t <= maxLag; t++) {
    if (cmnd[t]! < THRESHOLD) {
      tau = t
      while (tau + 1 <= maxLag && cmnd[tau + 1]! < cmnd[tau]!) tau++
      break
    }
  }
  if (tau < 0) return null
  let shift = 0
  if (tau > minLag && tau < maxLag) {
    const a = cmnd[tau - 1]!
    const b = cmnd[tau]!
    const c = cmnd[tau + 1]!
    const denom = a - 2 * b + c
    if (Math.abs(denom) > 1e-9) shift = (0.5 * (a - c)) / denom
  }
  return rate / (tau + shift)
}

export const hzToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440)

/** Nota cantada (MIDI) ou null quando está em silêncio ou sem altura definida. */
export function detectNote(buffer: Float32Array, sampleRate: number): number | null {
  if (rmsDb(buffer) < SILENCE_DB) return null
  const hz = yinPitch(buffer, sampleRate)
  return hz === null ? null : hzToMidi(hz)
}
