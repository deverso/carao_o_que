// DEBUG TEMPORÁRIO: remover junto com a pasta src/debug.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LyricsDebug } from './LyricsDebug'

const info = {
  query_artist: 'Bruno & Marrone',
  query_title: 'Boate Azul',
  video_duration_s: 199,
  source: 'lrclib',
  used: {
    lrclib_id: 1,
    track_name: 'Pout-pourri',
    artist_name: 'B&M',
    album_name: 'Ao Vivo',
    duration_s: 340,
    synced: true,
  },
  candidates: [
    {
      lrclib_id: 2,
      track_name: 'Boate Azul',
      artist_name: 'B&M',
      album_name: 'Estúdio',
      duration_s: 198,
      synced: true,
      preview: 'Doente de amor',
    },
    {
      lrclib_id: 1,
      track_name: 'Pout-pourri',
      artist_name: 'B&M',
      album_name: 'Ao Vivo',
      duration_s: 340,
      synced: true,
      preview: null,
    },
  ],
  error: null,
}

afterEach(() => vi.unstubAllGlobals())

describe('LyricsDebug', () => {
  it('mostra a letra usada, os candidatos e troca de letra', async () => {
    const fetchMock = vi.fn(
      async (_path: string, init?: RequestInit) =>
        new Response(JSON.stringify(init?.method === 'PUT' ? {} : info)),
    )
    vi.stubGlobal('fetch', fetchMock)
    const onChanged = vi.fn()
    render(<LyricsDebug videoId="8HVLFySv1yQ" onChanged={onChanged} />)

    expect(await screen.findByText(/#1 B&M · Pout-pourri · Ao Vivo \(5:40\)/)).toBeInTheDocument()
    expect(screen.getByText('Doente de amor')).toBeInTheDocument()
    expect(screen.getByText('em uso')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'usar' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/debug/tracks/8HVLFySv1yQ/lyrics/lrclib/2',
      expect.objectContaining({ method: 'PUT' }),
    )
  })
})
