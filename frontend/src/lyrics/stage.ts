import type { LyricLine } from '../api/types'
import { findActiveWord } from './sync'

/** Quantas posições fixas a letra ocupa na tela do PC. */
export const SLOTS = 4
/** Duração da barra de contagem antes da primeira linha. */
export const COUNTDOWN_MS = 5000
/** Sem próxima linha nem palavras, quanto tempo a última linha dura. */
const LAST_LINE_MS = 5000

export interface StageSlot {
  /** Linha do LRC nesta posição, COUNTDOWN_LINE para a barra, ou null (posição vazia). */
  line: number | null
  state: 'sung' | 'active' | 'next'
}

export interface StageState {
  slots: StageSlot[]
  /** Palavra atual da linha ativa (-1 sem palavra). */
  word: number
  /** Progresso da barra de contagem (0 a 1), ou null quando a música não tem barra. */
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

/** Linha "virtual" da barra de contagem, que ocupa uma posição como se fosse letra. */
export const COUNTDOWN_LINE = -1

/**
 * Cada item fica sempre na mesma posição. O primeiro item é a barra de contagem (quando a voz
 * não começa em 0 s), seguida das linhas da letra. Um item aparece quando o item de duas antes
 * termina e some quando o seguinte termina. Assim ficam três itens na tela: o que acabou de ser
 * cantado, o atual e o próximo, e a posição livre recebe o seguinte.
 */
export function stageAt(lines: LyricLine[], t: number): StageState {
  const slots: StageSlot[] = Array.from({ length: SLOTS }, () => ({ line: null, state: 'next' }))
  const first = lines[0]?.time_ms ?? null
  const barLength = first === null ? 0 : Math.min(COUNTDOWN_MS, first)
  const items = lines.map((line, i) => ({
    line: i,
    start: line.time_ms ?? 0,
    end: lineEnd(lines, i),
  }))
  if (barLength > 0) items.unshift({ line: COUNTDOWN_LINE, start: first! - barLength, end: first! })

  let word = -1
  for (let k = 0; k < items.length; k++) {
    const item = items[k]!
    const appear = k < 2 ? -Infinity : items[k - 2]!.end
    const disappear = k + 1 < items.length ? items[k + 1]!.end : Infinity
    if (t < appear) break
    if (t >= disappear) continue
    const state = t >= item.end ? 'sung' : t >= item.start ? 'active' : 'next'
    if (state === 'active' && item.line >= 0) word = findActiveWord(lines[item.line]!.words, t)
    slots[k % SLOTS] = { line: item.line, state }
  }
  const countdown =
    barLength > 0 ? Math.min(1, Math.max(0, (t - (first! - barLength)) / barLength)) : null
  return { slots, word, countdown }
}
