/** URL colada (ou trecho de URL do YouTube): vai direto para a fila, sem busca. */
export function looksLikeUrl(value: string): boolean {
  return /^(https?:\/\/|www\.)|youtu\.be\/|youtube(-nocookie)?\.com\//i.test(value.trim())
}
