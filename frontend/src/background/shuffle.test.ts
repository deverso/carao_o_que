import { describe, expect, it } from 'vitest'
import { nextRound, shuffled } from './shuffle'

describe('shuffled', () => {
  it('mantém todos os itens, sem repetir nem perder', () => {
    const items = ['a', 'b', 'c', 'd', 'e']
    for (let k = 0; k < 20; k++) expect([...shuffled(items)].sort()).toEqual(items)
  })

  it('a ordem vem do sorteio', () => {
    expect(shuffled(['a', 'b', 'c'], () => 0)).toEqual(['b', 'c', 'a'])
    expect(shuffled([])).toEqual([])
  })
})

describe('nextRound', () => {
  it('traz todos menos o que acabou de tocar', () => {
    for (let k = 0; k < 20; k++)
      expect([...nextRound(['a', 'b', 'c'], 'b')].sort()).toEqual(['a', 'c'])
    expect([...nextRound(['a', 'b'], null)].sort()).toEqual(['a', 'b'])
  })

  it('com um vídeo só, ele volta', () => {
    expect(nextRound(['a'], 'a')).toEqual(['a'])
  })
})
