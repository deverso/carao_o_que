import type { LyricLine } from '../api/types'

export interface TimedWord {
  text: string
  start: number
  end: number
}

/**
 * Tempo de cada palavra da linha, até `end` (o fim da linha). Com o alinhamento palavra por
 * palavra usa os tempos reais;
 * sem ele, divide a linha (do começo até `end`) pelas palavras, proporcional ao tamanho.
 */
export function timedWords(line: LyricLine, end: number): TimedWord[] {
  if (line.words?.length) {
    // Linhas independentes: nada da linha passa do fim dela (o começo da próxima). Se a última
    // palavra ainda estiver pintando quando a próxima linha começa, ela completa na hora.
    return line.words.map((w) => ({
      text: w.text,
      start: Math.min(w.start_ms, end),
      end: Math.min(w.end_ms, end),
    }))
  }
  const texts = line.text.split(/\s+/).filter(Boolean)
  const start = line.time_ms ?? 0
  const total = texts.reduce((sum, t) => sum + t.length, 0)
  const span = Math.max(0, end - start)
  let at = start
  return texts.map((text) => {
    const length = total ? (span * text.length) / total : 0
    const word = { text, start: at, end: at + length }
    at += length
    return word
  })
}

/** Quanto da palavra já foi cantado (0 a 1) no tempo `t`. */
export function fillAt(t: number, start: number, end: number): number {
  if (t <= start) return 0
  if (t >= end) return 1
  return (t - start) / (end - start)
}

/** Atualiza o preenchimento de tudo que tem data-start/data-end, sem passar pelo React. */
export function paintFill(root: ParentNode | null, t: number) {
  root?.querySelectorAll<HTMLElement>('[data-start]').forEach((el) => {
    const fill = fillAt(t, Number(el.dataset.start), Number(el.dataset.end))
    el.style.setProperty('--fill', fill.toFixed(4))
  })
}
