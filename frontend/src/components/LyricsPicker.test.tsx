import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LyricsOptions } from '../api/types'
import { LyricsPicker } from './LyricsPicker'

const ID = '8HVLFySv1yQ'

function options(selected: number): LyricsOptions {
  const base = { artist_name: 'Bruno & Marrone', synced: true }
  return {
    video_id: ID,
    video_duration_s: 199,
    query: 'Bruno & Marrone Boate Azul',
    error: null,
    options: [
      {
        ...base,
        lrclib_id: 2,
        track_name: 'Boate Azul',
        album_name: 'Ao Vivo',
        duration_s: 200,
        preview: 'Doente de amor',
        delta_s: 1,
        best: true,
        selected: selected === 2,
      },
      {
        ...base,
        lrclib_id: 1,
        track_name: 'Pout-pourri',
        album_name: 'Acústico',
        duration_s: 340,
        preview: null,
        delta_s: 141,
        best: false,
        selected: selected === 1,
      },
    ],
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('LyricsPicker', () => {
  it('aguarda os metadados antes de buscar', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<LyricsPicker videoId={ID} ready={false} onChosen={() => {}} />)
    expect(screen.getByText(/Lendo dados do vídeo/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('destaca a melhor escolha e troca a letra', async () => {
    let selected = 1
    const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        selected = Number(path.split('/').pop())
        return new Response('{}')
      }
      return new Response(JSON.stringify(options(selected)))
    })
    vi.stubGlobal('fetch', fetchMock)
    const onChosen = vi.fn()
    render(<LyricsPicker videoId={ID} ready onChosen={onChosen} />)

    const list = await screen.findByRole('list', { name: 'Letras disponíveis' })
    const [best, pout] = within(list).getAllByRole('listitem')
    expect(within(best!).getByText('Melhor escolha')).toBeInTheDocument()
    expect(within(best!).getByText(/±1 s/)).toBeInTheDocument()
    expect(within(pout!).queryByText('Melhor escolha')).toBeNull()
    expect(within(pout!).getByText('Em uso')).toBeInTheDocument()
    expect(screen.getByText(/vídeo tem 3:19/)).toBeInTheDocument()

    fireEvent.click(within(best!).getByRole('button', { name: 'Usar esta' }))
    await waitFor(() => expect(onChosen).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/tracks/${ID}/lyrics/lrclib/2`,
      expect.objectContaining({ method: 'PUT' }),
    )
    await waitFor(() =>
      expect(within(screen.getAllByRole('listitem')[0]!).getByText('Em uso')).toBeInTheDocument(),
    )
  })
})
