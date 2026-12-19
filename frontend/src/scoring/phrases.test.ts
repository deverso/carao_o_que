import { describe, expect, it } from 'vitest'
import { NO_SCORE_PHRASES, pickPhrase } from './phrases'

describe('frases sem nota', () => {
  it('inclui a frase do Danilo e sorteia da lista', () => {
    expect(NO_SCORE_PHRASES[0]).toMatch(/digna de estádio lotado/)
    expect(pickPhrase(null, () => 0)).toBe(NO_SCORE_PHRASES[0])
    expect(pickPhrase(null, () => 0.999)).toBe(NO_SCORE_PHRASES.at(-1))
  })

  it('não repete a anterior', () => {
    expect(pickPhrase(NO_SCORE_PHRASES[0]!, () => 0)).toBe(NO_SCORE_PHRASES[1])
  })
})
