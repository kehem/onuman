const { test } = require('node:test')
const assert = require('node:assert/strict')
const { resolve } = require('node:path')

async function loadConverter() {
  const { build } = await import('vite')
  const result = await build({
    configFile: false,
    root: process.cwd(),
    logLevel: 'silent',
    build: {
      write: false,
      lib: { entry: resolve('src/renderer/src/composables/useUnitConverter.ts'), formats: ['cjs'] },
      rollupOptions: { external: ['vue', 'pinia'] }
    }
  })
  const Module = require('node:module')
  const compiled = new Module(resolve('tests/unit-converter-component.cjs'), module)
  compiled.filename = resolve('tests/unit-converter-component.cjs')
  compiled.paths = module.paths
  compiled._compile(result[0].output.find(item => item.type === 'chunk').code, compiled.filename)
  return compiled.exports
}

test('linear centimetres convert as centimetres, never as cubic metres', async () => {
  const { useUnitConverter } = await loadConverter()
  const { convertToMm, originalInputs } = useUnitConverter()

  // The reported bug: "25 cm" was read from the cubic table ("cm" = cubic metre)
  // and became 25 000 000 000 mm³ for a column width.
  assert.deepEqual(convertToMm('25 cm', 'width'), { result: '250.00 mm', originalInputs: '25 cm' })
  assert.equal(originalInputs.value.width, '25 cm')
  assert.deepEqual(convertToMm('25cm', 'width'), { result: '250.00 mm', originalInputs: '25 cm' })
  assert.deepEqual(convertToMm('1.5 cm', 'width'), { result: '15.00 mm', originalInputs: '1.5 cm' })
  assert.deepEqual(convertToMm('3 cm', 'clearCover'), { result: '30.00 mm', originalInputs: '3 cm' })
  assert.deepEqual(convertToMm('10 cm 2 mm', 'width'), { result: '102.00 mm', originalInputs: '10 cm 2 mm' })
})

test('a bare number uses the selected default unit', async () => {
  const { useUnitConverter } = await loadConverter()
  const { convertToMm } = useUnitConverter()

  assert.deepEqual(convertToMm('25', 'width', 'cm'), { result: '250.00 mm', originalInputs: '25 cm' })
  assert.deepEqual(convertToMm('25', 'width', 'mm'), { result: '25.00 mm', originalInputs: '25 mm' })
  assert.deepEqual(convertToMm('3', 'height', 'm'), { result: '3000.00 mm', originalInputs: '3 m' })
  assert.deepEqual(convertToMm('4', 'height', 'ft'), { result: '1219.20 mm', originalInputs: '4 ft' })
  assert.deepEqual(convertToMm('10', 'area', 'sft'), { result: '929030.40 mm²', originalInputs: '10 ft²' })
  assert.deepEqual(convertToMm('10', 'volume', 'cft'), { result: '283168465.92 mm³', originalInputs: '10 ft³' })
})

test('linear, square and cubic units stay unambiguous', async () => {
  const { useUnitConverter } = await loadConverter()
  const { convertToMm } = useUnitConverter()

  assert.deepEqual(convertToMm('4ft 2in', 'height'), { result: '1270.00 mm', originalInputs: '4 ft 2 in' })
  assert.deepEqual(convertToMm(`4' 2"`, 'height'), { result: '1270.00 mm', originalInputs: '4 ft 2 in' })
  assert.deepEqual(convertToMm('5 m', 'height'), { result: '5000.00 mm', originalInputs: '5 m' })
  assert.deepEqual(convertToMm('12 in', 'height'), { result: '304.80 mm', originalInputs: '12 in' })
  assert.deepEqual(convertToMm('12 inches', 'height'), { result: '304.80 mm', originalInputs: '12 in' })
  assert.deepEqual(convertToMm('5 feet', 'height'), { result: '1524.00 mm', originalInputs: '5 ft' })
  assert.deepEqual(convertToMm('2 yd', 'height'), { result: '1828.80 mm', originalInputs: '2 yd' })
  assert.deepEqual(convertToMm('2 yards', 'height'), { result: '1828.80 mm', originalInputs: '2 yd' })
  assert.deepEqual(convertToMm('3 sfeet', 'area'), { result: '278709.12 mm²', originalInputs: '3 ft²' })
  assert.deepEqual(convertToMm('3 cfeet', 'volume'), { result: '84950539.78 mm³', originalInputs: '3 ft³' })
  assert.deepEqual(convertToMm('10 sft', 'area'), { result: '929030.40 mm²', originalInputs: '10 ft²' })
  assert.deepEqual(convertToMm('10 sqft', 'area'), { result: '929030.40 mm²', originalInputs: '10 ft²' })
  assert.deepEqual(convertToMm('2 cft', 'volume'), { result: '56633693.18 mm³', originalInputs: '2 ft³' })
  assert.deepEqual(convertToMm('2 cum', 'volume'), { result: '2000000000.00 mm³', originalInputs: '2 m³' })
  assert.deepEqual(convertToMm('2 cbm', 'volume'), { result: '2000000000.00 mm³', originalInputs: '2 m³' })
  assert.deepEqual(convertToMm('2 m³', 'volume'), { result: '2000000000.00 mm³', originalInputs: '2 m³' })
  assert.deepEqual(convertToMm('500 cmm', 'volume'), { result: '500.00 mm³', originalInputs: '500 mm³' })
  assert.deepEqual(convertToMm('500 ccm', 'volume'), { result: '500000.00 mm³', originalInputs: '500 cm³' })
  assert.deepEqual(convertToMm('10 sm', 'area'), { result: '10000000.00 mm²', originalInputs: '10 m²' })
})

test('invalid and mixed input is rejected instead of silently converted', async () => {
  const { useUnitConverter } = await loadConverter()
  const { convertToMm } = useUnitConverter()

  assert.equal(convertToMm('   ', 'height').result, null)
  assert.equal(convertToMm('10 ft 5 sft', 'height').result, null)
  assert.equal(convertToMm('10 xyz', 'height').result, null)
  assert.match(convertToMm('10 xyz', 'height').originalInputs, /Unrecognized unit/)
})

test('a display value is read as millimetres even when it carries its unit', async () => {
  const { toMillimetres } = await loadConverter()

  // The reported bug: a footing saved as 3 ft 6 in was posted as 3 (mm) because the box holds
  // the text the user typed and parseFloat stops at the first space.
  assert.equal(toMillimetres('3 ft 6 in', 'width'), 1066.8)
  assert.equal(toMillimetres('12 in', 'height'), 304.8)
  assert.equal(toMillimetres('5 ft', 'length'), 1524)
  assert.equal(toMillimetres('1066.8 mm', 'width'), 1066.8)
  assert.equal(toMillimetres('12', 'height'), 12)
  // Nothing usable reads as zero, never NaN.
  assert.equal(toMillimetres('', 'height'), 0)
  assert.equal(toMillimetres(null, 'height'), 0)
  assert.equal(toMillimetres('abc', 'height'), 0)
  // Square and cubic text keeps its dimension.
  assert.equal(toMillimetres('10 sft', 'area'), 929030.4)
  assert.equal(toMillimetres('2 cft', 'volume'), 56633693.18)
})
