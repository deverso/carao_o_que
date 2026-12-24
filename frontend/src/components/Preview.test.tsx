import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_SCORE_PHRASES } from '../scoring/phrases'
import { IDLE_AFTER_MS } from '../hooks/useActivity'
import type { QueueItem } from '../queue/queue'
import { json, stubFetch } from '../test/api'
import { SHOW_END_MS } from './EndScreen'
import { SHOW_SCORE_MS } from './ScoreScreens'
import { Preview } from './Preview'

const ID = 'dQw4w9WgXcQ'

const item: QueueItem = {
  videoId: ID,
  url: 'u',
  track: {
    video_id: ID,
    status: 'ready',
    progress: 1,
    message: null,
    error: null,
    cached: true,
    metadata: null,
    audio_url: '/media/x.wav',
    cover_url: null,
  },
}

const lyrics = {
  video_id: ID,
  source: 'lrclib',
  synced: true,
  offset_ms: 0,
  lines: [{ time_ms: 1000, text: 'Primeira' }],
  raw: null,
  auto_offset_ms: null,
  auto_offset_confidence: null,
}

// O jsdom não tem tela cheia: simula a API do navegador.
function fakeFullscreen() {
  let element: Element | null = null
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => element,
  })
  HTMLElement.prototype.requestFullscreen = function (this: HTMLElement) {
    element = this as Element
    document.dispatchEvent(new Event('fullscreenchange'))
    return Promise.resolve()
  }
  document.exitFullscreen = () => {
    element = null
    document.dispatchEvent(new Event('fullscreenchange'))
    return Promise.resolve()
  }
}

const bar = () => screen.getByTestId('player-bar')
const toolbar = () => screen.getByTestId('lyrics-toolbar')

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fakeFullscreen()
  stubFetch(() => json(lyrics))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Preview — tela cheia', () => {
  it('em tela cheia, os controles só aparecem com o mouse no topo', async () => {
    render(<Preview item={item} />)
    await screen.findByText('Primeira')

    fireEvent.click(screen.getByRole('button', { name: 'Tela cheia' }))
    expect(bar()).toHaveAttribute('aria-hidden', 'true')
    expect(toolbar()).toHaveAttribute('aria-hidden', 'true')

    // Mexer no meio da tela não mostra nada.
    fireEvent.mouseMove(document, { clientY: 500 })
    expect(bar()).toHaveAttribute('aria-hidden', 'true')

    // No topo, aparece; descendo para fora dos controles, some.
    fireEvent.mouseMove(document, { clientY: 10 })
    expect(bar()).not.toHaveAttribute('aria-hidden')
    expect(toolbar()).not.toHaveAttribute('aria-hidden')
    expect(screen.getByRole('button', { name: 'Sair da tela cheia' })).toBeInTheDocument()
    fireEvent.mouseMove(document, { clientY: 600 })
    expect(bar()).toHaveAttribute('aria-hidden', 'true')

    fireEvent.mouseMove(document, { clientY: 10 })

    fireEvent.click(screen.getByRole('button', { name: 'Sair da tela cheia' }))
    await act(() => vi.advanceTimersByTimeAsync(IDLE_AFTER_MS + 100))
    expect(bar()).not.toHaveAttribute('aria-hidden') // fora da tela cheia, sempre visível
  })
})

describe('Preview — vídeo de karaokê', () => {
  it('toca o vídeo como está, sem letra nem instrumental', async () => {
    const fetchMock = stubFetch(() => json({}))
    const video: QueueItem = {
      ...item,
      track: {
        ...item.track!,
        audio_url: null,
        video_url: `/api/tracks/${ID}/video`,
        metadata: {
          video_id: ID,
          title: 'Música (Karaokê)',
          artist: null,
          track: null,
          channel: null,
          duration_s: 200,
          source_url: '',
          kind: 'video',
        },
      },
    }
    const { container } = render(<Preview item={video} />)
    expect(container.querySelector('video')).toHaveAttribute('src', `/api/tracks/${ID}/video`)
    expect(container.querySelector('audio')).toBeNull()
    expect(screen.queryByRole('list', { name: 'Letra' })).toBeNull()
    // Avisa o backend do que está tocando (o celular mostra que a letra está no telão).
    await act(() => vi.advanceTimersByTimeAsync(10))
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/lyrics'))).toBe(false)
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/playback')).toBe(true)
  })

  it('no fim do vídeo mostra quem cantou e uma frase sem nota', async () => {
    stubFetch((url) =>
      url === '/api/participants/p1'
        ? json({ id: 'p1', name: 'Danilo', created_at: 0, updated_at: 0, photo_url: '/foto.jpg' })
        : json({}),
    )
    const video: QueueItem = {
      ...item,
      participantId: 'p1',
      track: { ...item.track!, audio_url: null, video_url: `/api/tracks/${ID}/video` },
    }
    const onFinished = vi.fn()
    const { container, rerender } = render(<Preview item={video} onFinished={onFinished} />)
    expect(screen.queryByRole('dialog', { name: 'Fim da música' })).toBeNull()

    fireEvent.ended(container.querySelector('video')!)
    const dialog = screen.getByRole('dialog', { name: 'Fim da música' })
    expect(NO_SCORE_PHRASES.some((p) => dialog.textContent?.includes(p))).toBe(true)
    await act(() => vi.advanceTimersByTimeAsync(10))
    expect(screen.getByText('Danilo')).toBeInTheDocument()
    expect(screen.getByAltText('Foto de Danilo')).toHaveAttribute('src', '/foto.jpg')

    fireEvent.click(screen.getByRole('button', { name: 'Ficar nesta música' }))
    expect(screen.queryByRole('dialog', { name: 'Fim da música' })).toBeNull()
    expect(onFinished).not.toHaveBeenCalled()

    // Sem mexer, depois de 15 s a fila segue sozinha.
    rerender(<Preview item={video} onFinished={onFinished} />)
    fireEvent.ended(container.querySelector('video')!)
    await act(() => vi.advanceTimersByTimeAsync(SHOW_END_MS))
    expect(onFinished).toHaveBeenCalledTimes(1)
  })

  it('DEBUG: o botão pula para o fim e a música recebe uma nota aleatória', async () => {
    const fetchMock = stubFetch((url, init) =>
      url === '/api/scores' && init?.method === 'POST'
        ? json(
            {
              entry: {
                id: 'e',
                video_id: ID,
                title: 't',
                participant_id: null,
                score: JSON.parse(String(init.body)).score,
                created_at: 0,
              },
              position: 1,
              ranking: [],
            },
            201,
          )
        : json(lyrics),
    )
    const { container } = render(<Preview item={item} />)
    const audio = container.querySelector('audio')!
    Object.defineProperty(audio, 'duration', { configurable: true, value: 200 })
    audio.play = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'DEBUG: fim + nota' }))
    expect(audio.currentTime).toBe(195)
    fireEvent.ended(audio)
    await act(() => vi.advanceTimersByTimeAsync(10))
    const post = fetchMock.mock.calls.find(([url]) => url === '/api/scores')
    const score = JSON.parse(String(post![1]!.body)).score
    expect(score).toBeGreaterThanOrEqual(40)
    expect(score).toBeLessThanOrEqual(100)
    expect(screen.getByRole('dialog', { name: 'Nota' })).toBeInTheDocument()
  })

  it('música sem nota (microfone desligado) segue direto para a próxima', () => {
    const onFinished = vi.fn()
    const { container } = render(<Preview item={item} onFinished={onFinished} />)
    fireEvent.ended(container.querySelector('audio')!)
    expect(onFinished).toHaveBeenCalledTimes(1)
  })
})

describe('Preview — QR Code em tela cheia', () => {
  it('mostra o QR Code com "Escolha sua música" no canto quando está em tela cheia', async () => {
    stubFetch((url) => (url === '/api/network' ? json({ lan_ip: '192.168.0.10' }) : json(lyrics)))
    render(<Preview item={item} />)
    await screen.findByText('Primeira')
    expect(screen.queryByTitle('QR Code para escolher músicas no celular')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Tela cheia' }))
    expect(await screen.findByTitle('QR Code para escolher músicas no celular')).toBeInTheDocument()
    expect(screen.getByText('Escolha sua música')).toBeInTheDocument()
    expect(screen.queryByText(/Aponte a câmera/)).toBeNull()
  })

  describe('próxima música no canto e anúncio', () => {
    const NEXT = 'NEXTvideo01'
    const nextItem: QueueItem = {
      videoId: NEXT,
      url: 'n',
      participantId: 'p2',
      track: {
        ...item.track!,
        video_id: NEXT,
        metadata: {
          video_id: NEXT,
          title: 'Chitãozinho & Xororó - Evidências',
          artist: null,
          track: 'Evidências',
          channel: null,
          duration_s: 280,
          source_url: '',
        },
      },
    }
    const ana = { id: 'p2', name: 'Ana', created_at: 0, updated_at: 0, photo_url: null }

    function stubScoring() {
      stubFetch((url, init) => {
        if (url === '/api/participants/p2') return json(ana)
        if (url === '/api/scores' && init?.method === 'POST')
          return json(
            {
              entry: {
                id: 'e',
                video_id: ID,
                title: 't',
                participant_id: null,
                score: 80,
                created_at: 0,
              },
              position: 1,
              ranking: [],
            },
            201,
          )
        return json(lyrics)
      })
    }

    async function endWithScore(container: HTMLElement) {
      const audio = container.querySelector('audio')!
      Object.defineProperty(audio, 'duration', { configurable: true, value: 200 })
      audio.play = () => Promise.resolve()
      fireEvent.click(screen.getByRole('button', { name: 'DEBUG: fim + nota' }))
      fireEvent.ended(audio)
      await act(() => vi.advanceTimersByTimeAsync(10))
    }

    it('na nota e no ranking mostra a próxima e quem canta; anuncia quando o ranking aparece', async () => {
      stubScoring()
      const onAnnounceNext = vi.fn()
      const { container } = render(
        <Preview item={item} nextItem={nextItem} onAnnounceNext={onAnnounceNext} />,
      )
      expect(screen.queryByRole('complementary', { name: 'Próxima música' })).toBeNull()
      await endWithScore(container)

      const corner = screen.getByRole('complementary', { name: 'Próxima música' })
      expect(corner).toHaveTextContent('Evidências')
      expect(corner).toHaveTextContent('Canta: Ana')
      expect(onAnnounceNext).not.toHaveBeenCalled()

      await act(() => vi.advanceTimersByTimeAsync(SHOW_SCORE_MS))
      expect(screen.getByRole('dialog', { name: 'Ranking' })).toBeInTheDocument()
      expect(screen.getByRole('complementary', { name: 'Próxima música' })).toBeInTheDocument()
      expect(onAnnounceNext).toHaveBeenCalledTimes(1)
    })

    it('"Ficar nesta música" corta o anúncio e o canto volta ao normal', async () => {
      stubScoring()
      const onCancelAnnounce = vi.fn()
      const onFinished = vi.fn()
      const { container } = render(
        <Preview
          item={item}
          nextItem={nextItem}
          onAnnounceNext={() => {}}
          onCancelAnnounce={onCancelAnnounce}
          onFinished={onFinished}
        />,
      )
      await endWithScore(container)
      await act(() => vi.advanceTimersByTimeAsync(SHOW_SCORE_MS))
      fireEvent.click(screen.getByRole('button', { name: 'Ficar nesta música' }))
      expect(onCancelAnnounce).toHaveBeenCalledTimes(1)
      expect(onFinished).not.toHaveBeenCalled()
      expect(screen.queryByRole('complementary', { name: 'Próxima música' })).toBeNull()
    })

    it('sem próxima na fila, não mostra o canto', async () => {
      stubScoring()
      const { container } = render(<Preview item={item} onAnnounceNext={() => {}} />)
      await endWithScore(container)
      expect(screen.getByRole('dialog', { name: 'Nota' })).toBeInTheDocument()
      expect(screen.queryByRole('complementary', { name: 'Próxima música' })).toBeNull()
    })

    it('vídeo de karaokê: anuncia e mostra a próxima na tela final', async () => {
      stubScoring()
      const onAnnounceNext = vi.fn()
      const video: QueueItem = {
        ...item,
        track: { ...item.track!, audio_url: null, video_url: `/api/tracks/${ID}/video` },
      }
      const { container } = render(
        <Preview item={video} nextItem={nextItem} onAnnounceNext={onAnnounceNext} />,
      )
      fireEvent.ended(container.querySelector('video')!)
      await act(() => vi.advanceTimersByTimeAsync(10))
      expect(onAnnounceNext).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('complementary', { name: 'Próxima música' })).toHaveTextContent(
        'Canta: Ana',
      )
    })

    it('sem nota, anuncia na hora em que a fila anda', () => {
      const calls: string[] = []
      const { container } = render(
        <Preview
          item={item}
          nextItem={nextItem}
          onAnnounceNext={() => calls.push('anuncia')}
          onFinished={() => calls.push('anda')}
        />,
      )
      fireEvent.ended(container.querySelector('audio')!)
      expect(calls).toEqual(['anuncia', 'anda'])
    })
  })
})

describe('Preview — vídeo de fundo', () => {
  const backgrounds = {
    videos: [
      { video_id: 'aaaaaaaaaaa', url: '/api/backgrounds/aaaaaaaaaaa/video' },
      { video_id: 'bbbbbbbbbbb', url: '/api/backgrounds/bbbbbbbbbbb/video' },
    ],
    total: 2,
    status: 'done',
    error: null,
  }
  const withCover: QueueItem = { ...item, track: { ...item.track!, cover_url: '/cover.jpg' } }

  it('toca um vídeo de fundo mudo por cima da capa, sem mexer no áudio da música', async () => {
    stubFetch((url) => (url === '/api/backgrounds' ? json(backgrounds) : json(lyrics)))
    const { container } = render(<Preview item={withCover} />)
    await screen.findByText('Primeira')
    const bg = await screen.findByTestId('background-video')
    expect(bg.getAttribute('src')).toMatch(/^\/api\/backgrounds\/.{11}\/video$/)
    expect((bg as HTMLVideoElement).muted).toBe(true)
    // A capa continua por baixo (aparece enquanto o vídeo não toca) e o áudio é o mesmo.
    expect(container.querySelector('img[src="/cover.jpg"]')).not.toBeNull()
    expect(container.querySelector('audio')).toHaveAttribute('src', '/media/x.wav')
  })

  it('sem vídeos baixados (ou backend sem fundos), fica só a capa', async () => {
    stubFetch((url) =>
      url === '/api/backgrounds'
        ? json({ videos: [], total: 0, status: 'disabled', error: null })
        : json(lyrics),
    )
    const { container } = render(<Preview item={withCover} />)
    await screen.findByText('Primeira')
    expect(screen.queryByTestId('background-video')).toBeNull()
    expect(container.querySelector('img[src="/cover.jpg"]')).not.toBeNull()
  })

  it('vídeo de karaokê mostra o próprio vídeo, não o fundo', async () => {
    stubFetch((url) => (url === '/api/backgrounds' ? json(backgrounds) : json({})))
    const { container } = render(
      <Preview
        item={{
          ...item,
          track: { ...item.track!, audio_url: null, video_url: `/api/tracks/${ID}/video` },
        }}
      />,
    )
    await act(() => vi.advanceTimersByTimeAsync(10))
    expect(screen.queryByTestId('background-video')).toBeNull()
    expect(container.querySelectorAll('video')).toHaveLength(1)
  })
})
