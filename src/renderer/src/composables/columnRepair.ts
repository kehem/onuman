// composables/columnRepair.ts
import { repairLegacyLinear } from './legacyUnitRepair'

/**
 * Columns saved before the cm/cubic-metre fix still hold corrupted millimetre values, so the
 * area and volume the server derived from them stay wrong until the record is saved again.
 * This module recognises those rows and rebuilds the update payload the column form would send.
 */

type AnyRecord = Record<string, any>

const numberOrZero = (value: unknown): number => {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : 0
}

const measure = (value: unknown, original: unknown) => {
  const repaired = repairLegacyLinear(value, original)
  if (repaired) return repaired
  return {
    value: numberOrZero(value),
    original: typeof original === 'string' ? original.trim() : ''
  }
}

const pair = (value: unknown, original: unknown): [unknown, unknown] => [value, original]

const measurementPairs = (record: AnyRecord): [unknown, unknown][] => [
  pair(record.height, record.height_original),
  pair(record.clear_cover, record.clear_cover_original),
  pair(record.width, record.width_original),
  pair(record.length, record.length_original),
  pair(record.diameter, record.diameter_original),
  ...(Array.isArray(record.reinforcements)
    ? record.reinforcements.map((reinforcement: AnyRecord) =>
        pair(reinforcement?.height, reinforcement?.height_original)
      )
    : []),
  ...(Array.isArray(record.stirrups)
    ? record.stirrups.flatMap((stirrup: AnyRecord) => [
        pair(stirrup?.deduction, stirrup?.deduction_original),
        pair(stirrup?.diameter, stirrup?.diameter_original),
        pair(stirrup?.height, stirrup?.height_original)
      ])
    : [])
]

export const needsLegacyRepair = (record: AnyRecord | null | undefined): boolean =>
  !!record &&
  record.id !== null &&
  record.id !== undefined &&
  !record.preset &&
  measurementPairs(record).some(([value, original]) => repairLegacyLinear(value, original) !== null)

const floorValue = (record: AnyRecord, isLong: boolean): number | string => {
  if (!isLong) return 0
  if (Array.isArray(record.floor)) {
    return [...record.floor]
      .filter(value => value !== '' && value !== null && value !== undefined)
      .sort((a, b) => Number(a) - Number(b))
      .join(',')
  }
  return String(record.floor ?? '')
}

// Re-saving a record replaces the rows it carries, so only records whose reinforcements and
// stirrups were returned by the list endpoint are repaired automatically. Missing values are
// left out of the payload entirely instead of being sent as empty/null.
export const canAutoRepairColumn = (record: AnyRecord | null | undefined): boolean =>
  needsLegacyRepair(record) &&
  Array.isArray(record?.reinforcements) &&
  Array.isArray(record?.stirrups)

// Mirrors the payload built by ColumnInputs.getFormDataJson, with the repaired measurements.
export const buildRepairedColumnPayload = (record: AnyRecord, projectId: number) => {
  const isCircular = record.type === 'Circular'
  const isLong = record.column_type === 'long'
  const height = measure(record.height, record.height_original)
  const clearCover = measure(record.clear_cover, record.clear_cover_original)
  const width = measure(record.width, record.width_original)
  const length = measure(record.length, record.length_original)
  const diameter = measure(record.diameter, record.diameter_original)

  const payload: Record<string, any> = {
    projectId,
    selectedPile: record.name || '',
    floor: floorValue(record, isLong),
    column_type: record.column_type || 'short',
    type: record.type || 'Rectangle',
    name: record.name || '',
    quantity: numberOrZero(record.quantity),
    height: height.value,
    height_original: height.original,
    clear_cover: clearCover.value,
    clear_cover_original: clearCover.original,
    width: isCircular ? 0 : width.value,
    width_original: isCircular ? '' : width.original,
    length: isCircular ? 0 : length.value,
    length_original: isCircular ? '' : length.original,
    diameter: isCircular ? diameter.value : 0,
    diameter_original: isCircular ? diameter.original : '',
  }

  if (Array.isArray(record.reinforcements)) {
    payload.reinforcements = record.reinforcements.map((reinforcement: AnyRecord) => {
      const rodHeight = measure(reinforcement?.height, reinforcement?.height_original)
      return {
        rod_qty: numberOrZero(reinforcement?.rod_qty),
        rod_diameter: numberOrZero(reinforcement?.rod_diameter),
        height: rodHeight.value,
        support: !!reinforcement?.support,
        height_original: rodHeight.original
      }
    })
  }

  if (Array.isArray(record.stirrups)) {
    payload.stirrups = record.stirrups.map((stirrup: AnyRecord, index: number) => {
      const deduction = measure(stirrup?.deduction, stirrup?.deduction_original)
      const rodDiameter = measure(stirrup?.diameter, stirrup?.diameter_original)
      if (index < 2) {
        return {
          deduction: deduction.value,
          diameter: rodDiameter.value,
          height: 0,
          deduction_original: deduction.original,
          diameter_original: rodDiameter.original
        }
      }
      const stirrupHeight = measure(stirrup?.height ?? stirrup?.length, stirrup?.height_original)
      return {
        deduction: deduction.value,
        diameter: rodDiameter.value,
        height: stirrupHeight.value,
        deduction_original: deduction.original,
        diameter_original: rodDiameter.original,
        length_original: typeof stirrup?.length_original === 'string' ? stirrup.length_original : '',
        weight_original: typeof stirrup?.weight_original === 'string' ? stirrup.weight_original : '',
        height_original: stirrupHeight.original
      }
    })
  }

  if ('imageUrl' in record) payload.imageUrl = record.imageUrl ?? null
  if ('preset' in record) payload.preset = !!record.preset

  return payload
}
