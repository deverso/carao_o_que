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
