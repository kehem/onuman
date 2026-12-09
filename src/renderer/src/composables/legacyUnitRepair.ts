// composables/legacyUnitRepair.ts

/**
 * Before the unit tables were split by dimension, "cm" existed in the cubic table as
 * "cubic metre" and was checked before the linear table. A column width typed as "25 cm"
 * was therefore stored as 25 000 000 000 "mm" and its *_original text as "25 m³".
 *
 * Those rows can be recognised exactly: a linear field whose original is `<n> m³` and whose
 * stored value is `n * 1e9`. The value the user meant is `<n> cm`, i.e. `n * 10` mm.
 * Anything else is left untouched.
 */

const LEGACY_CUBIC_METRE_ORIGINAL = /^(\d+(?:\.\d+)?)\s*(?:m³|m3)$/i

export interface RepairedMeasurement {
  value: number
  original: string
}

export const isLegacyCubicMetreOriginal = (original: unknown): boolean =>
  typeof original === 'string' && LEGACY_CUBIC_METRE_ORIGINAL.test(original.trim())

export function repairLegacyLinear(value: unknown, original: unknown): RepairedMeasurement | null {
  const text = typeof original === 'string' ? original.trim() : ''
  const match = text.match(LEGACY_CUBIC_METRE_ORIGINAL)
  if (!match) return null

  const amount = Number(match[1])
  const numeric = Number(value)
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(numeric)) return null

  // Only the bug's fingerprint: n cubic metres stored as millimetres (1 m³ = 1e9 mm³).
  const corrupted = amount * 1e9
  if (Math.abs(numeric - corrupted) > Math.max(1, corrupted * 1e-9)) return null

  return { value: amount * 10, original: `${amount} cm` }
}
