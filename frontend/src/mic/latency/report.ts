import type { LatencyReport } from '../engine'

/** Acima disso quem canta começa a sentir o próprio retorno atrasado. */
export const NOTICEABLE_MS = 30

export const fmtMs = (ms: number | null) =>
  ms === null ? 'não informado' : `${ms.toFixed(1).replace('.', ',')} ms`

/** Estimativa do atraso da voz a partir do que o navegador informa (sem o teste). */
export function estimateMs(report: LatencyReport): number | null {
  if (report.outputMs === null && report.baseMs === null) return null
  const app = report.stages.reduce((sum, s) => sum + s.ms, 0)
  return (report.baseMs ?? 0) + (report.outputMs ?? 0) + (report.inputMs ?? 0) + app
}
