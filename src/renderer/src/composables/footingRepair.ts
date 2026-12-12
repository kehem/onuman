// composables/footingRepair.ts
//
// Footings saved before the unit-aware serialization kept the text the user typed in the box
// ("3 ft 6 in") but the value that was posted came from `parseFloat` on that text, i.e. 3 mm.
// The server then computed area = 3 mm x 3 mm and volume from it, so the row shows 0.00 area /
// 0.00 volume even though its original text still describes the real footing.
//
// Everything here is derived from what the record already contains: the original text is parsed
// with the same converter the input panel uses, so no measurement has to be guessed.
import { toMillimetres } from './useUnitConverter'

type AnyRecord = Record<string, any>

// A stored value is "wrong" when the text it was typed as converts to something else - more
// than 1% away, to leave room for rounding ("12 in" -> 304.8 mm).
const isMismatch = (value: unknown, original: unknown): boolean => {
  if (typeof original !== 'string' || !original.trim()) return false
  const stored = Number(value)
  const expected = toMillimetres(original, 'repair')
  if (!Number.isFinite(expected) || expected <= 0) return false
  if (!Number.isFinite(stored) || stored <= 0) return true
  return Math.abs(stored - expected) / expected > 0.01
}

const pairs = (record: AnyRecord): [unknown, unknown][] => {
  const list: [unknown, unknown][] = [
    [record.height, record.height_original],
    [record.width, record.width_original],
    [record.length, record.length_original],
    [record.diameter, record.diameter_original],
    [record.footing_base, record.footing_base_original]
  ]
  if (Array.isArray(record.reinforcements)) {
    record.reinforcements.forEach((reinforcement: AnyRecord) => {
      list.push([reinforcement?.horizontal, reinforcement?.horizontal_original])
      list.push([reinforcement?.vertical, reinforcement?.vertical_original])
    })
  }
  return list
}

export const needsFootingRepair = (record: AnyRecord | null | undefined): boolean =>
  !!record &&
  record.id !== null &&
  record.id !== undefined &&
  !record.preset &&
  pairs(record).some(([value, original]) => isMismatch(value, original))

// Re-saving a record replaces the rows it carries, so only records whose reinforcements came
// back from the list endpoint are repaired automatically.
export const canAutoRepairFooting = (record: AnyRecord | null | undefined): boolean =>
  needsFootingRepair(record) && Array.isArray(record?.reinforcements)

// The measurement the user actually typed, falling back to the stored number when the record
// has no original text (old rows and presets).
const measure = (value: unknown, original: unknown) => {
  const stored = Number(value)
  const fromText = typeof original === 'string' && original.trim() ? toMillimetres(original, 'repair') : 0
  if (fromText > 0) return fromText
  return Number.isFinite(stored) ? stored : 0
}

// Mirrors the payload built by FootingInputs.getFormDataJson, with the repaired measurements.
export const buildRepairedFootingPayload = (record: AnyRecord, projectId: number) => {
  const isCircle = record.type === 'Circular' || record.type === 'Circle'
  const hasWidth = !isCircle
  const hasLength = record.type === 'Rectangle'

  const payload: Record<string, any> = {
    projectId,
    selectedFooting: record.name || '',
    type: isCircle ? 'Circular' : record.type === 'Trapezoid' ? 'Trapezoid' : 'Rectangle',
    name: record.name || '',
    quantity: Number(record.quantity) || 0,
    height: measure(record.height, record.height_original),
    height_original: typeof record.height_original === 'string' ? record.height_original : '',
    width: hasWidth ? measure(record.width, record.width_original) : 0,
    length: hasLength ? measure(record.length, record.length_original) : 0,
    width_original: hasWidth && typeof record.width_original === 'string' ? record.width_original : '',
    length_original: hasLength && typeof record.length_original === 'string' ? record.length_original : '',
    diameter: measure(record.diameter, record.diameter_original),
    diameter_original: typeof record.diameter_original === 'string' ? record.diameter_original : '',
    footing_base: measure(record.footing_base, record.footing_base_original),
    footing_base_original:
      typeof record.footing_base_original === 'string' ? record.footing_base_original : ''
  }

  if (Array.isArray(record.reinforcements)) {
    payload.reinforcements = record.reinforcements.map((reinforcement: AnyRecord) => ({
      horizontal: measure(reinforcement?.horizontal, reinforcement?.horizontal_original),
      vertical: measure(reinforcement?.vertical, reinforcement?.vertical_original),
      horizontal_original:
        typeof reinforcement?.horizontal_original === 'string' ? reinforcement.horizontal_original : '',
      vertical_original:
        typeof reinforcement?.vertical_original === 'string' ? reinforcement.vertical_original : '',
      horizontal_diameter: Number(reinforcement?.horizontal_diameter) || 0,
      vertical_diameter: Number(reinforcement?.vertical_diameter) || 0,
      support: !!reinforcement?.support
    }))
  }

  if (Array.isArray(record.stirrups)) {
    payload.stirrup_action = record.stirrups.length > 0
    payload.stirrups = record.stirrups.map((stirrup: AnyRecord) => ({
      deduction: Number(stirrup?.deduction) || 0,
      diameter: Number(stirrup?.diameter) || 0,
      height: Number(stirrup?.height) || 0,
      deduction_original: typeof stirrup?.deduction_original === 'string' ? stirrup.deduction_original : '',
      diameter_original: typeof stirrup?.diameter_original === 'string' ? stirrup.diameter_original : ''
    }))
  }

  if ('imageUrl' in record) payload.imageUrl = record.imageUrl ?? null
  if ('preset' in record) payload.preset = !!record.preset

  return payload
}
