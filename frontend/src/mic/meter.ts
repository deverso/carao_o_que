/** Faixa do medidor: de −60 dBFS (vazio) a 0 dBFS (cheio). */
export const METER_FLOOR_DB = -60
/** Acima disso a entrada está perto de saturar: baixe o ganho na interface. */
export const CLIP_WARN_DB = -3

export function meterFraction(db: number | undefined): number {
  if (db === undefined || !Number.isFinite(db)) return 0
  return Math.min(1, Math.max(0, (db - METER_FLOOR_DB) / -METER_FLOOR_DB))
}
