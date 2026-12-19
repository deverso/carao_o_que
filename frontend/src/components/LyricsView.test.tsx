import { act, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Lyrics } from '../api/types'
import { LyricsView } from './LyricsView'

const ID = 'dQw4w9WgXcQ'
const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init)

const synced: Lyrics = {
  video_id: ID,
  source: 'lrclib',
  synced: true,
  offset_ms: 0,
  lines: [
    { time_ms: 1000, text: 'Primeira' },
    { time_ms: 3000, text: 'Segunda' },
    { time_ms: 5000, text: 'Terceira' },
  ],
  raw: '[00:01.00]Primeira\n[00:03.00]Segunda\n[00:05.00]Terceira',
  auto_offset_ms: null,
  auto_offset_confidence: null,
}

const none: Lyrics = {
  video_id: ID,
  source: 'none',
  synced: false,
  offset_ms: 0,
  lines: [],
  raw: null,
  auto_offset_ms: null,
  auto_offset_confidence: null,
}

function setup(fetchImpl: (path: string, init?: RequestInit) => Promise<Response>) {
  // O player avisa o backend do que está tocando (PUT /api/playback); aqui só responde.
  const fetchMock = vi.fn((path: string, init?: RequestInit) =>
    path === '/api/playback' ? Promise.resolve(json({})) : fetchImpl(path, init),
  )
  vi.stubGlobal('fetch', fetchMock)
  const audio = document.createElement('audio')
  Object.defineProperty(audio, 'paused', { value: true, configurable: true })
  document.body.appendChild(audio)
  const ref = createRef<HTMLAudioElement>() as { current: HTMLAudioElement | null }
  ref.current = audio
  render(<LyricsView videoId={ID} audioRef={ref} />)
  return Object.assign(audio, { fetchMock })
}

function activeText() {
  return document.querySelector('[aria-current="true"]')?.textContent ?? null
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('LyricsView', () => {
  it('destaca a linha do tempo atual do áudio e respeita o offset', async () => {
    const audio = setup(async () => json(synced))
    expect(await screen.findByText('Primeira')).toBeInTheDocument()

    audio.currentTime = 3.2
    await act(async () => {
      audio.dispatchEvent(new Event('seeked'))
      await new Promise((r) => requestAnimationFrame(() => r(null)))
    })
    expect(activeText()).toBe('Segunda')

    // Adianta 2 s: em 3,2 s a letra já deve estar na terceira linha.
    for (let i = 0; i < 8; i++) fireEvent.click(screen.getByLabelText('Adiantar letra'))
    expect(screen.getByTestId('offset')).toHaveTextContent('+2000 ms')
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))))
    expect(activeText()).toBe('Terceira')

    // Clicar numa linha faz seek levando o offset em conta.
    // A linha de duas antes já sumiu (fica no DOM só enquanto apaga).
    expect(screen.getByText('Primeira').closest('li')).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(screen.getByText('Segunda'))
    expect(audio.currentTime).toBe(1)
    expect(localStorage.getItem('karaoke.lyricsOffset.v1')).toContain('2000')
  })

  it('sem letra no LRCLIB abre o editor e salva a letra colada', async () => {
    const calls: { path: string; init?: RequestInit }[] = []
    setup(async (path, init) => {
      calls.push({ path, init })
      if (init?.method === 'PUT') {
        return json({
          ...synced,
          source: 'manual',
          lines: [{ time_ms: 500, text: 'Colada' }],
          raw: '[00:00.50]Colada',
        })
      }
      return json(none)
    })

    expect(await screen.findByText(/Não achei a letra/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Cole a letra/), {
      target: { value: '[00:00.50]Colada' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar letra' }))

    expect(await screen.findByText('Colada')).toBeInTheDocument()
    const put = calls.find((c) => c.init?.method === 'PUT')!
    expect(put.path).toBe(`/api/tracks/${ID}/lyrics`)
    expect(JSON.parse(put.init!.body as string)).toEqual({
      content: '[00:00.50]Colada',
      format: 'auto',
    })
    expect(screen.getByText(/manual · sincronizada/)).toBeInTheDocument()
  })

  it('aplica o offset automático e soma o ajuste manual por cima', async () => {
    const audio = setup(async () =>
      json({ ...synced, auto_offset_ms: -1500, auto_offset_confidence: 0.9 }),
    )
    expect(await screen.findByTestId('auto-offset')).toHaveTextContent('-1,50 s')

    // Em 3,2 s de áudio com −1,5 s de offset, a letra está em 1,7 s: primeira linha.
    audio.currentTime = 3.2
    await act(async () => {
      audio.dispatchEvent(new Event('seeked'))
      await new Promise((r) => requestAnimationFrame(() => r(null)))
    })
    expect(activeText()).toBe('Primeira')

    // +1,5 s de ajuste manual cancela o automático: volta para a segunda linha.
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByLabelText('Adiantar letra'))
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))))
    expect(activeText()).toBe('Segunda')
  })

  it('pinta as palavras já cantadas na linha ativa', async () => {
    const withWords: Lyrics = {
      ...synced,
      lines: [
        {
          time_ms: 1000,
          text: 'Doente de amor',
          words: [
            { text: 'Doente', start_ms: 1000, end_ms: 1400 },
            { text: 'de', start_ms: 1400, end_ms: 1600 },
            { text: 'amor', start_ms: 1600, end_ms: 2000 },
          ],
        },
        {
          time_ms: 3000,
          text: 'Segunda',
          words: [{ text: 'Segunda', start_ms: 3000, end_ms: 3500 }],
        },
      ],
    }
    const audio = setup(async () => json(withWords))
    await screen.findByText('Doente de amor')

    const sung = () =>
      Array.from(document.querySelectorAll('[data-sung="true"]')).map((el) => el.textContent)

    audio.currentTime = 1.45
    await act(async () => {
      audio.dispatchEvent(new Event('seeked'))
      await new Promise((r) => requestAnimationFrame(() => r(null)))
    })
    expect(activeText()).toBe('Doente de amor')
    expect(sung()).toEqual(['Doente', 'de'])

    audio.currentTime = 1.7
    await act(async () => {
      audio.dispatchEvent(new Event('seeked'))
      await new Promise((r) => requestAnimationFrame(() => r(null)))
    })
    expect(sung()).toEqual(['Doente', 'de', 'amor'])
  })

  it('enquanto alinha, consulta de novo até ficar pronto', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let calls = 0
    setup(async () => {
      calls += 1
      return json({ ...synced, word_timing: calls < 2 ? 'aligning' : 'aligned' })
    })
    expect(await screen.findByTestId('word-timing')).toHaveTextContent('alinhando palavras')
    await act(() => vi.advanceTimersByTimeAsync(5100))
    expect(await screen.findByText('palavras alinhadas')).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(11000))
    expect(calls).toBe(2) // parou de consultar
    vi.useRealTimers()
  })

  it('letra em texto simples fica sincronizada quando o alinhamento termina', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const plain: Lyrics = {
      ...synced,
      synced: false,
      lines: [
        { time_ms: null, text: 'Primeira' },
        { time_ms: null, text: 'Segunda' },
      ],
      word_timing: 'aligning',
    }
    const audio = setup(async () => json(plain))
    expect(await screen.findByTestId('word-timing')).toHaveTextContent('alinhando palavras')
    expect(activeText()).toBeNull()

    plain.synced = true
    plain.word_timing = 'aligned'
    plain.lines = [
      {
        time_ms: 700,
        text: 'Primeira',
        words: [{ text: 'Primeira', start_ms: 1000, end_ms: 1500 }],
      },
      {
        time_ms: 2700,
        text: 'Segunda',
        words: [{ text: 'Segunda', start_ms: 3000, end_ms: 3500 }],
      },
    ]
    await act(() => vi.advanceTimersByTimeAsync(5100))
    expect(await screen.findByText('palavras alinhadas')).toBeInTheDocument()

    audio.currentTime = 3.1
    await act(async () => {
      audio.dispatchEvent(new Event('seeked'))
      await new Promise((r) => requestAnimationFrame(() => r(null)))
    })
    expect(activeText()).toBe('Segunda')
    vi.useRealTimers()
  })

  it('"Buscar de novo" pede refresh ao backend', async () => {
    const paths: string[] = []
    setup(async (path) => {
      paths.push(path)
      return json(synced)
    })
    await screen.findByText('Primeira')
    fireEvent.click(screen.getByRole('button', { name: 'Buscar de novo' }))
    await screen.findByText('Primeira')
    expect(paths.at(-1)).toBe(`/api/tracks/${ID}/lyrics?refresh=true`)
  })
  it('conta ao backend o que está tocando, para o celular acompanhar', async () => {
    const audio = setup(async () => json(synced))
    Object.defineProperty(audio, 'currentTime', { value: 12.5, configurable: true })
    Object.defineProperty(audio, 'paused', { value: false, configurable: true })
    act(() => {
      audio.dispatchEvent(new Event('play'))
    })
    const reports = audio.fetchMock.mock.calls
      .filter(([path, init]) => path === '/api/playback' && init?.method === 'PUT')
      .map(([, init]) => JSON.parse(String(init!.body)))
    expect(reports.at(-1)).toEqual({
      video_id: ID,
      position_s: 12.5,
      playing: true,
      offset_ms: 0,
    })
  })
})
