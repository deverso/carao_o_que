function swap<T>(items: T[], a: number, b: number) {
  const tmp = items[a] as T
  items[a] = items[b] as T
  items[b] = tmp
}

/** Embaralha os vídeos de fundo (Fisher–Yates). */
export function shuffled<T>(items: readonly T[], random = Math.random): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) swap(out, i, Math.floor(random() * (i + 1)))
  return out
}

/**
 * Próxima rodada do fundo: todos os vídeos em ordem aleatória, menos o que acabou de
 * tocar (ele não repete em seguida; com um vídeo só, ele volta).
 */
export function nextRound<T>(items: readonly T[], last: T | null, random = Math.random): T[] {
  const others = items.filter((item) => item !== last)
  return shuffled(others.length > 0 ? others : items, random)
}
