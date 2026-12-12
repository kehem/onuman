const { test } = require('node:test')
const assert = require('node:assert/strict')
const { resolve } = require('node:path')

// Repairing rows that were saved while the dimension boxes still held text like "3 ft 6 in".
// Their stored millimetres are the leading number (3 mm), which is why the overview shows an
// area/volume of 0.00 for a footing that is 3 ft 6 in square.
async function loadRepair() {
  const { build } = await import('vite')
  const result = await build({
    configFile: false,
    root: process.cwd(),
    logLevel: 'silent',
    build: {
      write: false,
      lib: { entry: resolve('src/renderer/src/composables/footingRepair.ts'), formats: ['cjs'] },
      rollupOptions: { external: ['vue', 'pinia'] }
    }
  })
  const Module = require('node:module')
  const compiled = new Module(resolve('tests/footing-repair-component.cjs'), module)
  compiled.filename = resolve('tests/footing-repair-component.cjs')
  compiled.paths = module.paths
  compiled._compile(result[0].output.find(item => item.type === 'chunk').code, compiled.filename)
  return compiled.exports
}

const corrupted = () => ({
  id: 6,
  projectId: 42,
  name: 'footing(R)-12 in-5 in',
  type: 'Rectangle',
  quantity: 4,
  height: 12,
  height_original: '12 in',
  width: 3,
  width_original: '3 ft 6 in',
  length: 3,
  length_original: '3 ft 6 in',
  diameter: 0,
  diameter_original: '',
  footing_base: 0,
  footing_base_original: '',
  preset: false,
  reinforcements: [
    {
      horizontal: 0,
      vertical: 0,
      horizontal_original: '',
      vertical_original: '',
      horizontal_diameter: 10,
      vertical_diameter: 10,
      support: false
    }
  ],
  stirrups: []
})

test('a footing whose stored millimetres disagree with its text is detected, a correct one is not', async () => {
  const { needsFootingRepair, canAutoRepairFooting } = await loadRepair()

  assert.equal(needsFootingRepair(corrupted()), true)
  assert.equal(canAutoRepairFooting(corrupted()), true)

  // 12 in really is 304.8 mm and 3 ft 6 in really is 1066.8 mm: nothing to do.
  const correct = { ...corrupted(), height: 304.8, width: 1066.8, length: 1066.8 }
  assert.equal(needsFootingRepair(correct), false)
  assert.equal(canAutoRepairFooting(correct), false)

  // Presets are templates, not measurements of this project.
  assert.equal(needsFootingRepair({ ...corrupted(), preset: true }), false)
  // Without an id there is no row to update.
  assert.equal(needsFootingRepair({ ...corrupted(), id: null }), false)
  // No original text means the stored number is all we have.
  assert.equal(
    needsFootingRepair({ ...corrupted(), height_original: '', width_original: '', length_original: '' }),
    false
  )
  // Missing child rows would be wiped by a re-save, so those are left for a manual edit.
  assert.equal(canAutoRepairFooting({ ...corrupted(), reinforcements: undefined }), false)
})

test('the repaired payload carries the measurements the original text describes', async () => {
  const { buildRepairedFootingPayload } = await loadRepair()
  const payload = buildRepairedFootingPayload(corrupted(), 42)

  assert.equal(payload.projectId, 42)
  assert.equal(payload.name, 'footing(R)-12 in-5 in')
  assert.equal(payload.selectedFooting, 'footing(R)-12 in-5 in')
  assert.equal(payload.type, 'Rectangle')
  assert.equal(payload.quantity, 4)
  assert.equal(payload.height, 304.8)
  assert.equal(payload.width, 1066.8)
  assert.equal(payload.length, 1066.8)
  // 12.25 ft² in mm², so the server stores a real area instead of 9 mm².
  assert.equal(Number((payload.width * payload.length).toFixed(2)), 1138062.24)
  assert.equal(payload.height_original, '12 in')
  assert.equal(payload.width_original, '3 ft 6 in')
  assert.equal(payload.length_original, '3 ft 6 in')
  assert.equal(Array.isArray(payload.stirrups), true)
  assert.equal(payload.stirrup_action, false)
  assert.deepEqual(payload.reinforcements, [
    {
      horizontal: 0,
      vertical: 0,
      horizontal_original: '',
      vertical_original: '',
      horizontal_diameter: 10,
      vertical_diameter: 10,
      support: false
    }
  ])
})

test('a circular footing keeps its diameter and sends no rectangle dimensions', async () => {
  const { buildRepairedFootingPayload } = await loadRepair()
  const payload = buildRepairedFootingPayload(
    {
      ...corrupted(),
      type: 'Circular',
      diameter: 12,
      diameter_original: '24 in',
      width: 0,
      width_original: '',
      length: 0,
      length_original: ''
    },
    42
  )

  assert.equal(payload.type, 'Circular')
  assert.equal(payload.diameter, 609.6)
  assert.equal(payload.diameter_original, '24 in')
  assert.equal(payload.width, 0)
  assert.equal(payload.length, 0)
  assert.equal(payload.width_original, '')
  assert.equal(payload.length_original, '')
})

test('child rows that the list endpoint did not return are left out of the payload', async () => {
  const { buildRepairedFootingPayload } = await loadRepair()
  const payload = buildRepairedFootingPayload({ ...corrupted(), stirrups: undefined }, 42)

  assert.equal('stirrups' in payload, false)
  assert.equal('stirrup_action' in payload, false)
})
