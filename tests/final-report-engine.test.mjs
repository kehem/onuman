// Workbook writer contract tests for report_engine (run with .venv python).
// Executed through node:test so it shares the repo's test runner.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const ROOT = process.cwd()
const PY = `${ROOT}/.venv/bin/python`

const run = (script) =>
  execFileSync(PY, ['-c', script], { cwd: ROOT, encoding: 'utf8' })

test('final report workbook keeps the reference layout and formulas', () => {
  const output = run(`
import json, sys
sys.path.insert(0, '.')
from report_engine.document import build_report
from report_engine.workbook import render_workbook, workbook_bytes

collected = {'floors': [0, 1], 'items': {
  'pile': [], 'footing': [{'label': 'F1', 'no': 4, 'l': 3.6, 'w': 3.6, 'h': 2,
      'area': 0, 'volume': 103.68, 'kind': '', 'floor': None,
      'reinforcement': {'bars': [{'kind': 'reinforcement', 'diameter': 16,
          'no': 8, 'length': None, 'weight': 120}], 'stirrups': []}}],
  'short_column': [], 'grade_beam': [], 'ground_slab': [], 'long_column': [],
  'floor_beam': [], 'main_slab': [], 'false_slab': [], 'lintel_beam': [],
  'sun_shade_slab': [], 'brick': [], 'window': [], 'door': [], 'bpp': [],
  'plaster_paint': [], 'electric': [], 'plumbing': [],
}}
payload = {'projectId': 1, 'floors': [0, 1], 'wastage': 5, 'material': 'stone',
           'baseItems': ['exterior:Footing'], 'items': ['Materials'],
           'properties': ['exterior:Footing']}
project = {'id': 1, 'projectName': 'Demo', 'clientName': 'Client',
           'buildingType': 'Proposed Building', 'projectAddress': 'Sylhet'}
document = build_report(payload, project, collected=collected)
workbook = render_workbook(document)
sheet = workbook.active
cells = {cell.coordinate: cell.value for row in sheet.iter_rows() for cell in row
         if cell.value not in (None, '')}
print(json.dumps({'title': cells.get('A1'), 'head': cells.get('B10'),
                  'rows': len(sheet['A']), 'bytes': len(workbook_bytes(document)),
                  'partB': [v for v in cells.values() if isinstance(v, str)
                            and v.startswith('Part B')][:1],
                  'formulas': sum(1 for v in cells.values() if isinstance(v, str)
                                  and v.startswith('='))}))
`)
  const result = JSON.parse(output.trim())
  assert.equal(result.title, 'Approximate Cost Estimation Report ')
  assert.equal(result.head, 'Description ')
  assert.deepEqual(result.partB, ['Part B : Construction Materials '])
  assert.ok(result.bytes > 5000, 'workbook bytes written')
  assert.ok(result.formulas > 8, 'amounts stay as live formulas')
})

test('rcc fallback mixes volume into cement / sand / stone quantities', () => {
  const output = run(`
import json, sys
sys.path.insert(0, '.')
from report_engine.document import compute_mix
mix = compute_mix(100, 570, 70, 16, 4200)
print(json.dumps({k: round(v, 2) if isinstance(v, float) else v
                  for k, v in mix.items() if isinstance(v, (int, float))}))
`)
  const mix = JSON.parse(output.trim())
  assert.equal(mix.dry_mixture, 154)
  assert.equal(mix.cement_bag, 17.94)
  assert.equal(mix.sand_volume, 44)
  assert.equal(mix.stone_volume, 88)
})

test('report document contains the reference parts for a full selection', () => {
  const output = run(`
import json, sys
sys.path.insert(0, '.')
from report_engine.document import build_report

collected = {'floors': [0], 'items': {
  'pile': [{'label': 'P1', 'no': 6, 'l': 12, 'w': 12, 'h': 120, 'area': 0,
            'volume': 60, 'kind': '', 'floor': None,
            'reinforcement': {'bars': [], 'stirrups': []}}],
  'footing': [], 'short_column': [], 'grade_beam': [],
  'ground_slab': [{'label': 'Ground Floor', 'no': 1, 'l': 198, 'w': None,
                   'h': 0.5, 'area': 198, 'volume': 99, 'kind': '', 'floor': 0,
                   'reinforcement': {'bars': [], 'stirrups': []}}],
  'long_column': [], 'floor_beam': [], 'main_slab': [], 'false_slab': [],
  'lintel_beam': [], 'sun_shade_slab': [], 'brick': [], 'window': [],
  'door': [], 'bpp': [], 'plaster_paint': [], 'electric': [], 'plumbing': [],
}}
payload = {'projectId': 1, 'floors': [0], 'wastage': 5, 'material': 'brick',
           'baseItems': ['exterior:Pile'], 'items': ['Materials'],
           'properties': ['exterior:Pile']}
doc = build_report(payload, {'id': 1}, collected=collected)
print(json.dumps([row.get('label') for row in doc['rows']
                  if row['k'] == 'part']))
`)
  const parts = JSON.parse(output.trim())
  assert.ok(parts.some((label) => label.startsWith('Part A')))
  assert.ok(parts.some((label) => label.startsWith('Part B')))
})

test('building area drives the site preparation part when provided', () => {
  const output = run(`
import json, sys
sys.path.insert(0, '.')
from report_engine.document import build_report

collected = {'floors': [0], 'items': {
  'pile': [], 'footing': [], 'short_column': [], 'grade_beam': [],
  'ground_slab': [], 'long_column': [], 'floor_beam': [], 'main_slab': [],
  'false_slab': [], 'lintel_beam': [], 'sun_shade_slab': [], 'brick': [],
  'window': [], 'door': [], 'bpp': [], 'plaster_paint': [], 'electric': [],
  'plumbing': [],
}}
payload = {'projectId': 1, 'floors': [0], 'wastage': 5, 'material': 'stone',
           'baseItems': ['exterior:Pile'], 'items': ['Materials'],
           'properties': ['exterior:Main Slab']}
doc = build_report(payload, {'id': 1, 'buildingArea': 198}, collected=collected)
rows = [{'k': row['k'], 'label': row.get('label'), 'no': row.get('no'),
         'rate': row.get('rate')} for row in doc['rows']]
print(json.dumps(rows))
`)
  const rows = JSON.parse(output.trim())
  const parts = rows.filter((row) => row.k === 'part').map((row) => row.label)
  assert.equal(parts[0], 'Part A : Site preparation ,Excavation cost with labour')
  const buildingArea = rows.find((row) => row.label === 'Building Area')
  assert.equal(buildingArea.no, 1)
  const rates = rows.filter((row) => row.k === 'rate').map((row) => row.rate)
  assert.deepEqual(rates.slice(0, 3), [19, 168, 168], 'earthwork / excavation / sand filling rates')
})

test('part B mirrors the reference: materials summary closes item 1', () => {
  const output = run(`
import json, sys
sys.path.insert(0, '.')
from report_engine.document import build_report

collected = {'floors': [0], 'items': {
  'pile': [{'label': 'P1', 'no': 6, 'l': 12, 'w': 12, 'h': 120, 'area': 0,
            'volume': 60, 'kind': '', 'floor': None,
            'reinforcement': {'bars': [], 'stirrups': []}}],
  'footing': [{'label': 'F1', 'no': 4, 'l': 3.6, 'w': 3.6, 'h': 2, 'area': 0,
               'volume': 103.68, 'kind': '', 'floor': None,
               'reinforcement': {'bars': [{'kind': 'reinforcement', 'diameter': 16,
                   'no': 8, 'length': None, 'weight': 120}], 'stirrups': []}}],
  'short_column': [], 'grade_beam': [], 'ground_slab': [], 'long_column': [],
  'floor_beam': [], 'main_slab': [], 'false_slab': [], 'lintel_beam': [],
  'sun_shade_slab': [], 'brick': [{'label': 'Inner Wall', 'no': 1, 'l': 120.8,
      'w': None, 'h': 10, 'area': 1123520000, 'volume': 0, 'kind': '',
      'floor': 0, 'reinforcement': {'bars': [], 'stirrups': []}}],
  'window': [], 'door': [], 'bpp': [], 'plaster_paint': [], 'electric': [],
  'plumbing': [],
}}
payload = {'projectId': 1, 'floors': [0], 'wastage': 5, 'material': 'stone',
           'baseItems': ['exterior:Pile', 'exterior:Footing'],
           'items': ['Materials'], 'properties': ['exterior:Pile']}
project = {'id': 1, 'material_rates': {'cement': 640, 'sand': 80, 'rod': 130}}
doc = build_report(payload, project, collected=collected)
rows = [{'k': row['k'], 'label': row.get('label'), 'rate': row.get('rate'),
         'qty': row.get('qty'), 'unit': row.get('unit'),
         'desc': row.get('desc')} for row in doc['rows']]
print(json.dumps({'rows': rows,
                  'section': [r['label'] for r in rows if r['label'] == 'Cement']}))
`)
  const parsed = JSON.parse(output.trim())
  const rows = parsed.rows
  const kinds = rows.map((row) => row.k)
  // cement appears as element material rows and once in the closing block
  assert.equal(parsed.section.length, 3, 'pile + footing materials, then summary rate')
  const rateRows = rows.filter((row) => row.k === 'rate')
  // Cement + Sand close the materials summary, Rod the reinforcement item and
  // the unlabeled brick-work rate the brick item (reference rows 164-166 / 92)
  assert.deepEqual(rateRows.map((row) => row.label), ['Cement', 'Sand', 'Rod', ''])
  // summary rates use the project material rates
  assert.equal(rateRows[0].rate, 640)
  assert.equal(rateRows[1].rate, 80)
  assert.equal(rateRows[2].rate, 130)
  // the summary rate quantity is resolved by the writer from the Total Cement
  // row (a plain document row carries no cell reference of its own)
  assert.equal(rateRows[0].qty, null)
  assert.equal(rows.filter((row) => row.k === 'mat_total').length, 2)
  // one Total Cost closes the materials summary, one closes the rods, one the brick
  const costs = rows.filter((row) => row.k === 'cost')
  assert.equal(costs.length, 3)
  // order: part B band, item 1, materials summary, item 2 rods, item 3 brick, part total
  const bandIndex = kinds.indexOf('part')
  const matsIndex = kinds.indexOf('mats')
  const rodIndex = rows.findIndex((row) => row.k === 'item' && (row.desc || '').startsWith('Supplying'))
  const brickIndex = rows.findIndex((row) => row.k === 'item' && (row.desc || '').startsWith('Brick'))
  assert.ok(bandIndex < matsIndex && matsIndex < rodIndex && rodIndex < brickIndex)
  assert.equal(kinds.at(-1), 'part_total')
})

test('brick aggregate adds a Total Brick line to the materials summary', () => {
  const output = run(`
import json, sys
sys.path.insert(0, '.')
from report_engine.document import build_report
collected = {'floors': [0], 'items': {
  'pile': [{'label': 'P1', 'no': 1, 'l': 2, 'w': 2, 'h': 10, 'area': 0,
            'volume': 40, 'kind': '', 'floor': None,
            'reinforcement': {'bars': [], 'stirrups': []}}],
  'footing': [], 'short_column': [], 'grade_beam': [], 'ground_slab': [],
  'long_column': [], 'floor_beam': [], 'main_slab': [], 'false_slab': [],
  'lintel_beam': [], 'sun_shade_slab': [], 'brick': [], 'window': [], 'door': [],
  'bpp': [], 'plaster_paint': [], 'electric': [], 'plumbing': [],
}}
payload = {'projectId': 1, 'floors': [0], 'wastage': 5, 'material': 'brick',
           'baseItems': ['exterior:Pile'], 'items': ['Materials'],
           'properties': ['exterior:Pile']}
doc = build_report(payload, {'id': 1}, collected=collected)
print(json.dumps([row.get('label') for row in doc['rows'] if row['k'] == 'mat_total']))
`)
  const totals = JSON.parse(output.trim())
  assert.deepEqual(totals, ['Total Cement', 'Total Sand', 'Total Brick'])
})
