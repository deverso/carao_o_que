import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Lyrics, PlaybackState } from '../api/types'
import { json, stubFetch } from '../test/api'
import { NowPlayingLyrics } from './NowPlayingLyrics'

const ID = 'dQw4w9WgXcQ'

const lyrics: Lyrics = {
  video_id: ID,
  source: 'lrclib',
  synced: true,
  offset_ms: 0,
  lines: [
    { time_ms: 1000, text: 'Primeira' },
    {
      time_ms: 3000,
      text: 'Segunda linha aqui',
      words: [
        { text: 'Segunda', start_ms: 3000, end_ms: 3400 },
        { text: 'linha', start_ms: 3400, end_ms: 3800 },
        { text: 'aqui', start_ms: 3800, end_ms: 4200 },
      ],
    },
    { time_ms: 5000, text: 'Terceira' },
  ],
  raw: null,
  auto_offset_ms: null,
  auto_offset_confidence: null,
}

function playback(patch: Partial<PlaybackState>): PlaybackState {
  return { video_id: ID, position_s: 0, playing: false, offset_ms: 0, live: true, ...patch }
}

function activeText() {
  return document.querySelector('[aria-current="true"]')?.textContent ?? null
}

afterEach(() => vi.unstubAllGlobals())

describe('NowPlayingLyrics', () => {
  it('mostra a letra no ponto do PC, com o offset e a palavra atual', async () => {
    // PC pausado em 2,9 s com offset +500 ms: letra em 3,4 s, na palavra "linha".
    let state = playback({ position_s: 2.9, offset_ms: 500 })
    stubFetch((url) => (url === '/api/playback' ? json(state) : json(lyrics)))
    render(<NowPlayingLyrics pollMs={10} titleFor={() => 'Música do PC'} />)

    expect(await screen.findByText('Música do PC')).toBeInTheDocument()
    await waitFor(() => expect(activeText()).toBe('Segunda linha aqui'))
    const sung = [...document.querySelectorAll('[data-sung="true"]')].map((el) => el.textContent)
    expect(sung).toEqual(['Segunda', 'linha'])

    state = playback({ position_s: 5.5 })
    await waitFor(() => expect(activeText()).toBe('Terceira'))
  })

  it('avisa quando nada está tocando no PC', async () => {
    stubFetch(() => json(playback({ video_id: null, live: false })))
    render(<NowPlayingLyrics pollMs={10} />)
    expect(await screen.findByText(/Nada tocando no PC agora/)).toBeInTheDocument()
  })
})

describe('NowPlayingLyrics — vídeo de karaokê', () => {
  it('avisa que a letra está no telão', async () => {
    stubFetch(() => json(playback({ position_s: 3 })))
    render(<NowPlayingLyrics pollMs={10} isVideo={() => true} />)
    expect(await screen.findByText(/a letra está no telão/)).toBeInTheDocument()
  })
})
