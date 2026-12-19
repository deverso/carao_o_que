import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SearchResult, TrackStatus } from '../api/types'
import { json, stubFetch } from '../test/api'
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

function searchCalls(mock: ReturnType<typeof stubFetch>) {
  return mock.mock.calls.filter(([url]) => String(url).startsWith('/api/search'))
}

afterEach(() => vi.unstubAllGlobals())

describe('RemotePage — busca', () => {
  it('explica o que fazer e não busca com menos de 2 letras', async () => {
    const fetchMock = stubFetch(() => json(found('', [])))
    renderPage()

    expect(screen.getByText(/Copie o nome da música no SoundCloud/)).toBeInTheDocument()
    type('e')
    await settle()
    expect(searchCalls(fetchMock)).toHaveLength(0)
    expect(screen.getByText(/Digite pelo menos 2 letras/)).toBeInTheDocument()
  })

  it('lista músicas parecidas com o que foi digitado', async () => {
    const fetchMock = stubFetch(() => json(found('evidências', [EVIDENCIAS, ECOS])))
    renderPage()

    type('  evidências ')

    expect(await screen.findByText(EVIDENCIAS.title)).toBeInTheDocument()
    expect(screen.getByText(ECOS.title)).toBeInTheDocument()
    expect(screen.getByText('Canal Teste · 3:35')).toBeInTheDocument()
    expect(screen.getByText('Canal Teste · 5:01')).toBeInTheDocument()
    expect(searchCalls(fetchMock)[0]?.[0]).toBe('/api/search?q=evid%C3%AAncias')
  })

  it('avisa quando nada é encontrado', async () => {
    stubFetch(() => json(found('zzzz', [])))
    renderPage()

    type('zzzz')

    expect(await screen.findByText(/Nenhuma música encontrada para “zzzz”/)).toBeInTheDocument()
  })

  it('mostra o erro da busca e permite tentar de novo', async () => {
    let calls = 0
    stubFetch(() => {
      calls += 1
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
    stubFetch((url) => {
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
    stubFetch(() => json(found('evidências', [EVIDENCIAS])))
    renderPage()

    type('evidências')
    await screen.findByText(EVIDENCIAS.title)
    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }))

    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(screen.getByText(/Digite pelo menos 2 letras/)).toBeInTheDocument()
  })
})

describe('RemotePage — adicionar música', () => {
  it('envia a URL do YouTube e acompanha o preparo até ficar pronta', async () => {
    let polls = 0
    const fetchMock = stubFetch((url) => {
      if (url.startsWith('/api/search')) return json(found('evidências', [EVIDENCIAS]))
      if (url === '/api/tracks/process') {
        return json(track(EVIDENCIAS.video_id, { status: 'queued' }), 202)
      }
      polls += 1
      return json(
        polls === 1
          ? track(EVIDENCIAS.video_id, { status: 'downloading', progress: 0.5 })
          : track(EVIDENCIAS.video_id, { status: 'ready', progress: 1 }),
      )
    })
    renderPage()

    type('evidências')
    fireEvent.click(await screen.findByRole('button', { name: /Evidências.*Adicionar/ }))

    const processCall = fetchMock.mock.calls.find(([url]) => url === '/api/tracks/process')!
    expect(processCall[1]).toMatchObject({ method: 'POST' })
    expect(JSON.parse(String(processCall[1]!.body))).toEqual({
      url: `https://www.youtube.com/watch?v=${EVIDENCIAS.video_id}`,
    })

    expect(await screen.findByText('Baixando o áudio… 50%')).toBeInTheDocument()
    expect(await screen.findByText('Pronta para cantar ✓')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/tracks/${EVIDENCIAS.video_id}/status`,
      expect.anything(),
    )
    // Já está na lista: não dá para adicionar duas vezes.
    expect(screen.getByRole('button', { name: /Evidências.*Adicionada/ })).toBeDisabled()
  })

  it('mostra o erro do servidor e deixa tentar de novo', async () => {
    let attempts = 0
    stubFetch((url) => {
      if (url.startsWith('/api/search')) return json(found('evidências', [EVIDENCIAS]))
      attempts += 1
      return attempts === 1
        ? json({ detail: 'vídeo longo demais' }, 422)
        : json(track(EVIDENCIAS.video_id, { status: 'ready', progress: 1, cached: true }))
    })
    renderPage()

    type('evidências')
    fireEvent.click(await screen.findByRole('button', { name: /Evidências.*Adicionar/ }))

    expect(await screen.findByText('vídeo longo demais')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Pronta para cantar ✓')).toBeInTheDocument()
  })

  it('avisa quando o servidor perdeu a música durante o preparo', async () => {
    stubFetch((url) => {
      if (url.startsWith('/api/search')) return json(found('evidências', [EVIDENCIAS]))
      if (url === '/api/tracks/process') return json(track(EVIDENCIAS.video_id, {}), 202)
      return json({ detail: 'faixa não encontrada' }, 404)
    })
    renderPage()

    type('evidências')
    fireEvent.click(await screen.findByRole('button', { name: /Evidências.*Adicionar/ }))

    expect(await screen.findByText(/O servidor perdeu essa música/)).toBeInTheDocument()
  })
})
