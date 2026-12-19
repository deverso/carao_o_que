import { describe, expect, it } from 'vitest'
import type { LyricLine } from '../api/types'
import { findActiveIndex, findActiveWord, loadOffset, lyricTime, saveOffset } from './sync'

const lines: LyricLine[] = [
  { time_ms: 1000, text: 'a' },
  { time_ms: 2500, text: 'b' },
  { time_ms: 2500, text: 'b2' },
  { time_ms: 6000, text: 'c' },
]

describe('findActiveIndex', () => {
  it('retorna -1 antes da primeira linha', () => {
    expect(findActiveIndex(lines, 0)).toBe(-1)
    expect(findActiveIndex(lines, 999)).toBe(-1)
    expect(findActiveIndex([], 5000)).toBe(-1)
  })

  it('acha a última linha cujo tempo já passou', () => {
    expect(findActiveIndex(lines, 1000)).toBe(0)
    expect(findActiveIndex(lines, 2499)).toBe(0)
    expect(findActiveIndex(lines, 2500)).toBe(2)
    expect(findActiveIndex(lines, 5999)).toBe(2)
    expect(findActiveIndex(lines, 600000)).toBe(3)
  })
})

describe('offset', () => {
  it('positivo adianta a letra, negativo atrasa', () => {
    expect(lyricTime(2, 0)).toBe(2000)
    expect(findActiveIndex(lines, lyricTime(2.3, 250))).toBe(2)
    expect(findActiveIndex(lines, lyricTime(2.6, -250))).toBe(0)
  })

  it('persiste por vídeo e remove quando zera', () => {
    localStorage.clear()
    saveOffset('a', 500)
    saveOffset('b', -250)
    expect(loadOffset('a')).toBe(500)
    expect(loadOffset('b')).toBe(-250)
    expect(loadOffset('c')).toBe(0)
    saveOffset('a', 0)
    expect(localStorage.getItem('karaoke.lyricsOffset.v1')).toBe('{"b":-250}')
  })
})

describe('findActiveWord', () => {
  const words = [
    { text: 'a', start_ms: 100, end_ms: 200 },
    { text: 'b', start_ms: 200, end_ms: 400 },
  ]
  it('acha a última palavra que já começou', () => {
    expect(findActiveWord(words, 50)).toBe(-1)
    expect(findActiveWord(words, 150)).toBe(0)
    expect(findActiveWord(words, 200)).toBe(1)
    expect(findActiveWord(words, 9999)).toBe(1)
    expect(findActiveWord(null, 100)).toBe(-1)
  })
})
