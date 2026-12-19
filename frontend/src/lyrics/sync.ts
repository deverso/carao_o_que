import type { LyricLine, LyricWord } from '../api/types'

/**
 * Índice da linha ativa para o tempo dado (ms), ou -1 antes da primeira linha.
 * Supõe `lines` ordenadas por time_ms (o backend já entrega assim). Busca binária.
 */
export function findActiveIndex(lines: LyricLine[], timeMs: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const t = lines[mid]!.time_ms
    if (t === null || t <= timeMs) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

/** Índice da palavra atual (última que já começou) ou -1 antes da primeira. */
export function findActiveWord(words: LyricWord[] | null | undefined, timeMs: number): number {
  if (!words) return -1
  let found = -1
  for (let i = 0; i < words.length; i++) {
    if (words[i]!.start_ms <= timeMs) found = i
    else break
  }
  return found
}

/** Offset positivo adianta a letra (aparece antes); negativo atrasa. */
export function lyricTime(currentTimeS: number, offsetMs: number): number {
  return currentTimeS * 1000 + offsetMs
}

const OFFSET_KEY = 'karaoke.lyricsOffset.v1'

export function loadOffset(videoId: string, storage: Storage = localStorage): number {
  try {
    const map = JSON.parse(storage.getItem(OFFSET_KEY) ?? '{}') as Record<string, unknown>
    const value = map[videoId]
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  } catch {
    return 0
  }
}

export function saveOffset(videoId: string, offsetMs: number, storage: Storage = localStorage) {
  let map: Record<string, number>
  try {
    map = JSON.parse(storage.getItem(OFFSET_KEY) ?? '{}') as Record<string, number>
  } catch {
    map = {}
  }
  if (offsetMs === 0) delete map[videoId]
  else map[videoId] = offsetMs
  storage.setItem(OFFSET_KEY, JSON.stringify(map))
}

export interface ActivePosition {
  line: number
  word: number
}

/** Linha e palavra ativas para o tempo da letra dado (ms). */
export function activeAt(lines: LyricLine[], timeMs: number): ActivePosition {
  const line = findActiveIndex(lines, timeMs)
  return { line, word: line >= 0 ? findActiveWord(lines[line]!.words, timeMs) : -1 }
}
