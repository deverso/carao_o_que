/** URL colada (ou trecho de URL do YouTube): vai direto para a fila, sem busca. */
export function looksLikeUrl(value: string): boolean {
  return /^(https?:\/\/|www\.)|youtu\.be\/|youtube(-nocookie)?\.com\//i.test(value.trim())
}

export function formatDuration(seconds: number | null): string | null {
  if (seconds == null || !Number.isFinite(seconds)) return null
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
