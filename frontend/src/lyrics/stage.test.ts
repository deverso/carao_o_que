import { describe, expect, it } from 'vitest'
import type { LyricLine } from '../api/types'
import { stageAt } from './stage'

// Linhas de 2 s seguidas: L0 em 10 s, L1 em 12 s, ...
const lines: LyricLine[] = Array.from({ length: 6 }, (_, i) => ({
  time_ms: 10000 + i * 2000,
  text: `L${i}`,
}))

const shown = (t: number) =>
  stageAt(lines, t).slots.map((s) => (s.line === null ? '-' : `L${s.line}:${s.state}`))

describe('stageAt', () => {
  it('no começo mostra as duas primeiras linhas e a barra de 5 s', () => {
    expect(shown(0)).toEqual(['L0:next', 'L1:next', '-', '-'])
    expect(stageAt(lines, 0).countdown).toBe(0)
    expect(stageAt(lines, 7500).countdown).toBe(0.5)
    expect(stageAt(lines, 10000).countdown).toBeNull()
  })

  it('cada linha aparece quando a de duas antes termina e some quando a seguinte termina', () => {
    expect(shown(10500)).toEqual(['L0:active', 'L1:next', '-', '-'])
    expect(shown(12500)).toEqual(['L0:sung', 'L1:active', 'L2:next', '-'])
    expect(shown(14500)).toEqual(['-', 'L1:sung', 'L2:active', 'L3:next'])
    // As posições não mudam: L4 volta para a primeira posição.
    expect(shown(16500)).toEqual(['L4:next', '-', 'L2:sung', 'L3:active'])
  })

  it('a barra encurta quando a voz começa antes de 5 s', () => {
    const early = [{ time_ms: 2000, text: 'A' }]
    expect(stageAt(early, 1000).countdown).toBe(0.5)
  })

  it('usa o fim da última palavra como fim da linha', () => {
    const withWords: LyricLine[] = [
      { time_ms: 1000, text: 'A b', words: [{ text: 'A', start_ms: 1000, end_ms: 1500 }] },
      { time_ms: 5000, text: 'C' },
      { time_ms: 7000, text: 'D' },
    ]
    // L0 terminou em 1,5 s: L2 já aparece, mesmo antes de L1 começar.
    expect(stageAt(withWords, 2000).slots.map((s) => s.line)).toEqual([0, 1, 2, null])
    expect(stageAt(withWords, 2000).slots[0]!.state).toBe('sung')
  })
})
