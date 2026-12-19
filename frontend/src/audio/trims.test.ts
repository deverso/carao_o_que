import { beforeEach, describe, expect, it } from 'vitest'
import { loadTrims, NO_TRIMS, saveTrims, TRIM_LIMIT_DB } from './trims'

describe('ajuste fino por música', () => {
  beforeEach(() => localStorage.clear())

  it('guarda separado para cada música', () => {
    saveTrims('aaaaaaaaaaa', { instrumentalDb: -3, micDb: 2 })
    expect(loadTrims('aaaaaaaaaaa')).toEqual({ instrumentalDb: -3, micDb: 2 })
    expect(loadTrims('bbbbbbbbbbb')).toEqual(NO_TRIMS)
  })

  it('zerar apaga, e valores fora do limite são cortados', () => {
    saveTrims('aaaaaaaaaaa', { instrumentalDb: -3, micDb: 2 })
    saveTrims('aaaaaaaaaaa', NO_TRIMS)
    expect(localStorage.length).toBe(0)
    localStorage.setItem('cara-o-que:trim:x', JSON.stringify({ instrumentalDb: 99, micDb: 'a' }))
    expect(loadTrims('x')).toEqual({ instrumentalDb: TRIM_LIMIT_DB, micDb: 0 })
  })
})
