import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import type { HealthResponse, NetworkInfo, TrackStatus } from './api/types'
import { FakeQueue } from './test/api'

const health: HealthResponse = {
  status: 'degraded',
  version: '0.1.0',
  yt_dlp: { available: true, version: '2026.12.12', path: null, detail: null },
  ffmpeg: { available: true, version: '7.1', path: 'C:/ffmpeg/bin/ffmpeg.exe', detail: null },
  separation: {
    demucs_available: false,
    torch_available: false,
    device: null,
    gpu_name: null,
    detail: 'PyTorch não instalado',
  },
  cache_dir: 'data/cache',
}

const network: NetworkInfo = { lan_ip: '192.168.0.10' }

const ID = 'dQw4w9WgXcQ'

function status(s: TrackStatus['status'], extra: Partial<TrackStatus> = {}): TrackStatus {
  return {
    video_id: ID,
    status: s,
    progress: null,
    message: null,
    error: null,
    cached: false,
    metadata: {
      video_id: ID,
      title: 'Rick Astley - Never Gonna Give You Up',
      artist: null,
      track: null,
      channel: 'Rick Astley',
      duration_s: 212,
      source_url: '',
    },
    audio_url: null,
    cover_url: null,
    ...extra,
  }
}

const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init)

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('App', () => {
  it('mostra o status das dependências quando o backend responde', async () => {
    // Cada chamada devolve uma Response nova: o corpo só pode ser lido uma vez.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => (path === '/api/network' ? json(network) : json(health))),
    )
    render(<App />)
    expect(await screen.findByText(/funcionando com pendências/)).toBeInTheDocument()
    expect(screen.getByText(/PyTorch não instalado/)).toBeInTheDocument()
    expect(screen.getByText(/fila está vazia/)).toBeInTheDocument()
  })

  it('mostra erro quando o backend está fora do ar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        if (path === '/api/network') return json(network)
        throw new TypeError('Failed to fetch')
      }),
    )
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch')
  })

  it('adiciona uma URL, acompanha o status e libera a pré-escuta', async () => {
    let current = status('queued')
    const queue = new FakeQueue()
    queue.track = () => current
    const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/health') return json(health)
      if (path === '/api/network') return json(network)
      const fromQueue = queue.handle(path, init)
      if (fromQueue) return fromQueue
      throw new Error(`rota inesperada ${path}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ shouldAdvanceTime: true })

    render(<App />)
    fireEvent.change(screen.getByLabelText(/URL do YouTube/), {
      target: { value: `https://youtu.be/${ID}` },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))

    const list = await screen.findByRole('list', { name: 'Fila de músicas' })
    expect(await within(list).findByText(/Na fila/)).toBeInTheDocument()
    // A letra é escolhida sozinha (pela voz); a lista só abre se a pessoa pedir.
    expect(within(list).getByRole('button', { name: 'Trocar letra' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )

    current = status('downloading', { progress: 0.42 })
    await act(() => vi.advanceTimersByTimeAsync(2100))
    expect(await within(list).findByText(/Baixando 42%/)).toBeInTheDocument()

    current = status('ready', {
      progress: 1,
      audio_url: `/api/tracks/${ID}/audio`,
      cover_url: `/api/tracks/${ID}/cover`,
    })
    await act(() => vi.advanceTimersByTimeAsync(2100))
    expect(await within(list).findByText('Pronta')).toBeInTheDocument()

    fireEvent.click(within(list).getByRole('button', { name: 'Ouvir' }))
    const audio = document.querySelector('audio')
    expect(audio?.getAttribute('src')).toBe(`/api/tracks/${ID}/audio`)

    // A fila mora no backend (compartilhada com os celulares), não no navegador.
    expect(queue.items.map((item) => item.video_id)).toEqual([ID])
    expect(localStorage.getItem('karaoke.queue.v1')).toBeNull()
  })

  it('leva a fila antiga do navegador para o backend', async () => {
    localStorage.setItem(
      'karaoke.queue.v1',
      JSON.stringify([{ videoId: ID, url: `https://youtu.be/${ID}`, track: null }]),
    )
    const queue = new FakeQueue()
    queue.track = () => status('ready')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init?: RequestInit) => {
        if (path === '/health') return json(health)
        if (path === '/api/network') return json(network)
        return queue.handle(path, init) ?? json({ detail: 'rota inesperada' }, { status: 404 })
      }),
    )
    render(<App />)
    const list = await screen.findByRole('list', { name: 'Fila de músicas' })
    expect(await within(list).findByText('Pronta')).toBeInTheDocument()
    expect(queue.items.map((item) => item.url)).toEqual([`https://youtu.be/${ID}`])
    expect(localStorage.getItem('karaoke.queue.v1')).toBeNull()
  })

  it('mostra o erro do backend para URL inválida', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        if (path === '/health') return json(health)
        if (path === '/api/network') return json(network)
        return json({ detail: 'não é uma URL do YouTube' }, { status: 422 })
      }),
    )
    render(<App />)
    fireEvent.change(screen.getByLabelText(/URL do YouTube/), {
      target: { value: 'https://vimeo.com/1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
    expect(await screen.findByText('não é uma URL do YouTube')).toBeInTheDocument()
  })
})

describe('anúncio da próxima música', () => {
  const NEXT = 'NEXTvideo01'

  function setup() {
    const queue = new FakeQueue()
    queue.items = [
      { video_id: ID, url: `https://youtu.be/${ID}`, added_at: 0, track: null },
      {
        video_id: NEXT,
        url: `https://youtu.be/${NEXT}`,
        added_at: 1,
        participant_id: 'p1',
        track: null,
      },
    ]
    queue.track = (videoId) =>
      status('ready', {
        video_id: videoId,
        audio_url: `/api/tracks/${videoId}/audio`,
        metadata: {
          ...status('ready').metadata!,
          video_id: videoId,
          track: videoId === NEXT ? 'Evidências' : 'Never Gonna Give You Up',
        },
      })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init?: RequestInit) => {
        if (path === '/health') return json(health)
        if (path === '/api/network') return json(network)
        if (path === '/api/participants/p1')
          return json({ id: 'p1', name: 'Ana', created_at: 0, updated_at: 0, photo_url: null })
        return queue.handle(path, init) ?? json({ detail: 'não encontrado' }, { status: 404 })
      }),
    )
    const spoken: string[] = []
    class Utterance {
      voice: SpeechSynthesisVoice | null = null
      lang = ''
      rate = 1
      onstart: (() => void) | null = null
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(public text: string) {}
    }
    vi.stubGlobal('SpeechSynthesisUtterance', Utterance)
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [{ lang: 'pt-BR', name: 'Maria', localService: true }],
      speak: (u: Utterance) => spoken.push(u.text),
      cancel: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    })
    return { queue, spoken }
  }

  async function playFirstAndFinish() {
    const list = await screen.findByRole('list', { name: 'Fila de músicas' })
    await within(list).findAllByText('Pronta')
    fireEvent.click(within(list).getAllByRole('button', { name: 'Ouvir' })[0]!)
    // Microfone desligado: sem nota, a fila anda direto para a próxima.
    fireEvent.ended(document.querySelector('audio')!)
  }

  it('sem nota (microfone desligado), anuncia uma vez quando a fila anda', async () => {
    const { spoken } = setup()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<App />)
    await playFirstAndFinish()
    await vi.waitFor(() => expect(spoken).toHaveLength(1))
    expect(spoken[0]).toBe('Próxima música Evidências, artista da vez Ana')
    expect(document.querySelector('audio')?.getAttribute('src')).toBe(`/api/tracks/${NEXT}/audio`)

    // A fila continua sendo consultada (re-render) e não repete o anúncio.
    await act(() => vi.advanceTimersByTimeAsync(4500))
    expect(spoken).toHaveLength(1)
  })

  it('desligado, não anuncia e lembra a escolha', async () => {
    const { spoken } = setup()
    render(<App />)
    const toggle = screen.getByRole('checkbox', { name: 'Anunciar a próxima música' })
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)
    expect(localStorage.getItem('karaoke.announce.v1')).toBe('off')
    await playFirstAndFinish()
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(spoken).toHaveLength(0)
  })

  it.each([
    ['sem letra', 'missing', 'sem letra — pesquisar'],
    ['com a letra colada ainda alinhando', 'aligning', 'alinhando letra…'],
    ['com a letra colada que não alinhou', 'align_failed', 'letra sem tempo — pesquisar'],
  ] as const)('pula a música %s e anuncia a que vai tocar', async (_, status, badge) => {
    const { queue, spoken } = setup()
    const SKIPPED = 'NOLYRICS001'
    queue.items.splice(1, 0, {
      video_id: SKIPPED,
      url: `https://youtu.be/${SKIPPED}`,
      added_at: 0.5,
      track: null,
    })
    const handle = queue.handle.bind(queue)
    queue.handle = (url, init) => {
      const response = handle(url, init)
      if (!response || url !== '/api/queue' || (init?.method ?? 'GET') !== 'GET') return response
      const snapshot = queue.items.map((item) => ({
        ...item,
        track: queue.track(item.video_id),
        lyrics_status: item.video_id === SKIPPED ? status : 'found',
      }))
      return json({ version: queue.version, items: snapshot })
    }
    render(<App />)
    const list = await screen.findByRole('list', { name: 'Fila de músicas' })
    // A música continua na fila, marcada (com o atalho para pesquisar, se precisar).
    expect(await within(list).findByText(badge)).toBeInTheDocument()

    await playFirstAndFinish()
    await vi.waitFor(() => expect(spoken).toHaveLength(1))
    expect(spoken[0]).toBe('Próxima música Evidências, artista da vez Ana')
    expect(document.querySelector('audio')?.getAttribute('src')).toBe(`/api/tracks/${NEXT}/audio`)
    expect(queue.items.map((item) => item.video_id)).toEqual([SKIPPED, NEXT])
  })
})
