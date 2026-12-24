import type { QueueItem } from '../queue/queue'

/**
 * Anúncio falado da próxima música ("Próxima música X, artista da vez Y"), pela
 * `speechSynthesis` do navegador. Sem a API ou sem voz em português, não fala nada.
 */

const STORAGE_KEY = 'karaoke.announce.v1'

/** Ligado por padrão; só fica desligado se a pessoa desligou neste navegador. */
export function loadAnnounceEnabled(storage: Storage = localStorage): boolean {
  try {
    return storage.getItem(STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function saveAnnounceEnabled(enabled: boolean, storage: Storage = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, enabled ? 'on' : 'off')
  } catch {
    // Armazenamento cheio ou bloqueado: vale só até recarregar a página.
  }
}

/** Nome da música para falar: o campo "track" do YouTube, senão o título do vídeo. */
export function songName(item: QueueItem): string {
  const meta = item.track?.metadata
  return (meta?.track ?? meta?.title ?? '').trim()
}

/** A frase do anúncio. Sem participante, fica sem a parte do artista da vez. */
export function announcementText(song: string, participantName?: string | null): string {
  const name = participantName?.trim()
  const title = song.trim()
  const first = title ? `Próxima música ${title}` : 'Próxima música'
  return name ? `${first}, artista da vez ${name}` : first
}

/** Voz pt-BR, senão outra em português; null se não houver nenhuma. */
export function pickPortugueseVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  const lang = (v: SpeechSynthesisVoice) => v.lang.replace('_', '-').toLowerCase()
  const br = voices.filter((v) => lang(v) === 'pt-br')
  if (br.length > 0) return br.find((v) => v.localService) ?? br[0]!
  return voices.find((v) => lang(v).startsWith('pt')) ?? null
}

function synth(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null
  const s = window.speechSynthesis as SpeechSynthesis | undefined
  return s && typeof window.SpeechSynthesisUtterance === 'function' ? s : null
}

/** As vozes podem chegar depois do carregamento da página (Chrome): espera um pouco. */
function loadVoices(s: SpeechSynthesis, timeoutMs: number): Promise<SpeechSynthesisVoice[]> {
  const now = s.getVoices()
  if (now.length > 0) return Promise.resolve(now)
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      s.removeEventListener('voiceschanged', done)
      resolve(s.getVoices())
    }
    const timer = setTimeout(done, timeoutMs)
    s.addEventListener('voiceschanged', done)
  })
}

export interface SpeakHooks {
  /** A fala começou (para abaixar a música). */
  onStart?: () => void
  /** A fala terminou, falhou ou foi cortada (para devolver o volume). Chamado no máximo uma vez. */
  onEnd?: () => void
}

// Guarda a fala em andamento: o Chrome às vezes descarta a utterance e nunca chama onend.
let current: { utterance: SpeechSynthesisUtterance; finish: () => void } | null = null

/** Corta a fala em andamento e avisa o fim dela (devolve o volume da música). */
export function cancelSpeech(): void {
  const active = current
  current = null
  synth()?.cancel()
  active?.finish()
}

/**
 * Fala o texto em português. Devolve false (sem falar e sem chamar os hooks) se não houver
 * a API ou uma voz em português.
 */
export async function speak(
  text: string,
  hooks: SpeakHooks = {},
  voiceTimeoutMs = 1500,
): Promise<boolean> {
  const s = synth()
  if (!s) return false
  const voice = pickPortugueseVoice(await loadVoices(s, voiceTimeoutMs))
  if (!voice) return false

  const utterance = new SpeechSynthesisUtterance(text)
  utterance.voice = voice
  utterance.lang = voice.lang
  utterance.rate = 1
  let started = false
  let ended = false
  const finish = () => {
    if (ended) return
    ended = true
    clearTimeout(safety)
    if (current?.utterance === utterance) current = null
    if (started) hooks.onEnd?.()
  }
  // Se o navegador nunca avisar o fim, devolve o volume mesmo assim.
  const safety = setTimeout(finish, 15000)
  utterance.onstart = () => {
    if (started || ended) return
    started = true
    hooks.onStart?.()
  }
  utterance.onend = finish
  utterance.onerror = finish
  cancelSpeech() // um anúncio novo corta o anterior
  current = { utterance, finish }
  s.speak(utterance)
  return true
}

export interface AnnounceDeps {
  /** Nome de quem pediu a música (perfil do celular). */
  getName: (participantId: string, signal: AbortSignal) => Promise<string>
  speak: (text: string, hooks: SpeakHooks) => Promise<boolean>
  /** Abaixa/devolve a música durante a fala. */
  duck: (on: boolean) => void
  /** Quanto esperar pelo nome antes de anunciar sem ele. */
  nameTimeoutMs?: number
}

/** Busca o nome (sem travar se o backend demorar) e anuncia a música. Nunca rejeita. */
export async function announceItem(item: QueueItem, deps: AnnounceDeps): Promise<boolean> {
  let name: string | null = null
  if (item.participantId) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), deps.nameTimeoutMs ?? 1500)
    try {
      name = await deps.getName(item.participantId, controller.signal)
    } catch {
      name = null // perfil apagado, backend fora ou demorou: anuncia sem o nome
    } finally {
      clearTimeout(timer)
    }
  }
  try {
    return await deps.speak(announcementText(songName(item), name), {
      onStart: () => deps.duck(true),
      onEnd: () => deps.duck(false),
    })
  } catch {
    deps.duck(false)
    return false
  }
}
