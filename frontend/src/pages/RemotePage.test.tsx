import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SearchResult, TrackStatus } from '../api/types'
import { FakeQueue, json, stubFetch } from '../test/api'
import { ParticipantContext } from '../participant/context'
import RemotePage from './RemotePage'

function result(id: string, title: string, duration_s = 215): SearchResult {
  return {
    video_id: id,
    title,
    channel: 'Canal Teste',
    duration_s,
    thumbnail_url: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    cached: false,
  }
}

function track(id: string, patch: Partial<TrackStatus>): TrackStatus {
  return {
    video_id: id,
    status: 'queued',
    progress: null,
    message: null,
    error: null,
    cached: false,
    metadata: null,
    audio_url: null,
    cover_url: null,
    ...patch,
  }
}

/** Resposta do /api/search: aqui todos os resultados vêm do YouTube. */
function found(query: string, youtube: SearchResult[]) {
  return { query, cached: [], youtube, youtube_error: null }
}

const EVIDENCIAS = result('aaaaaaaaaaa', 'Chitãozinho & Xororó - Evidências')
const ECOS = result('bbbbbbbbbbb', 'Evidências (Ao Vivo)', 301)

function renderPage() {
  return render(<RemotePage debounceMs={0} pollMs={10} />)
}

function type(text: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Nome da música' }), {
    target: { value: text },
  })
}

/** Deixa os timers (debounce, polling) rodarem dentro do act do React. */
async function settle(ms = 30) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

type Handler = Parameters<typeof stubFetch>[0]

/** Backend falso: as rotas da fila vão para `queue`, o resto para `handler`. */
function stubBackend(handler: Handler, queue = new FakeQueue()) {
  return stubFetch((url, init) => queue.handle(url, init) ?? handler(url, init))
}

function searchCalls(mock: ReturnType<typeof stubFetch>) {
  return mock.mock.calls.filter(([url]) => String(url).startsWith('/api/search'))
}

afterEach(() => vi.unstubAllGlobals())

describe('RemotePage — busca', () => {
  it('explica o que fazer e não busca com menos de 2 letras', async () => {
    const fetchMock = stubBackend(() => json(found('', [])))
    renderPage()

    expect(screen.getByText(/Copie o nome da música no SoundCloud/)).toBeInTheDocument()
    type('e')
    await settle()
    expect(searchCalls(fetchMock)).toHaveLength(0)
    expect(screen.getByText(/Digite pelo menos 2 letras/)).toBeInTheDocument()
  })

  it('lista músicas parecidas com o que foi digitado', async () => {
    const fetchMock = stubBackend(() => json(found('evidências', [EVIDENCIAS, ECOS])))
    renderPage()

    type('  evidências ')

    expect(await screen.findByText(EVIDENCIAS.title)).toBeInTheDocument()
    expect(screen.getByText(ECOS.title)).toBeInTheDocument()
    expect(screen.getByText('Canal Teste · 3:35')).toBeInTheDocument()
    expect(screen.getByText('Canal Teste · 5:01')).toBeInTheDocument()
    expect(searchCalls(fetchMock)[0]?.[0]).toBe('/api/search?q=evid%C3%AAncias')
  })

  it('avisa quando nada é encontrado', async () => {
    stubBackend(() => json(found('zzzz', [])))
    renderPage()

    type('zzzz')

    expect(await screen.findByText(/Nenhuma música encontrada para “zzzz”/)).toBeInTheDocument()
  })

  it('mostra o erro da busca e permite tentar de novo', async () => {
    let calls = 0
    stubBackend(() => {
      calls += 1 // só a busca chega aqui; a fila vai para o FakeQueue
      return calls === 1
        ? json({ detail: 'não consegui buscar no YouTube' }, 502)
        : json(found('evidências', [EVIDENCIAS]))
    })
    renderPage()

    type('evidências')
    expect(await screen.findByRole('alert')).toHaveTextContent('não consegui buscar no YouTube')

    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText(EVIDENCIAS.title)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('ignora a resposta de uma busca antiga que chega atrasada', async () => {
    let releaseOld: (response: Response) => void = () => {}
    stubBackend((url) => {
      if (url.endsWith('q=ev')) {
        return new Promise<Response>((resolve) => (releaseOld = resolve)) as unknown as Response
      }
      return json(found('evid', [EVIDENCIAS]))
    })
    renderPage()

    type('ev')
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    type('evid')
    expect(await screen.findByText(EVIDENCIAS.title)).toBeInTheDocument()

    releaseOld(json(found('ev', [ECOS])))
    await settle()

    expect(screen.getByText(EVIDENCIAS.title)).toBeInTheDocument()
    expect(screen.queryByText(ECOS.title)).toBeNull()
  })

  it('limpa o texto pelo botão ✕', async () => {
    stubBackend(() => json(found('evidências', [EVIDENCIAS])))
    renderPage()

    type('evidências')
    await screen.findByText(EVIDENCIAS.title)
    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }))

    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(screen.getByText(/Digite pelo menos 2 letras/)).toBeInTheDocument()
  })
})

describe('RemotePage — adicionar música', () => {
  it('guarda na fila quem pediu a música (perfil deste celular)', async () => {
    const fetchMock = stubBackend(() => json(found('evidências', [EVIDENCIAS])))
    render(
      <ParticipantContext.Provider
        value={{ id: 'abcdefabcdef', name: 'Ana', created_at: 0, updated_at: 0, photo_url: null }}
      >
        <RemotePage debounceMs={0} pollMs={10} />
      </ParticipantContext.Provider>,
    )
    type('evidências')
    fireEvent.click(await screen.findByRole('button', { name: /Evidências.*Adicionar/ }))
    await settle()
    const addCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/queue' && init?.method === 'POST',
    )!
    expect(JSON.parse(String(addCall[1]!.body))).toEqual({
      url: `https://www.youtube.com/watch?v=${EVIDENCIAS.video_id}`,
      participant_id: 'abcdefabcdef',
    })
  })

  it('põe a música na fila compartilhada e acompanha o preparo até ficar pronta', async () => {
    const queue = new FakeQueue()
    let status: TrackStatus | null = null
    queue.track = () => status
    const fetchMock = stubBackend(() => json(found('evidências', [EVIDENCIAS])), queue)
    renderPage()

    type('evidências')
    status = track(EVIDENCIAS.video_id, { status: 'downloading', progress: 0.5 })
    fireEvent.click(await screen.findByRole('button', { name: /Evidências.*Adicionar/ }))

    const addCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/queue' && init?.method === 'POST',
    )!
    expect(JSON.parse(String(addCall[1]!.body))).toEqual({
      url: `https://www.youtube.com/watch?v=${EVIDENCIAS.video_id}`,
    })

    const fila = await screen.findByRole('region', { name: 'Fila de músicas' })
    expect(await within(fila).findByText('Baixando o áudio… 50%')).toBeInTheDocument()
    expect(within(fila).getByText(EVIDENCIAS.title)).toBeInTheDocument()
    status = track(EVIDENCIAS.video_id, { status: 'ready', progress: 1 })
    expect(await within(fila).findByText('Pronta para cantar ✓')).toBeInTheDocument()
    // Já está na fila: não dá para adicionar duas vezes.
    expect(screen.getByRole('button', { name: /Evidências.*Na fila/ })).toBeDisabled()
  })

  it('mostra a fila do backend ao abrir (músicas do PC ou de outro celular)', async () => {
    const queue = new FakeQueue()
    queue.items = [{ video_id: 'ccccccccccc', url: 'u', added_at: 0, track: null }]
    queue.track = (id) =>
      track(id, {
        status: 'ready',
        metadata: {
          video_id: id,
          title: 'Música do PC',
          artist: null,
          track: null,
          channel: null,
          duration_s: 200,
          source_url: '',
        },
      })
    stubBackend(() => json(found('', [])), queue)
    renderPage()

    const fila = await screen.findByRole('region', { name: 'Fila de músicas' })
    expect(await within(fila).findByText('Música do PC')).toBeInTheDocument()
    expect(within(fila).getByText('Pronta para cantar ✓')).toBeInTheDocument()
  })

  it('mostra o erro do servidor e deixa tentar de novo', async () => {
    const queue = new FakeQueue()
    let attempts = 0
    queue.onAdd = () => {
      attempts += 1
      return attempts === 1 ? json({ detail: 'vídeo longo demais' }, 422) : null
    }
    queue.track = (id) => track(id, { status: 'ready', progress: 1, cached: true })
    stubBackend(() => json(found('evidências', [EVIDENCIAS])), queue)
    renderPage()

    type('evidências')
    fireEvent.click(await screen.findByRole('button', { name: /Evidências.*Adicionar/ }))

    expect(await screen.findByText('vídeo longo demais')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Pronta para cantar ✓')).toBeInTheDocument()
    expect(screen.queryByText('vídeo longo demais')).toBeNull()
  })

  it('deixa tentar de novo quando o preparo falha', async () => {
    const queue = new FakeQueue()
    queue.items = [{ video_id: EVIDENCIAS.video_id, url: 'u', added_at: 0, track: null }]
    queue.track = (id) => track(id, { status: 'error', error: 'HTTP 403' })
    const fetchMock = stubBackend(() => json(found('', [])), queue)
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Tentar de novo' }))
    await settle()
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/queue/${EVIDENCIAS.video_id}/retry`,
      expect.objectContaining({ method: 'POST' }),
    )
  })
})

describe('RemotePage — letra', () => {
  it('deixa escolher a letra pelo celular e fecha a lista depois', async () => {
    const id = 'ccccccccccc'
    const queue = new FakeQueue()
    queue.items = [{ video_id: id, url: 'u', added_at: 0, track: null }]
    queue.track = (videoId) =>
      track(videoId, {
        status: 'ready',
        metadata: {
          video_id: videoId,
          title: 'Música do PC',
          artist: 'Artista',
          track: null,
          channel: null,
          duration_s: 200,
          source_url: '',
        },
      })
    const option = {
      lrclib_id: 7,
      track_name: 'Música do PC',
      artist_name: 'Artista',
      album_name: null,
      duration_s: 201,
      synced: true,
      preview: 'Primeira linha',
      delta_s: 1,
      best: true,
      selected: false,
    }
    const fetchMock = stubBackend((url, init) => {
      if (url === `/api/tracks/${id}/lyrics/options`) {
        return json({ video_id: id, video_duration_s: 200, query: 'q', options: [option] })
      }
      if (url === `/api/tracks/${id}/lyrics/lrclib/7` && init?.method === 'PUT') return json({})
      return json(found('', []))
    }, queue)
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Trocar letra' }))
    expect(await screen.findByText('Melhor escolha')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Usar esta' }))

    await waitFor(() => expect(screen.queryByText('Melhor escolha')).toBeNull())
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/tracks/${id}/lyrics/lrclib/7`,
      expect.objectContaining({ method: 'PUT' }),
    )
    expect(screen.getByRole('button', { name: 'Trocar letra' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })
})

describe('RemotePage — modos', () => {
  it('troca entre escolher música e ver a letra atual', async () => {
    stubBackend((url) =>
      url === '/api/playback'
        ? json({ video_id: null, position_s: 0, playing: false, offset_ms: 0, live: false })
        : json(found('', [])),
    )
    renderPage()

    expect(screen.getByRole('button', { name: 'Escolher música' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Ver letra atual' }))
    expect(await screen.findByText(/Nada tocando no PC agora/)).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Escolher música' }))
    expect(screen.getByRole('searchbox', { name: 'Nome da música' })).toBeInTheDocument()
  })
})
