import { describe, expect, it } from 'vitest'
import type { Melody } from '../api/types'
import { feedbackFor, phrasesOf, pitchClassDistance, Scorer, type Feedback } from './scorer'

const HOP = 20
// Duas frases de 2 s (nota 60, depois 64), separadas por 1 s de pausa, com 1 s de introdução.
function melody(): Melody {
  const frames = (ms: number, note: number | null) => Array<number | null>(ms / HOP).fill(note)
  return {
    hop_ms: HOP,
    notes: [
      ...frames(1000, null),
      ...frames(2000, 60),
      ...frames(1000, null),
      ...frames(2000, 64),
      ...frames(1000, null),
    ],
  }
}

/** Canta a música inteira de 50 em 50 ms com a função dada; devolve os retornos. */
function sing(scorer: Scorer, note: (t: number, ref: number | null) => number | null) {
  const m = melody()
  const feedback: Feedback[] = []
  for (let ms = 0; ms < m.notes.length * HOP; ms += 50) {
    const ref = m.notes[Math.round(ms / HOP)] ?? null
    const label = scorer.sample(ms / 1000, note(ms, ref))
    if (label) feedback.push(label)
  }
  return feedback
}

describe('pontuação', () => {
  it('separa as frases pelas pausas', () => {
    expect(phrasesOf(melody())).toEqual([
      { start: 50, end: 150 },
      { start: 200, end: 300 },
    ])
  })

  it('ignora a oitava', () => {
    expect(pitchClassDistance(48, 60)).toBe(0)
    expect(pitchClassDistance(61, 72)).toBe(1)
    expect(pitchClassDistance(66, 60)).toBe(6)
  })

  it('cantar certinho dá 100 e "Perfeito!" a cada frase', () => {
    const scorer = new Scorer(melody())
    expect(sing(scorer, (_, ref) => ref)).toEqual(['Perfeito!', 'Perfeito!'])
    expect(scorer.summary().score).toBe(100)
  })

  it('uma oitava abaixo vale o mesmo; com um pouco de atraso também', () => {
    const scorer = new Scorer(melody())
    const m = melody()
    sing(scorer, (ms) => {
      const late = m.notes[Math.round((ms - 150) / HOP)] ?? null
      return late === null ? null : late - 12
    })
    expect(scorer.summary().score).toBeGreaterThanOrEqual(90)
  })

  it('desafinado ganha menos, mas ganha por cantar na hora', () => {
    const scorer = new Scorer(melody())
    const feedback = sing(scorer, (_, ref) => (ref === null ? null : ref + 4))
    const { score } = scorer.summary()
    expect(score).toBeGreaterThan(0)
    expect(score).toBeLessThan(50)
    expect(feedback).toEqual(['Quase', 'Quase'])
  })

  it('cantar nas pausas tira ponto de ritmo', () => {
    const quiet = new Scorer(melody())
    sing(quiet, (_, ref) => ref)
    const noisy = new Scorer(melody())
    sing(noisy, (_, ref) => ref ?? 67)
    expect(noisy.summary().rhythm).toBeLessThan(quiet.summary().rhythm)
  })

  it('sem microfone (nada ouvido) não pontua', () => {
    const scorer = new Scorer(melody())
    expect(scorer.summary().score).toBeNull()
  })

  it('faixas de acerto do retorno', () => {
    expect(feedbackFor(0.9)).toBe('Perfeito!')
    expect(feedbackFor(0.6)).toBe('Bom')
    expect(feedbackFor(0.3)).toBe('Quase')
    expect(feedbackFor(0.1)).toBeNull()
  })
})
