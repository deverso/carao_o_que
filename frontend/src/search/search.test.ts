import { describe, expect, it } from 'vitest'
import { formatDuration, looksLikeUrl } from './search'

describe('looksLikeUrl', () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'youtu.be/dQw4w9WgXcQ',
    'www.youtube.com/watch?v=x',
    'm.youtube.com/shorts/x',
    'https://vimeo.com/1',
  ])('trata %s como URL', (value) => expect(looksLikeUrl(value)).toBe(true))

  it.each(['evidências', 'youtube rewind', 'Rick Astley never gonna'])(
    'trata %s como busca',
    (value) => expect(looksLikeUrl(value)).toBe(false),
  )
})

describe('formatDuration', () => {
  it('formata minutos e horas', () => {
    expect(formatDuration(245)).toBe('4:05')
    expect(formatDuration(3725)).toBe('1:02:05')
    expect(formatDuration(null)).toBeNull()
  })
})
