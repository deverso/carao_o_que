import type { LyricLine } from '../api/types'
import { findActiveWord } from './sync'

/** Quantas posições fixas a letra ocupa na tela do PC. */
export const SLOTS = 4
/** Duração da barra de contagem antes da primeira linha. */
export const COUNTDOWN_MS = 5000
/** Sem próxima linha nem palavras, quanto tempo a última linha dura. */
const LAST_LINE_MS = 5000

export interface StageSlot {
  /** Linha do LRC nesta posição, ou null (posição vazia). */
  line: number | null
  state: 'sung' | 'active' | 'next'
}

export interface StageState {
  slots: StageSlot[]
  /** Palavra atual da linha ativa (-1 sem palavra). */
  word: number
  /** Progresso da barra antes da primeira linha (0 a 1), ou null quando não há barra. */
  countdown: number | null
}

/** Fim da linha: a última palavra, se houver, ou o começo da próxima. */
export function lineEnd(lines: LyricLine[], i: number): number {
  const line = lines[i]!
  const next = lines[i + 1]?.time_ms ?? null
  const lastWord = line.words?.at(-1)?.end_ms ?? null
  if (lastWord !== null && next !== null) return Math.min(lastWord, next)
  return lastWord ?? next ?? (line.time_ms ?? 0) + LAST_LINE_MS
}

/**
 * Cada linha fica sempre na mesma posição (i % 4). Ela aparece quando a linha de duas antes
 * termina e some quando a linha seguinte termina. Assim ficam três linhas na tela: a que acabou
 * de ser cantada, a atual e a próxima, e a posição livre recebe a linha seguinte.
 */
export function stageAt(lines: LyricLine[], t: number): StageState {
  const slots: StageSlot[] = Array.from({ length: SLOTS }, () => ({ line: null, state: 'next' }))
  let word = -1
  const ends = lines.map((_, i) => lineEnd(lines, i))
  for (let i = 0; i < lines.length; i++) {
    const appear = i < 2 ? -Infinity : ends[i - 2]!
    const disappear = i + 1 < lines.length ? ends[i + 1]! : Infinity
    if (t < appear) break
    if (t >= disappear) continue
    const start = lines[i]!.time_ms ?? 0
    const state = t >= ends[i]! ? 'sung' : t >= start ? 'active' : 'next'
    if (state === 'active') word = findActiveWord(lines[i]!.words, t)
    slots[i % SLOTS] = { line: i, state }
  }
  const first = lines[0]?.time_ms ?? null
  let countdown: number | null = null
  if (first !== null && t < first) {
    const length = Math.min(COUNTDOWN_MS, first)
    countdown = length > 0 ? Math.min(1, Math.max(0, (t - (first - length)) / length)) : 1
  }
  return { slots, word, countdown }
}
