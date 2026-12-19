import { describe, expect, it } from 'vitest'
import { formatDuration } from './format'

describe('formatDuration', () => {
  it('formata minutos e segundos', () => {
    expect(formatDuration(215)).toBe('3:35')
    expect(formatDuration(59.6)).toBe('1:00')
    expect(formatDuration(0)).toBe('0:00')
  })

  it('inclui horas quando passa de 60 minutos', () => {
    expect(formatDuration(3725)).toBe('1:02:05')
  })

  it('devolve vazio quando a duração é desconhecida ou inválida', () => {
    expect(formatDuration(null)).toBe('')
    expect(formatDuration(-1)).toBe('')
    expect(formatDuration(Number.NaN)).toBe('')
  })
})
