import { describe, expect, it } from 'vitest'
import { fillAt, paintFill, timedWords } from './wipe'

describe('wipe', () => {
  it('usa os tempos do alinhamento quando existem', () => {
    const line = {
      time_ms: 1000,
      text: 'a b',
      words: [
        { text: 'a', start_ms: 1000, end_ms: 1200 },
        { text: 'b', start_ms: 1300, end_ms: 1900 },
      ],
    }
    expect(timedWords(line, 5000)).toEqual([
      { text: 'a', start: 1000, end: 1200 },
      { text: 'b', start: 1300, end: 1900 },
    ])
  })

  it('a linha termina quando a próxima começa, mesmo se a última palavra passar', () => {
    const line = {
      time_ms: 1000,
      text: 'a b',
      words: [
        { text: 'a', start_ms: 1000, end_ms: 1500 },
        { text: 'b', start_ms: 1500, end_ms: 4000 },
      ],
    }
    expect(timedWords(line, 3000).at(-1)).toEqual({ text: 'b', start: 1500, end: 3000 })
  })

  it('sem alinhamento, divide a linha pelo tamanho das palavras', () => {
    expect(timedWords({ time_ms: 0, text: 'ab abcd  ab' }, 800)).toEqual([
      { text: 'ab', start: 0, end: 200 },
      { text: 'abcd', start: 200, end: 600 },
      { text: 'ab', start: 600, end: 800 },
    ])
  })

  it('preenche de 0 a 1 ao longo da palavra', () => {
    expect(fillAt(900, 1000, 2000)).toBe(0)
    expect(fillAt(1250, 1000, 2000)).toBe(0.25)
    expect(fillAt(2500, 1000, 2000)).toBe(1)
  })

  it('pinta os elementos direto no DOM', () => {
    const root = document.createElement('div')
    root.innerHTML = '<span data-start="0" data-end="1000"></span>'
    paintFill(root, 500)
    expect(root.querySelector('span')!.style.getPropertyValue('--fill')).toBe('0.5000')
  })
})
