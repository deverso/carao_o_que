import { describe, expect, it } from 'vitest'
import { looksLikeUrl } from './search'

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
