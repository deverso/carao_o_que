import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QueueItem } from '../queue/queue'
import {
  announceItem,
  announcementText,
  cancelSpeech,
  loadAnnounceEnabled,
  pickPortugueseVoice,
  saveAnnounceEnabled,
  songName,
  speak,
} from './announce'

const voice = (lang: string, name = lang, localService = true) =>
  ({ lang, name, localService, default: false, voiceURI: name }) as SpeechSynthesisVoice

function item(
  extra: Partial<QueueItem> = {},
  meta: { title?: string; track?: string | null } = {},
) {
  return {
    videoId: 'abcdefghijk',
    url: 'https://youtu.be/abcdefghijk',
    track: {
      video_id: 'abcdefghijk',
      status: 'ready',
      progress: 1,
      message: null,
      error: null,
      cached: true,
      metadata: {
        video_id: 'abcdefghijk',
        title: meta.title ?? 'Chitãozinho & Xororó - Evidências (Ao Vivo)',
        artist: null,
        track: meta.track === undefined ? 'Evidências' : meta.track,
        channel: null,
        duration_s: 280,
        source_url: '',
      },
      audio_url: null,
      cover_url: null,
    },
    ...extra,
  } satisfies QueueItem
}

describe('texto do anúncio', () => {
  it('fala a música e o artista da vez', () => {
    expect(announcementText('Evidências', 'Ana')).toBe(
      'Próxima música Evidências, artista da vez Ana',
    )
  })

  it('sem participante, fica sem o artista da vez', () => {
    expect(announcementText('Evidências', null)).toBe('Próxima música Evidências')
    expect(announcementText('Evidências', '  ')).toBe('Próxima música Evidências')
  })

  it('usa o nome da faixa e, sem ele, o título do vídeo', () => {
    expect(songName(item())).toBe('Evidências')
    expect(songName(item({}, { track: null, title: 'Vídeo qualquer' }))).toBe('Vídeo qualquer')
    expect(songName(item({ track: null }))).toBe('')
    expect(announcementText('', 'Ana')).toBe('Próxima música, artista da vez Ana')
  })
})

describe('voz', () => {
  it('prefere pt-BR local, aceita outro português e recusa o resto', () => {
    const br = voice('pt-BR', 'Maria')
    expect(pickPortugueseVoice([voice('en-US'), voice('pt-BR', 'online', false), br])).toBe(br)
    const pt = voice('pt_PT')
    expect(pickPortugueseVoice([voice('en-US'), pt])).toBe(pt)
    expect(pickPortugueseVoice([voice('en-US'), voice('es-ES')])).toBeNull()
    expect(pickPortugueseVoice([])).toBeNull()
  })
})

describe('opção guardada no navegador', () => {
  it('vem ligada e lembra quando desliga', () => {
    localStorage.clear()
    expect(loadAnnounceEnabled()).toBe(true)
    saveAnnounceEnabled(false)
    expect(loadAnnounceEnabled()).toBe(false)
    saveAnnounceEnabled(true)
    expect(loadAnnounceEnabled()).toBe(true)
  })
})

class FakeUtterance {
  voice: SpeechSynthesisVoice | null = null
  lang = ''
  rate = 1
  onstart: (() => void) | null = null
  onend: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(public text: string) {}
}

function stubSpeech(voices: SpeechSynthesisVoice[]) {
  const spoken: FakeUtterance[] = []
  const synth = {
    getVoices: () => voices,
    speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
    cancel: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }
  vi.stubGlobal('speechSynthesis', synth)
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
  return { synth, spoken }
}

describe('speak', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sem a API, não fala e não quebra', async () => {
    vi.stubGlobal('speechSynthesis', undefined)
    expect(await speak('oi')).toBe(false)
  })

  it('sem voz em português, não fala', async () => {
    const { synth } = stubSpeech([voice('en-US')])
    expect(await speak('oi', {}, 10)).toBe(false)
    expect(synth.speak).not.toHaveBeenCalled()
  })

  it('fala com a voz pt-BR e avisa início e fim uma vez', async () => {
    const br = voice('pt-BR')
    const { spoken } = stubSpeech([voice('en-US'), br])
    const onStart = vi.fn()
    const onEnd = vi.fn()
    expect(await speak('Próxima música X', { onStart, onEnd })).toBe(true)
    expect(spoken).toHaveLength(1)
    expect(spoken[0]!.voice).toBe(br)
    expect(spoken[0]!.lang).toBe('pt-BR')
    spoken[0]!.onstart!()
    expect(onStart).toHaveBeenCalledTimes(1)
    spoken[0]!.onend!()
    spoken[0]!.onerror!()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })
})

describe('cancelSpeech', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('corta a fala e devolve o volume uma vez', async () => {
    const { synth, spoken } = stubSpeech([voice('pt-BR')])
    const onEnd = vi.fn()
    await speak('oi', { onEnd })
    spoken[0]!.onstart!()
    cancelSpeech()
    expect(synth.cancel).toHaveBeenCalled()
    expect(onEnd).toHaveBeenCalledTimes(1)
    spoken[0]!.onerror!() // o navegador avisa o corte depois: não repete
    expect(onEnd).toHaveBeenCalledTimes(1)
  })
})

describe('announceItem', () => {
  it('busca o nome, fala a frase e abaixa a música durante a fala', async () => {
    const duck = vi.fn()
    const speakFn = vi.fn(
      async (_text: string, hooks: { onStart?: () => void; onEnd?: () => void }) => {
        hooks.onStart?.()
        hooks.onEnd?.()
        return true
      },
    )
    const getName = vi.fn(async () => 'Ana')
    await announceItem(item({ participantId: 'p1' }), { getName, speak: speakFn, duck })
    expect(getName).toHaveBeenCalledWith('p1', expect.any(AbortSignal))
    expect(speakFn.mock.calls[0]![0]).toBe('Próxima música Evidências, artista da vez Ana')
    expect(duck.mock.calls).toEqual([[true], [false]])
  })

  it('sem participante não busca nome', async () => {
    const getName = vi.fn(async () => 'Ana')
    const speakFn = vi.fn<(text: string) => Promise<boolean>>(async () => true)
    await announceItem(item(), { getName, speak: speakFn, duck: vi.fn() })
    expect(getName).not.toHaveBeenCalled()
    expect(speakFn.mock.calls[0]![0]).toBe('Próxima música Evidências')
  })

  it('se o perfil não vier (erro ou demora), anuncia sem o nome', async () => {
    const speakFn = vi.fn<(text: string) => Promise<boolean>>(async () => true)
    await announceItem(item({ participantId: 'p1' }), {
      getName: async () => Promise.reject(new Error('404')),
      speak: speakFn,
      duck: vi.fn(),
    })
    const slow = (_id: string, signal: AbortSignal) =>
      new Promise<string>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('abort'))),
      )
    await announceItem(item({ participantId: 'p1' }), {
      getName: slow,
      speak: speakFn,
      duck: vi.fn(),
      nameTimeoutMs: 10,
    })
    expect(speakFn.mock.calls.map((c) => c[0])).toEqual([
      'Próxima música Evidências',
      'Próxima música Evidências',
    ])
  })

  it('se a fala falhar, devolve o volume e não rejeita', async () => {
    const duck = vi.fn()
    const result = await announceItem(item(), {
      getName: async () => '',
      speak: async () => Promise.reject(new Error('boom')),
      duck,
    })
    expect(result).toBe(false)
    expect(duck).toHaveBeenCalledWith(false)
  })
})
