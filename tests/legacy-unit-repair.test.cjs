const { test } = require('node:test')
const assert = require('node:assert/strict')
const { resolve } = require('node:path')

async function loadModule(entry) {
  const { build } = await import('vite')
  const result = await build({
    configFile: false,
    root: process.cwd(),
    logLevel: 'silent',
    build: {
      write: false,
      lib: { entry: resolve(entry), formats: ['cjs'] },
      rollupOptions: { external: ['vue'] }
    }
  })
  const Module = require('node:module')
  const compiled = new Module(resolve('tests/legacy-repair-component.cjs'), module)
  compiled.filename = resolve('tests/legacy-repair-component.cjs')
  compiled.paths = module.paths
  compiled._compile(result[0].output.find(item => item.type === 'chunk').code, compiled.filename)
  return compiled.exports
}

test('only the exact cm-as-cubic-metre corruption is repaired', async () => {
  const { repairLegacyLinear, isLegacyCubicMetreOriginal } = await loadModule('src/renderer/src/composables/legacyUnitRepair.ts')

  // 25 cm was saved as 25 m³ = 25 000 000 000 mm for a column width.
  assert.deepEqual(repairLegacyLinear(25000000000, '25 m³'), { value: 250, original: '25 cm' })
  assert.deepEqual(repairLegacyLinear('25000000000', '25 m³'), { value: 250, original: '25 cm' })
  assert.deepEqual(repairLegacyLinear(25500000000, '25.5 m³'), { value: 255, original: '25.5 cm' })
  assert.deepEqual(repairLegacyLinear(1000000000, '1 m3'), { value: 10, original: '1 cm' })
  assert.equal(isLegacyCubicMetreOriginal('25 m³'), true)

  // Correct data, other units and inconsistent values are left alone.
  assert.equal(repairLegacyLinear(3000, '3 m'), null)
  assert.equal(repairLegacyLinear(2500, '25 cm'), null)
  assert.equal(repairLegacyLinear(25000000000, '25 cm'), null)
  assert.equal(repairLegacyLinear(250, '25 m³'), null)
  assert.equal(repairLegacyLinear(25000000000, ''), null)
  assert.equal(repairLegacyLinear(0, '0 m³'), null)
  assert.equal(repairLegacyLinear(5000, '5 cm³'), null)
  assert.equal(isLegacyCubicMetreOriginal('5 cm³'), false)
})

test('a repaired column payload matches what the column form would send', async () => {
  const { buildRepairedColumnPayload, needsLegacyRepair } = await loadModule('src/renderer/src/composables/columnRepair.ts')

  const record = {
    id: 51, name: 'C51', column_type: 'short', type: 'Rectangle', floor: 0, quantity: '2',
    height: 300000000000, height_original: '300 m³',
    clear_cover: 4000000000, clear_cover_original: '4 m³',
    width: 25000000000, width_original: '25 m³',
    length: 400, length_original: '40 cm',
    diameter: 0, diameter_original: '',
    reinforcements: [{ rod_qty: 4, rod_diameter: 16, support: true, height: 350000000000, height_original: '350 m³' }],
    stirrups: [
      { deduction: 100, deduction_original: '10 cm', diameter: 8, diameter_original: '8 mm' },
      { deduction: 15000000000, deduction_original: '15 m³', diameter: 10, diameter_original: '10 mm' },
      { deduction: 30, deduction_original: '3 cm', diameter: 12, diameter_original: '12 mm', height: 90000000000, height_original: '90 m³' }
    ],
    imageUrl: 'photo.png', preset: false
  }

  assert.equal(needsLegacyRepair(record), true)
  const payload = buildRepairedColumnPayload(record, 42)
  assert.equal(payload.projectId, 42)
  assert.equal(payload.floor, 0)
  assert.deepEqual(
    [payload.height, payload.height_original, payload.clear_cover, payload.clear_cover_original, payload.width, payload.width_original, payload.length, payload.length_original],
    [3000, '300 cm', 40, '4 cm', 250, '25 cm', 400, '40 cm']
  )
  assert.equal(payload.quantity, 2)
  assert.deepEqual(payload.reinforcements, [{ rod_qty: 4, rod_diameter: 16, height: 3500, support: true, height_original: '350 cm' }])
  assert.deepEqual(payload.stirrups[0], { deduction: 100, diameter: 8, height: 0, deduction_original: '10 cm', diameter_original: '8 mm' })
  assert.deepEqual([payload.stirrups[1].deduction, payload.stirrups[1].deduction_original], [150, '15 cm'])
  assert.deepEqual([payload.stirrups[2].height, payload.stirrups[2].height_original, payload.stirrups[2].deduction], [900, '90 cm', 30])
  assert.equal(payload.imageUrl, 'photo.png')

  // Second pass: the repaired payload is stable and no longer needs repair.
  const repairedRecord = { ...record, ...payload }
  assert.equal(needsLegacyRepair(repairedRecord), false)
})

test('repaired payloads keep circular shapes and long-column floors', async () => {
  const { buildRepairedColumnPayload, needsLegacyRepair } = await loadModule('src/renderer/src/composables/columnRepair.ts')

  const circular = {
    id: 7, name: 'C7', column_type: 'long', type: 'Circular', floor: [3, 1],
    quantity: 1, height: 3000, height_original: '3 m',
    clear_cover: 40, clear_cover_original: '4 cm',
    width: 25000000000, width_original: '25 m³',
    length: 0, length_original: '', diameter: 5000000000, diameter_original: '5 m³',
    reinforcements: [], stirrups: []
  }
  assert.equal(needsLegacyRepair(circular), true)
  const payload = buildRepairedColumnPayload(circular, 9)
  assert.equal(payload.floor, '1,3')
  assert.deepEqual([payload.width, payload.width_original, payload.length, payload.length_original], [0, '', 0, ''])
  assert.deepEqual([payload.diameter, payload.diameter_original], [50, '5 cm'])
  assert.deepEqual(payload.reinforcements, [])
  assert.deepEqual(payload.stirrups, [])
  assert.equal(payload.type, 'Circular')
  assert.equal(payload.column_type, 'long')
})

test('fields missing from the list payload are not sent back empty', async () => {
  const { buildRepairedColumnPayload, canAutoRepairColumn, needsLegacyRepair } = await loadModule('src/renderer/src/composables/columnRepair.ts')

  const bare = {
    id: 8, name: 'C8', column_type: 'short', type: 'Rectangle', quantity: 1,
    height: 3000, height_original: '3 m',
    width: 25000000000, width_original: '25 m³',
    length: 400, length_original: '40 cm'
  }
  assert.equal(needsLegacyRepair(bare), true)
  // Without the child rows there is nothing safe to re-save automatically.
  assert.equal(canAutoRepairColumn(bare), false)
  const payload = buildRepairedColumnPayload(bare, 1)
  assert.equal('reinforcements' in payload, false)
  assert.equal('stirrups' in payload, false)
  assert.equal('imageUrl' in payload, false)
  assert.deepEqual([payload.width, payload.width_original], [250, '25 cm'])

  const complete = { ...bare, reinforcements: [], stirrups: [], imageUrl: null, preset: false }
  assert.equal(canAutoRepairColumn(complete), true)
  const completePayload = buildRepairedColumnPayload(complete, 1)
  assert.deepEqual(completePayload.reinforcements, [])
  assert.deepEqual(completePayload.stirrups, [])
  assert.equal(completePayload.imageUrl, null)
  assert.equal(completePayload.preset, false)
})
