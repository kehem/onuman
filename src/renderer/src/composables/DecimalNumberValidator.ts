export const formatNumber = (value: number | undefined | null) => {
  // API fields can be null or arrive as numeric strings. Those used to throw here
  // (value.toFixed is not a function), which blanked the whole output section instead of
  // showing the number.
  const numeric = typeof value === 'number' ? value : Number(value)
  if (value === undefined || value === null || !Number.isFinite(numeric)) return '0'
  return Number.isInteger(numeric) ? numeric.toString() : numeric.toFixed(2)
}
