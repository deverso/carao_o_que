import { describe, expect, it } from 'vitest'
import { hzToMidi, yinPitch } from '../../scoring/pitch'
import { SoftTuneCore, targetNote } from './core'

const SR = 48000
const BLOCK = 128

/** Passa `seconds` de um seno pelo core, em blocos de 128 como no AudioWorklet. */
function run(core: SoftTuneCore, hz: number, seconds: number, amp = 0.3): Float32Array {
  const total = Math.round(SR * seconds)
  const out = new Float32Array(total)
  const block = new Float32Array(BLOCK)
  const res = new Float32Array(BLOCK)
  for (let start = 0; start < total; start += BLOCK) {
    for (let i = 0; i < BLOCK; i++) block[i] = amp * Math.sin((2 * Math.PI * hz * (start + i)) / SR)
    core.process(block, res)
    out.set(res.subarray(0, Math.min(BLOCK, total - start)), start)
  }
  return out
}

const outputHz = (out: Float32Array) => yinPitch(out.subarray(out.length - 4096), SR)!

describe('targetNote', () => {
  it('usa a nota da referência na oitava de quem canta', () => {
    expect(targetNote(69.4, 57.2)).toBe(69) // referência uma oitava abaixo
    expect(targetNote(69.4, 71)).toBe(71) // a até 2 semitons: puxa para a referência
  })

  it('sem referência, ou longe dela, vai para o semitom mais próximo', () => {
    expect(targetNote(69.4, null)).toBe(69)
    expect(targetNote(69.6, null)).toBe(70)
    expect(targetNote(69.4, 74)).toBe(69)
  })
})

describe('SoftTuneCore', () => {
  const sung = 452 // ~47 cents acima do Lá 440
  const sungMidi = hzToMidi(sung)

  it('corrige só uma parte da distância até o semitom (força 40%)', () => {
    const core = new SoftTuneCore(SR)
    core.setConfig({ strength: 0.4, retuneMs: 120 })
    const out = run(core, sung, 1.2)
    expect(core.detected).toBeCloseTo(sungMidi, 1)
    const expected = (69 - sungMidi) * 0.4
    expect(core.currentShift).toBeCloseTo(expected, 1)
    expect(hzToMidi(outputHz(out))).toBeCloseTo(sungMidi + expected, 1)
  })

  it('força 100% chega na nota', () => {
    const core = new SoftTuneCore(SR)
    core.setConfig({ strength: 1, retuneMs: 80 })
    const out = run(core, sung, 1.2)
    expect(outputHz(out)).toBeGreaterThan(438)
    expect(outputHz(out)).toBeLessThan(442)
  })

  it('puxa para a nota da melodia de referência', () => {
    const core = new SoftTuneCore(SR)
    core.setConfig({ strength: 0.5, retuneMs: 100 })
    core.setReference(71) // Si: um pouco mais de 1,5 semitom acima
    run(core, sung, 1.2)
    expect(core.currentShift).toBeCloseTo((71 - sungMidi) * 0.5, 1)
  })

  it('a correção chega aos poucos (retune lento)', () => {
    const core = new SoftTuneCore(SR)
    core.setConfig({ strength: 1, retuneMs: 150 })
    run(core, sung, 0.1)
    const early = Math.abs(core.currentShift)
    run(core, sung, 1)
    const late = Math.abs(core.currentShift)
    expect(early).toBeLessThan(late * 0.6)
    expect(late).toBeCloseTo(sungMidi - 69, 1)
  })

  it('voz afinada e silêncio passam sem mudar', () => {
    const core = new SoftTuneCore(SR)
    const out = run(core, 440, 1)
    expect(Math.abs(core.currentShift)).toBeLessThan(0.02)
    expect(outputHz(out)).toBeCloseTo(440, 0)

    run(core, 440, 0.5, 0)
    expect(core.detected).toBeNull()
    expect(Math.abs(core.currentShift)).toBeLessThan(0.02)
  })

  it('força 0 não mexe na voz', () => {
    const core = new SoftTuneCore(SR)
    core.setConfig({ strength: 0 })
    const out = run(core, sung, 1)
    expect(core.currentShift).toBe(0)
    expect(outputHz(out)).toBeCloseTo(sung, 0)
  })

  it('latência média de uns 11 ms', () => {
    expect(new SoftTuneCore(SR).latencySamples / SR).toBeLessThan(0.012)
  })
})
