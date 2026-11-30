/* eslint-disable @typescript-eslint/no-require-imports */
//
// Final report document + preview tests.
//
// The workbook writer itself lives in the Django backend
// (report_engine/workbook.py, mirrored here by the edge-case checks).
// This suite pins down the document contract the preview consumes:
// part bands, items, measurements, totals, rates, cost rows and the
// reinforcement block, using a collected project fixture.

const { test } = require('node:test')
const assert = require('node:assert/strict')

require('ts-node').register({
  transpileOnly: true,
  compilerOptions: { module: 'CommonJS', moduleResolution: 'node' }
})

const { resolveDisplay, pruneRows, formatQty, formatMoney } = require(
  '../src/renderer/src/pages/Reports/Utils/workbookDisplay.ts'
)

const bar = (dia, no, weight) => ({
  kind: 'reinforcement',
  diameter: dia,
  no,
  length: null,
  weight
})

const concrete = (label, no, l, w, h, volume, bars = [], stirrups = []) => ({
  label,
  no,
  l,
  w,
  h,
  area: 0,
  volume,
  kind: '',
  floor: null,
  reinforcement: { bars, stirrups }
})

// DOCUMENT SHAPED LIKE THE REFERENCE SHEET (PARTS A / B, MATERIALS, RODS)
const document = {
  currency: 'Tk',
  rows: [
    { k: 'part', label: 'Part A : Site preparation ,Excavation cost with labour', part: 'part_a' },
    { k: 'item', sl: 1, desc: 'Earth work in excavation in all kinds of soil ...' },
    { k: 'm', label: 'Building Area', no: 1, l: 198, w: 1, unit: 'SQM' },
    { k: 't', unit: 'SQM' },
    { k: 'rate', rate: 19, unit: 'SQM', per: true },
    { k: 'cost' },
    { k: 'part_total', label: 'Total Amount for Site preparation ,Excavation Works =' },
    { k: 'part', label: 'Part B : Construction Materials ', part: 'part_b' },
    { k: 'item', sl: 1, desc: 'RCC WORKS: 1:1.25:2.5 (measured on gross concrete section)' },
    { k: 'sub', label: 'Footing ' },
    { k: 'm', label: 'F1', no: 4, l: 3.6, w: 3.6, h: 2, unit: 'CFT' },
    { k: 'm', label: 'F2', no: 3, l: 4, w: 4, h: 2, unit: 'CFT' },
    { k: 't', unit: 'CFT' },
    { k: 'mat', label: 'Cement', qty: 35.83, unit: 'Bags', notes: 'Materials' },
    { k: 'mat', label: 'Sand', qty: 87.86, unit: 'CFT' },
    { k: 'rate', label: 'Cement', rate: 570, unit: 'Bag', per: true },
    { k: 'rate', label: 'Sand', rate: 70, unit: 'CFT', per: true },
    { k: 'cost' },
    { k: 'item', sl: 2, desc: 'Supplying, fabrication and fixing ... deformed bar reinforcement' },
    { k: 'sub', label: 'Footing' },
    { k: 'm', label: 'F1', no: 8, l: '16mm', qty: 120, unit: 'kg' },
    { k: 't', unit: 'kg' },
    { k: 'rate', label: 'Rod', rate: 121, unit: 'kg', per: true },
    { k: 'cost' },
    { k: 'part_total', label: 'Total Amount for Civil Materials =' }
  ],
  summary: []
}

test('final report keeps the reference part bands and their closing totals', () => {
  const { rows } = resolveDisplay(document)
  const parts = rows.filter((entry) => entry.row.k === 'part').map((entry) => entry.row.label)
  assert.deepEqual(parts, [
    'Part A : Site preparation ,Excavation cost with labour',
    'Part B : Construction Materials '
  ])
  const totals = rows.filter((entry) => entry.row.k === 'part_total')
  assert.equal(totals.length, 2)
  assert.equal(totals[0].amount, 3762, '198 SQM x 19 = 3762')
})

test('concrete measurements and materials resolve like the workbook formulas', () => {
  const { rows } = resolveDisplay(document)
  const measures = rows.filter((entry) => entry.row.k === 'm')
  const footingRows = measures.filter((entry) => entry.row.label === 'F1')
  assert.equal(footingRows[0].qty, 103.68, '4 x 3.6 x 3.6 x 2 = 103.68 CFT')
  assert.equal(footingRows[0].showX1, true)
  assert.equal(footingRows[0].showX3, true)

  const total = rows.filter((entry) => entry.row.k === 't')[1]
  assert.equal(total.qty, 199.68, '103.68 + 96.00')

  const rates = rows.filter((entry) => entry.row.k === 'rate')
  assert.equal(rates[0].amount, 3762, '198 SQM x 19 (Part A)')
  assert.equal(rates[1].amount, 20423.1, '35.83 bags x 570')
  assert.equal(rates[2].amount, 6150.2, '87.86 CFT x 70')
})

test('reinforcement block totals the bar weights and applies the rod rate', () => {
  const { rows } = resolveDisplay(document)
  const rodRate = rows.filter((entry) => entry.row.k === 'rate').at(-1)
  assert.equal(rodRate.amount, 14520, '120 kg x 121')
})

test('material and reinforcement costs roll into the part total', () => {
  const { rows } = resolveDisplay(document)
  const costs = rows.filter((entry) => entry.row.k === 'cost')
  assert.equal(costs[0].amount, 3762, 'Part A: 198 SQM x 19')
  assert.equal(costs[1].amount, 26573.3, '20423.1 + 6150.2 (cement + sand)')
  assert.equal(costs[2].amount, 14520, 'rod')
  const partTotal = rows.filter((entry) => entry.row.k === 'part_total').at(-1)
  assert.equal(partTotal.amount, 41093.3, 'materials + rods')
})

test('empty parts of a selection are pruned from the report', () => {
  const doc = {
    rows: [
      { k: 'part', label: 'Part A : Site preparation' },
      { k: 'item', sl: 1, desc: 'no measurements' },
      { k: 'part', label: 'Part B : Construction Materials ' },
      { k: 'item', sl: 1, desc: 'RCC' },
      { k: 'm', label: 'F1', no: 1, l: 2, w: 2, h: 2, unit: 'CFT' },
      { k: 't', unit: 'CFT' }
    ]
  }
  const { rows, partMap } = pruneRows(doc.rows)
  assert.equal(partMap.get(0), null)
  assert.ok(!rows.some((row) => row.k === 'part' && row.label.includes('Part A')))
})

test('the reference number formats are preserved', () => {
  assert.equal(formatQty(103.68), '103.68')
  assert.equal(formatQty(199.68), '199.68')
  assert.equal(formatMoney(14520), 'Tk, 14,520.00')
})
