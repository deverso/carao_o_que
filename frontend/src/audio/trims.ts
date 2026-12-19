/** Ajuste fino por música, em dB sobre o nível automático (0 = só o automático). */
export interface Trims {
  instrumentalDb: number
  micDb: number
}

export const NO_TRIMS: Trims = { instrumentalDb: 0, micDb: 0 }
export const TRIM_LIMIT_DB = 12
const PREFIX = 'cara-o-que:trim:'

const clampDb = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(TRIM_LIMIT_DB, Math.max(-TRIM_LIMIT_DB, value))
    : 0

export function loadTrims(videoId: string, storage: Storage = localStorage): Trims {
  try {
    const raw = JSON.parse(storage.getItem(PREFIX + videoId) ?? 'null') as Partial<Trims> | null
    if (!raw) return NO_TRIMS
    return { instrumentalDb: clampDb(raw.instrumentalDb), micDb: clampDb(raw.micDb) }
  } catch {
    return NO_TRIMS
  }
}

export function saveTrims(videoId: string, trims: Trims, storage: Storage = localStorage) {
  try {
    if (trims.instrumentalDb === 0 && trims.micDb === 0) storage.removeItem(PREFIX + videoId)
    else storage.setItem(PREFIX + videoId, JSON.stringify(trims))
  } catch {
    // Armazenamento bloqueado: o ajuste vale até recarregar.
  }
}

export function formatDb(db: number): string {
  if (Math.abs(db) < 0.05) return '0 dB'
  const text = Math.abs(db).toFixed(1).replace('.', ',').replace(',0', '')
  return `${db > 0 ? '+' : '−'}${text} dB`
}
