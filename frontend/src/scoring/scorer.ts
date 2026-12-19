import type { Melody } from '../api/types'

/**
 * Pontuação (dificuldade tolerante), comparando o microfone com a melodia da voz original:
 *
 * - Afinação: distância em semitons ignorando a oitava (homem cantando música de mulher
 *   não perde ponto). Até 1 semitom vale tudo; até 2, 3/4; até 3, metade; mais longe, 1/4,
 *   porque cantar na hora certa já conta.
 * - Ritmo: cantar onde a voz original canta e ficar quieto nas pausas entre as frases.
 * - Tolerância de tempo: compara com a melodia de 200 ms antes a 100 ms depois do instante,
 *   para o atraso do microfone e de quem entra um pouco depois não custar ponto.
 * - Bônus: nota sustentada afinada (mais de 1 s) e combo de frases boas, até +5 cada.
 *
 * Cada pausa entre frases dá um retorno: "Perfeito!", "Bom" ou "Quase".
 */
export type Feedback = 'Perfeito!' | 'Bom' | 'Quase'

export const PHRASE_GAP_MS = 600
const LOOK_BEHIND_MS = 200
const LOOK_AHEAD_MS = 100
const FEEDBACK_DELAY_MS = 150
const SUSTAIN_MIN_MS = 1000
const MAX_BONUS = 5
/** Parte da música (com voz) que precisa ter sido ouvida para valer nota. */
export const MIN_COVERAGE = 0.2
/** Bruto a partir do qual a nota já é 100 (antes dos bônus): é a parte tolerante. */
const FULL_MARKS_RAW = 0.85

export interface Phrase {
  start: number // índice do quadro
  end: number // exclusivo
}

/** Frases da melodia: trechos com voz separados por pausas de pelo menos 600 ms. */
export function phrasesOf(melody: Melody): Phrase[] {
  const gap = Math.max(1, Math.round(PHRASE_GAP_MS / melody.hop_ms))
  const phrases: Phrase[] = []
  let start = -1
  let lastVoiced = -1
  melody.notes.forEach((note, i) => {
    if (note === null) return
    if (start < 0) start = i
    else if (i - lastVoiced > gap) {
      phrases.push({ start, end: lastVoiced + 1 })
      start = i
    }
    lastVoiced = i
  })
  if (start >= 0) phrases.push({ start, end: lastVoiced + 1 })
  return phrases
}

/** Distância em semitons sem a oitava (0 a 6). */
export function pitchClassDistance(a: number, b: number): number {
  const d = (((a - b) % 12) + 12) % 12
  return Math.min(d, 12 - d)
}

export function pitchCredit(distance: number): number {
  if (distance <= 1) return 1
  if (distance <= 2) return 0.75
  if (distance <= 3) return 0.5
  return 0.25
}

export function feedbackFor(accuracy: number): Feedback | null {
  if (accuracy >= 0.8) return 'Perfeito!'
  if (accuracy >= 0.55) return 'Bom'
  if (accuracy >= 0.25) return 'Quase'
  return null
}

interface PhraseStats {
  credit: number
  samples: number
  heardMs: number
  done: boolean
}

export interface ScoreSummary {
  /** 0 a 100, ou null quando não deu para pontuar (microfone desligado quase a música toda). */
  score: number | null
  pitch: number
  rhythm: number
  coverage: number
  sustainBonus: number
  comboBonus: number
}

export class Scorer {
  readonly phrases: Phrase[]
  private readonly hop: number
  private readonly notes: (number | null)[]
  private readonly voicedFrames: number
  private readonly phraseStats: PhraseStats[]
  private credit = 0
  private expected = 0
  private heardMs = 0
  private pauseOk = 0
  private pauseTotal = 0
  private sustainMs = 0
  private sustainRunMs = 0
  private lastTime: number | null = null
  private combo = 0
  private maxCombo = 0
  private nextPhrase = 0

  constructor(melody: Melody) {
    this.hop = melody.hop_ms
    this.notes = melody.notes
    this.phrases = phrasesOf(melody)
    this.voicedFrames = melody.notes.filter((n) => n !== null).length
    this.phraseStats = this.phrases.map(() => ({ credit: 0, samples: 0, heardMs: 0, done: false }))
  }

  private phraseAt(frame: number): number {
    // Poucas dezenas de frases: busca linear a partir da próxima é suficiente.
    for (let i = 0; i < this.phrases.length; i++) {
      const p = this.phrases[i]!
      if (frame < p.start) return -1
      if (frame < p.end) return i
    }
    return -1
  }

  /**
   * Uma amostra: instante da música (s) e a nota cantada (MIDI, null em silêncio).
   * Devolve o retorno da frase que acabou de terminar, se houver.
   */
  sample(timeS: number, sung: number | null): Feedback | null {
    const ms = timeS * 1000
    const frame = Math.round(ms / this.hop)
    const dt = this.lastTime === null ? 0 : Math.min(200, Math.max(0, ms - this.lastTime))
    this.lastTime = ms
    const from = Math.max(0, Math.round((ms - LOOK_BEHIND_MS) / this.hop))
    const to = Math.min(this.notes.length - 1, Math.round((ms + LOOK_AHEAD_MS) / this.hop))

    let best: number | null = null
    let anyVoiced = false
    for (let i = from; i <= to; i++) {
      const ref = this.notes[i]
      if (ref === null || ref === undefined) continue
      anyVoiced = true
      if (sung !== null) {
        const d = pitchClassDistance(sung, ref)
        if (best === null || d < best) best = d
      }
    }
    const exactVoiced = this.notes[frame] != null
    const phraseIndex = this.phraseAt(frame)

    if (anyVoiced && (sung !== null || exactVoiced)) {
      const c = best === null ? 0 : pitchCredit(best)
      this.credit += c
      this.expected += 1
      if (exactVoiced) this.heardMs += dt
      if (phraseIndex >= 0) {
        const stats = this.phraseStats[phraseIndex]!
        stats.credit += c
        stats.samples += 1
        stats.heardMs += dt
      }
      if (best !== null && best <= 1) {
        this.sustainRunMs += dt
        if (this.sustainRunMs > SUSTAIN_MIN_MS) this.sustainMs += dt
      } else {
        this.sustainRunMs = 0
      }
    } else if (!anyVoiced) {
      this.sustainRunMs = 0
      // Pausa entre frases (não conta introdução nem final): o certo é ficar quieto.
      const first = this.phrases[0]
      const last = this.phrases.at(-1)
      if (first && last && frame > first.start && frame < last.end) {
        this.pauseTotal += 1
        if (sung === null) this.pauseOk += 1
      }
    }

    return this.closePhrases(frame)
  }

  private closePhrases(frame: number): Feedback | null {
    let feedback: Feedback | null = null
    const delay = Math.round(FEEDBACK_DELAY_MS / this.hop)
    while (this.nextPhrase < this.phrases.length) {
      const phrase = this.phrases[this.nextPhrase]!
      if (frame < phrase.end + delay) break
      const stats = this.phraseStats[this.nextPhrase]!
      this.nextPhrase += 1
      if (stats.done) continue
      stats.done = true
      // Pulou a frase (seek) ou ouviu pouco dela: sem retorno.
      const heard = stats.heardMs / ((phrase.end - phrase.start) * this.hop)
      if (frame > phrase.end + delay * 4 || heard < 0.4) continue
      const label = feedbackFor(stats.credit / Math.max(1, stats.samples))
      if (label === 'Perfeito!' || label === 'Bom') {
        this.combo += 1
        this.maxCombo = Math.max(this.maxCombo, this.combo)
      } else {
        this.combo = 0
      }
      feedback = label
    }
    return feedback
  }

  /** Volta a contar as frases a partir do instante (depois de um seek para trás). */
  seek(timeS: number) {
    const frame = Math.round((timeS * 1000) / this.hop)
    this.nextPhrase = this.phrases.findIndex((p) => p.end > frame)
    if (this.nextPhrase < 0) this.nextPhrase = this.phrases.length
    this.lastTime = null
    this.sustainRunMs = 0
  }

  summary(): ScoreSummary {
    const coverage = this.voicedFrames > 0 ? this.heardMs / (this.voicedFrames * this.hop) : 0
    const pitch = this.expected > 0 ? this.credit / this.expected : 0
    const rhythm = this.pauseTotal > 0 ? this.pauseOk / this.pauseTotal : 1
    const sustainBonus = Math.min(MAX_BONUS, (this.sustainMs / 1000) * 0.5)
    const comboBonus = Math.min(MAX_BONUS, Math.max(0, this.maxCombo - 1) * 0.5)
    if (this.expected === 0 || coverage < MIN_COVERAGE) {
      return { score: null, pitch, rhythm, coverage, sustainBonus, comboBonus }
    }
    const raw = 0.85 * pitch + 0.15 * rhythm
    const base = 100 * Math.pow(Math.min(1, raw / FULL_MARKS_RAW), 0.9)
    const score = Math.round(Math.min(100, Math.max(0, base + sustainBonus + comboBonus)))
    return { score, pitch, rhythm, coverage, sustainBonus, comboBonus }
  }
}
