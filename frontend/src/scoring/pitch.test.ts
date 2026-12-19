import { describe, expect, it } from 'vitest'
import { detectNote, hzToMidi, yinPitch } from './pitch'

function tone(hz: number, rate = 48000, size = 2048, amp = 0.3) {
  const buf = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const t = i / rate
    buf[i] = amp * Math.sin(2 * Math.PI * hz * t) + (amp / 3) * Math.sin(4 * Math.PI * hz * t)
  }
  return buf
}

describe('pitch do microfone', () => {
  it('acha a nota de uma voz grave e de uma aguda', () => {
    expect(hzToMidi(yinPitch(tone(110), 48000)!)).toBeCloseTo(45, 0)
    expect(hzToMidi(yinPitch(tone(523.25), 48000)!)).toBeCloseTo(72, 0)
    expect(detectNote(tone(440, 44100), 44100)).toBeCloseTo(69, 0)
  })

  it('silêncio e ruído não viram nota', () => {
    expect(detectNote(new Float32Array(2048), 48000)).toBeNull()
    const noise = new Float32Array(2048).map(() => (Math.random() * 2 - 1) * 0.3)
    expect(detectNote(noise, 48000)).toBeNull()
  })
})
