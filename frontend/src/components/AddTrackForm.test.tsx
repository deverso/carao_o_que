import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SearchResponse, SearchResult } from '../api/types'
import { AddTrackForm, SEARCH_DEBOUNCE_MS } from './AddTrackForm'

const json = (body: unknown) => new Response(JSON.stringify(body))

function result(id: string, title: string, cached = false): SearchResult {
  return {
    video_id: id,
    title,
    channel: 'Canal',
    duration_s: 245,
    thumbnail_url: cached ? `/api/tracks/${id}/cover` : `https://i.ytimg.com/vi/${id}/mq.jpg`,
    cached,
  }
}

function response(query: string, extra: Partial<SearchResponse> = {}): SearchResponse {
  return { query, cached: [], youtube: [], youtube_error: null, ...extra }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function setup(handler: (query: string) => SearchResponse) {
  const fetchMock = vi.fn(async (path: string) => {
    const q = new URL(path, 'http://x').searchParams.get('q') ?? ''
    return json(handler(q))
  })
  vi.stubGlobal('fetch', fetchMock)
  const onAdd = vi.fn(async () => {})
  render(<AddTrackForm onAdd={onAdd} />)
  const input = screen.getByRole('combobox')
  return { fetchMock, onAdd, input }
}

describe('AddTrackForm', () => {
  it('busca com debounce e mostra cache antes do YouTube', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fetchMock, onAdd, input } = setup((q) =>
      response(q, {
        cached: [result('aaaaaaaaaaa', 'Evidências (já baixada)', true)],
        youtube: [result('bbbbbbbbbbb', 'Evidências ao vivo')],
      }),
    )

    fireEvent.change(input, { target: { value: 'ev' } })
    fireEvent.change(input, { target: { value: 'evid' } })
    fireEvent.change(input, { target: { value: 'evidencias' } })
    expect(fetchMock).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS + 10))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/search?q=evidencias')

    const list = await screen.findByRole('listbox', { name: 'Resultados da busca' })
    const options = within(list).getAllByRole('option')
    expect(options).toHaveLength(2)
    expect(options[0]).toHaveTextContent('Evidências (já baixada)')
    expect(options[0]).toHaveTextContent('Em cache')
    expect(options[1]).toHaveTextContent('4:05')
    expect(within(list).getByText('Já processadas')).toBeInTheDocument()

    fireEvent.mouseDown(options[1]!)
    await act(async () => {})
    expect(onAdd).toHaveBeenCalledWith('https://www.youtube.com/watch?v=bbbbbbbbbbb')
    expect(input).toHaveValue('')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('escolhe pelo teclado', async () => {
    const { onAdd, input } = setup((q) =>
      response(q, { youtube: [result('aaaaaaaaaaa', 'Um'), result('bbbbbbbbbbb', 'Dois')] }),
    )
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'musica' } })
    await screen.findAllByRole('option')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
    fireEvent.submit(input.closest('form')!)
    await act(async () => {})
    expect(onAdd).toHaveBeenCalledWith('https://www.youtube.com/watch?v=bbbbbbbbbbb')
  })

  it('ao focar o campo vazio lista as músicas em cache', async () => {
    const { fetchMock, input } = setup((q) =>
      response(q, { cached: [result('aaaaaaaaaaa', 'Já processada', true)] }),
    )
    fireEvent.focus(input)
    expect(await screen.findByRole('option')).toHaveTextContent('Já processada')
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/search?q=')
  })

  it('URL colada não busca e entra direto', async () => {
    const { fetchMock, onAdd, input } = setup((q) => response(q))
    fireEvent.change(input, { target: { value: 'https://youtu.be/dQw4w9WgXcQ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
    await act(async () => {})
    expect(onAdd).toHaveBeenCalledWith('https://youtu.be/dQw4w9WgXcQ')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('mostra o aviso quando o YouTube falha', async () => {
    const { input } = setup((q) =>
      response(q, { youtube_error: 'não foi possível buscar no YouTube agora' }),
    )
    fireEvent.change(input, { target: { value: 'qualquer' } })
    expect(await screen.findByText('não foi possível buscar no YouTube agora')).toBeInTheDocument()
  })
})
