// composables/useUnitConverter.ts
import { ref } from 'vue'
import { useUnitStore } from '../stores/unitStore'

/**
 * Unit tokens are grouped by dimension so the same letters can never mean two
 * different things. The old tables had "cm" in both the linear list (centimetre)
 * and the cubic list (cubic metre) and the cubic table was checked first, so a
 * column width typed as "25 cm" was stored as 25 000 000 000 mm³. A linear token
 * always wins now and cubic metres are written "cum", "cbm", "m3" or "m³".
 */

// Linear units to mm
const unitToMm: Record<string, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  inch: 25.4,
  inches: 25.4,
  ft: 304.8,
  feet: 304.8,
  feets: 304.8,
  yd: 914.4,
  yard: 914.4,
  yards: 914.4
}

// Square units to mm²
const unitToMm2: Record<string, number> = {
  smm: 1,
  scm: 100,
  sm: 1000000,
  sin: 645.16,
  sinch: 645.16,
  sinches: 645.16,
  sft: 92903.04,
  sfeet: 92903.04,
  sfeets: 92903.04,
  syd: 836127.36,
  syard: 836127.36,
  syards: 836127.36
}

// Cubic units to mm³
const unitToMm3: Record<string, number> = {
  cmm: 1,
  ccm: 1000,
  cum: 1000000000,
  cbm: 1000000000,
  cin: 16387.064,
  cinch: 16387.064,
  cinches: 16387.064,
  cft: 28316846.592,
  cfeet: 28316846.592,
  cfeets: 28316846.592,
  cyd: 764554857.984,
  cyard: 764554857.984,
  cyards: 764554857.984
}

// Alternate spellings (word forms, typed exponents, "sqft", "cbm", ...) mapped to a
// canonical token, so the same unit is always displayed the same way.
const unitAliases: Record<string, string> = {
  inch: 'in', inches: 'in',
  feet: 'ft', feets: 'ft',
  yard: 'yd', yards: 'yd',
  sinch: 'sin', sinches: 'sin',
  sfeet: 'sft', sfeets: 'sft',
  syard: 'syd', syards: 'syd',
  cinch: 'cin', cinches: 'cin',
  cfeet: 'cft', cfeets: 'cft',
  cyard: 'cyd', cyards: 'cyd',
  'mm²': 'smm', mm2: 'smm', sqmm: 'smm',
  'cm²': 'scm', cm2: 'scm', sqcm: 'scm',
  'm²': 'sm', m2: 'sm', sqm: 'sm',
  'in²': 'sin', in2: 'sin', sqin: 'sin',
  'ft²': 'sft', ft2: 'sft', sqft: 'sft',
  'yd²': 'syd', yd2: 'syd', sqyd: 'syd',
  'mm³': 'cmm', mm3: 'cmm',
  'cm³': 'ccm', cm3: 'ccm',
  'm³': 'cum', m3: 'cum', cum: 'cum', cbm: 'cum',
  'in³': 'cin', in3: 'cin',
  'ft³': 'cft', ft3: 'cft',
  'yd³': 'cyd', yd3: 'cyd'
}

// How a canonical token is shown back to the user.
const displayUnits: Record<string, string> = {
  mm: 'mm', cm: 'cm', m: 'm', in: 'in', ft: 'ft', yd: 'yd',
  smm: 'mm²', scm: 'cm²', sm: 'm²', sin: 'in²', sft: 'ft²', syd: 'yd²',
  cmm: 'mm³', ccm: 'cm³', cum: 'm³', cin: 'in³', cft: 'ft³', cyd: 'yd³'
}

const allowedUnits =
  'Linear: mm, cm, m, in, ft, yd; Square: smm, scm, sm, sin, sft, syd (mm², cm², m², in², ft², yd²); ' +
  'Cubic: cmm, ccm, cum, cin, cft, cyd (mm³, cm³, m³, in³, ft³, yd³).'

type Dimension = 1 | 2 | 3

interface ResolvedUnit {
  unit: string
  dimension: Dimension
}

const resolveUnit = (raw: string): ResolvedUnit | null => {
  const token = (raw || '').trim().toLowerCase().replace(/\.$/, '')
  if (!token) return null
  const unit = unitAliases[token] ?? token
  if (unit in unitToMm) return { unit, dimension: 1 }
  if (unit in unitToMm2) return { unit, dimension: 2 }
  if (unit in unitToMm3) return { unit, dimension: 3 }
  return null
}

const unitFactor = ({ unit, dimension }: ResolvedUnit): number =>
  dimension === 1 ? unitToMm[unit] : dimension === 2 ? unitToMm2[unit] : unitToMm3[unit]

const dimensionSuffix = (dimension: Dimension): string =>
  dimension === 1 ? 'mm' : dimension === 2 ? 'mm²' : 'mm³'

export function useUnitConverter() {
  const originalInputs = ref<Record<string, string>>({})

  const convertToMm = (
    input: string,
    name: string,
    defaultUnit?: string
  ): { result: string | null; originalInputs: string } => {
    const fail = (message: string) => {
      originalInputs.value[name] = message
      return { result: null, originalInputs: originalInputs.value[name] }
    }

    if (!input?.trim()) {
      return fail('Input is required e.g. 5ft 2in or 10sft or 5cyd')
    }

    const trimmed = input.trim()

    // Handle feet and inches like 4' 5" (only for linear measurements)
    const feetInchMatch = trimmed.match(/^(\d+(?:\.\d+)?)[′']\s*(\d*(?:\.\d+)?)?["″]?$/)
    if (feetInchMatch) {
      const feet = parseFloat(feetInchMatch[1])
      const inches = feetInchMatch[2] ? parseFloat(feetInchMatch[2]) : 0
      const mm = feet * unitToMm.ft + inches * unitToMm.in
      originalInputs.value[name] = `${feet} ft${inches > 0 ? ` ${inches} in` : ''}`
      return { result: `${mm.toFixed(2)} mm`, originalInputs: originalInputs.value[name] }
    }

    // Check if input is just a number (no units specified)
    const numberOnlyMatch = trimmed.match(/^\d+(?:\.\d+)?$/)
    if (numberOnlyMatch && defaultUnit) {
      const val = parseFloat(trimmed)
      const resolved = resolveUnit(defaultUnit)
      if (!resolved) {
        return fail(`Unrecognized default unit: "${defaultUnit}". Allowed units: ${allowedUnits}`)
      }
      const total = val * unitFactor(resolved)
      originalInputs.value[name] = `${val} ${displayUnits[resolved.unit]}`
      return {
        result: `${total.toFixed(2)} ${dimensionSuffix(resolved.dimension)}`,
        originalInputs: originalInputs.value[name]
      }
    }

    const parts = trimmed
      .replace(/(\d)([a-zA-Z])/g, '$1 $2')
      .split(/\s+/)
      .filter(Boolean)

    let totalLinear = 0
    let totalSquare = 0
    let totalCubic = 0
    let hasLinear = false
    let hasSquare = false
    let hasCubic = false
    const formattedParts: string[] = []

    for (let i = 0; i < parts.length; i += 2) {
      const val = parseFloat(parts[i])

      if (isNaN(val)) {
        return fail(`Invalid number: "${parts[i]}".`)
      }

      // A value without a unit is read as millimetres (unchanged behaviour).
      const resolved = parts[i + 1] ? resolveUnit(parts[i + 1]) : { unit: 'mm', dimension: 1 as Dimension }
      if (!resolved) {
        return fail(`Unrecognized unit: "${parts[i + 1]}". Allowed units: ${allowedUnits}`)
      }

      if (resolved.dimension === 3) {
        totalCubic += val * unitFactor(resolved)
        hasCubic = true
      } else if (resolved.dimension === 2) {
        totalSquare += val * unitFactor(resolved)
        hasSquare = true
      } else {
        totalLinear += val * unitFactor(resolved)
        hasLinear = true
      }

      formattedParts.push(`${val} ${displayUnits[resolved.unit]}`)
    }

    // Check if mixing different unit types
    const typeCount = [hasLinear, hasSquare, hasCubic].filter(Boolean).length
    if (typeCount > 1) {
      return fail('Cannot mix linear, square, and cubic units in the same input.')
    }

    originalInputs.value[name] = formattedParts.join(' ')

    if (hasCubic) {
      return { result: `${totalCubic.toFixed(2)} mm³`, originalInputs: originalInputs.value[name] }
    }
    if (hasSquare) {
      return { result: `${totalSquare.toFixed(2)} mm²`, originalInputs: originalInputs.value[name] }
    }
    return { result: `${totalLinear.toFixed(2)} mm`, originalInputs: originalInputs.value[name] }
  }

  return { convertToMm, originalInputs }
}

/**
 * Read the text shown in an input box ("3 ft 6 in", "1066.8 mm", "12") as a number in the
 * base unit (mm / mm² / mm³). Forms keep the text the user typed in the box so the panel can
 * show it again, but `parseFloat` on that text silently reads "3 ft 6 in" as 3 mm - which is
 * how a footing saved as 3 ft 6 in ended up with an area of 9 mm². Anything sent to the
 * server must go through here so the units in the box are always interpreted.
 */
export const toMillimetres = (
  input: string | number | null | undefined,
  name = 'value',
  defaultUnit: string = unitStoreUnit()
): number => {
  const text = input === null || input === undefined ? '' : String(input).trim()
  if (!text) return 0

  const { result } = useUnitConverter().convertToMm(text, name, defaultUnit)
  if (result === null) return 0

  const value = parseFloat(result)
  return Number.isFinite(value) ? value : 0
}

// The panel's unit switcher decides what a bare number means ("12" = 12 ft when ft is
// selected). Outside an app (tests without pinia) millimetres is the same default the
// converter component uses.
const unitStoreUnit = (): string => {
  try {
    return useUnitStore().targetUnit || 'mm'
  } catch {
    return 'mm'
  }
}
