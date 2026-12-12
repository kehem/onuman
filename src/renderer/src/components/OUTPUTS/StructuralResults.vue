<template>
  <section class="structural-results" :aria-label="`${itemLabel} results`">

    <section class="overview" aria-labelledby="items-overview-title">
      <div class="section-heading">
        <div>
          <h2 id="items-overview-title">{{ itemLabel }} overview</h2>
        </div>
      </div>
      <div class="volume-summary">
        <div class="metric">
          <span>Total volume</span>
          <strong>{{ formatNumber(unitStore.convertUnit('mm', totalVolume, 3)) }} <small>{{ unitStore.targetUnit }}<sup>3</sup></small></strong>
        </div>
        <div class="metric">
          <span>Total dry volume</span>
          <strong>{{ formatNumber(unitStore.convertUnit('mm', totalVolume * 1.54, 3)) }} <small>{{ unitStore.targetUnit }}<sup>3</sup></small></strong>
        </div>
      </div>
      <div v-if="kind !== 'column' && columns.length" class="formatted-table overview-table">
        <table class="onuman-table column-table">
          <thead>
            <tr>
              <th scope="col">Name</th><th v-if="hasShape" scope="col">Shape</th><th scope="col">Quantity</th><th scope="col">Height</th><th v-if="kind === 'wall'" scope="col">Clear cover</th>
              <th v-if="hasDimensions" scope="col">Width</th><th v-if="hasDimensions" scope="col">Length</th>
              <th v-if="hasShape" scope="col">Diameter</th><th scope="col">Area</th><th scope="col">Volume</th><th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="column in columns" :key="column.id">
              <td><Comments :typeid="column.id" :type="type" />{{ column.name }} <span class="column-id">#{{ column.id }}</span></td>
              <td v-if="hasShape">{{ column.type }}</td>
              <td>{{ formatNumber(column.quantity) }}</td>
              <td>{{ linearValue(column.height, column.height_original) }}</td>
              <td v-if="kind === 'wall'">{{ linearValue(column.clear_cover, column.clear_cover_original) }}</td>
              <td v-if="hasDimensions">{{ kind === 'wall' ? linearValue(column.width, column.width_original) : dimension(column.width, column.width_original) }}</td>
              <td v-if="hasDimensions">{{ kind === 'wall' ? linearValue(column.length, column.length_original) : dimension(column.length, column.length_original) }}</td>
              <td v-if="hasShape">{{ dimension(column.diameter, column.diameter_original) }}</td>
              <td>{{ formatNumber(unitStore.convertUnit('mm', column.area, 2)) }} {{ unitStore.targetUnit }}<sup>2</sup></td>
              <td>{{ formatNumber(unitStore.convertUnit('mm', column.volume, 3)) }} {{ unitStore.targetUnit }}<sup>3</sup></td>
              <td class="action"><Actions :type="type" :sectionDATA="column" @send-data="emit('edit', $event)" @delete-data="emit('delete', $event)" /></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!columns.length" class="empty-state">No {{ itemLabel.toLowerCase() }}s in this selection yet.</p>
    </section>

    <section class="connected-results" :aria-label="`${itemLabel} details`">

      <article v-for="column in columns" :key="column.id" class="column-card" :aria-labelledby="`column-result-${column.id}`">
        <header class="card-header">
          <div class="card-heading">
            <span class="card-marker" aria-hidden="true"></span>
            <div>
              <p class="eyebrow">{{ itemLabel.toUpperCase() }} / #{{ column.id }}</p>
              <h3 :id="`column-result-${column.id}`">{{ column.name }}</h3>
            </div>
          </div>
          <div class="card-controls">
            <span v-if="hasShape" class="shape-label">{{ column.type }}</span>
            <template v-if="kind === 'column'">
              <Actions inline :type="type" :sectionDATA="column" @send-data="emit('edit', $event)" @delete-data="emit('delete', $event)" />
              <Comments inline :typeid="column.id" :type="type" />
            </template>
          </div>
        </header>

        <div class="column-properties">
          <div><span>Quantity</span><strong>{{ formatNumber(column.quantity) }}</strong></div>
          <div><span>Height</span><strong>{{ linearValue(column.height, column.height_original) }}</strong></div>
          <div v-if="kind === 'wall'"><span>Clear cover</span><strong>{{ linearValue(column.clear_cover, column.clear_cover_original) }}</strong></div>
          <div v-if="!hasShape || column.type === 'Rectangle' || (column.width !== undefined && column.width > 0)"><span>Width</span><strong>{{ kind === 'wall' ? linearValue(column.width, column.width_original) : dimension(column.width, column.width_original) }}</strong></div>
          <div v-if="!hasShape || column.type === 'Rectangle' || (column.length !== undefined && column.length > 0)"><span>Length</span><strong>{{ kind === 'wall' ? linearValue(column.length, column.length_original) : dimension(column.length, column.length_original) }}</strong></div>
          <div v-if="hasShape"><span>Diameter</span><strong>{{ dimension(column.diameter, column.diameter_original) }}</strong></div>
          <div><span>Area</span><strong>{{ formatNumber(unitStore.convertUnit('mm', column.area, 2)) }} {{ unitStore.targetUnit }}<sup>2</sup></strong></div>
          <div><span>Volume</span><strong>{{ formatNumber(unitStore.convertUnit('mm', column.volume, 3)) }} {{ unitStore.targetUnit }}<sup>3</sup></strong></div>
        </div>

        <div class="detail-grid">
          <section class="detail-section" :aria-labelledby="`column-reinforcement-${column.id}`">
            <div class="detail-heading"><span class="detail-index">01</span><h4 :id="`column-reinforcement-${column.id}`">Long reinforcements</h4></div>
            <div v-if="column.reinforcements?.length" class="detail-table-scroll">
              <table class="detail-table">
                <thead v-if="kind === 'footing'"><tr><th scope="col">Diameter</th><th scope="col">Horizontal total rods</th><th scope="col">Horizontal weight</th><th scope="col">Vertical total rods</th><th scope="col">Vertical weight</th><th scope="col">Support</th></tr></thead>
                <thead v-else><tr><th scope="col">Diameter</th><th scope="col">Quantity</th><th scope="col">Weight (KG)</th><th scope="col">Support</th></tr></thead>
                <tbody><tr v-for="(item, index) in column.reinforcements" :key="index">
                  <template v-if="kind === 'footing'">
                    <td>{{ item.horizontal_diameter }} mm</td><td>{{ formatNumber(item.horizontal_bar ?? 0) }} pcs</td><td>{{ formatNumber(item.horizontal_weight ?? 0) }}</td><td>{{ formatNumber(item.vertical_bar ?? 0) }} pcs</td><td>{{ formatNumber(item.vertical_weight ?? 0) }}</td><td>{{ item.support ? 'Yes' : '—' }}</td>
                  </template>
                  <template v-else>
                    <td>{{ item.rod_diameter }} mm</td><td>{{ formatNumber(item.rod_qty) }}</td><td>{{ formatNumber(item.weight ?? 0) }}</td><td>{{ item.support ? 'Yes' : '—' }}</td>
                  </template>
                </tr></tbody>
              </table>
            </div>
            <p v-else class="empty-detail">No reinforcement data available.</p>
          </section>

          <section class="detail-section" :aria-labelledby="`column-stirrups-${column.id}`">
            <div class="detail-heading"><span class="detail-index">02</span><h4 :id="`column-stirrups-${column.id}`">Stirrups</h4></div>
            <div v-if="column.stirrups?.length" class="detail-table-scroll">
              <table class="detail-table">
                <thead><tr><th scope="col">Diameter</th><th scope="col">Deduction</th><th scope="col">Weight</th><th scope="col">Total ring</th><th scope="col">Height</th></tr></thead>
                <tbody><tr v-for="(item, index) in column.stirrups" :key="index">
                  <td>{{ diameterValue(item.diameter, item.diameter_original) }}</td>
                  <td>{{ linearValue(Number(item.deduction) || 0, item.deduction_original) }}</td>
                  <td>{{ formatNumber(Number(item.weight) || 0) }} Kg/ft</td>
                  <td>{{ formatNumber(Number(item.total_ring) || 0) }} pcs</td>
                  <td>{{ measureOrDash(item.height, item.height_original) }}</td>
                </tr></tbody>
              </table>
            </div>
            <p v-else class="empty-detail">No stirrup data available.</p>
          </section>
        </div>
      </article>

      <section v-if="kind === 'column'" class="weight-breakdown" aria-labelledby="weight-breakdown-title">
        <div class="section-heading">
          <h2 id="weight-breakdown-title">Reinforcement weight by diameter</h2>
        </div>
        <table v-if="weightByDiameter.length" class="detail-table weight-table">
          <thead><tr><th scope="col">Diameter</th><th scope="col">Weight (kg)</th></tr></thead>
          <tbody><tr v-for="row in weightByDiameter" :key="row.diameter ?? 'unspecified'">
            <td>{{ row.diameter === null ? 'Unspecified diameter' : `${row.diameter} mm` }}</td>
            <td>{{ formatNumber(row.weight) }} kg</td>
          </tr></tbody>
        </table>
        <p v-else class="empty-detail">No reinforcement or stirrup weight data available.</p>
        <div class="weight-total"><span>Total reinforcement weight</span><strong>{{ formatNumber(combinedWeight) }} kg</strong></div>
      </section>
      <div v-else class="weight-summary" aria-label="Overall weights for the current selection">
        <div><span>Total reinforcement weight</span><strong>{{ formatNumber(totalReinforcementWeight) }} <small>Kg</small></strong></div>
        <div><span>Total stirrup weight</span><strong>{{ formatNumber(totalStirrupWeight) }} <small>Kg</small></strong></div>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { InputItems } from '../../Interfaces/Inputs'
import { formatNumber } from '../../composables/DecimalNumberValidator'
import { useUnitStore } from '../../stores/unitStore'
import { repairLegacyLinear } from '../../composables/legacyUnitRepair'
import Comments from '../Dashboard/Comments.vue'
import Actions from './Actions.vue'

interface ResultReinforcement {
  rod_qty?: number; rod_diameter?: number; support?: boolean; weight?: number; height_original?: string
  horizontal_diameter?: number; horizontal_bar?: number; horizontal_weight?: number
  vertical_bar?: number; vertical_weight?: number
}
interface ResultStirrup {
  diameter: string; deduction: string; weight?: string; total_ring?: string; height?: string
  diameter_original?: string; deduction_original?: string; height_original?: string
}
interface ResultItem {
  id: number; name: string; type: string; quantity: number; height: number
  width?: number; length?: number; diameter?: number; clear_cover?: number
  height_original?: string; width_original?: string; length_original?: string
  diameter_original?: string; clear_cover_original?: string
  area: number; volume: number; reinforcements?: ResultReinforcement[]
  stirrups?: ResultStirrup[]
}
const props = withDefaults(defineProps<{ columns: ResultItem[]; type: string; totalVolume: number; kind?: 'column' | 'pile' | 'footing' | 'beam' | 'wall' }>(), { kind: 'column' })
const emit = defineEmits<{ (e: 'edit', data: InputItems): void; (e: 'delete', id: string): void }>()
const unitStore = useUnitStore()
const itemLabel = computed(() => ({ column: 'Column', pile: 'Pile', footing: 'Footing', beam: 'Beam', wall: 'Lift share wall' })[props.kind])
const hasShape = computed(() => ['column', 'pile', 'footing'].includes(props.kind))
const hasDimensions = computed(() => !hasShape.value || props.columns.some(column => column.type === 'Rectangle' && column.width !== undefined && column.width >= 1))
// Footing rows come back with their weight split into a horizontal and a vertical part, the
// other kinds with a single `weight`. Summing only `weight` left the footing totals at 0 even
// though every row in the table showed its weight.
const reinforcementWeight = (item: ResultReinforcement): number => {
  const horizontal = Number(item.horizontal_weight) || 0
  const vertical = Number(item.vertical_weight) || 0
  if (horizontal || vertical) return horizontal + vertical
  return Number(item.weight) || 0
}
const totalReinforcementWeight = computed(() => props.columns.reduce((total, column) =>
  total + (column.reinforcements || []).reduce((sum, item) => sum + reinforcementWeight(item), 0), 0))
const totalStirrupWeight = computed(() => props.columns.reduce((total, column) =>
  total + (column.stirrups || []).reduce((sum, item) => sum + (Number(item.weight) || 0), 0), 0))
// The API's existing weight values are used as-is, matching the previous subtotals.
// Missing/invalid diameters are retained in an unspecified bucket rather than losing weight.
const weightByDiameter = computed(() => {
  const totals = new Map<number | null, number>()
  const add = (diameter: unknown, weight: unknown) => {
    const numericDiameter = Number(diameter)
    const key = diameter != null && Number.isFinite(numericDiameter) && numericDiameter > 0 ? numericDiameter : null
    const numericWeight = Number(weight)
    totals.set(key, (totals.get(key) ?? 0) + (Number.isFinite(numericWeight) ? numericWeight : 0))
  }
  for (const column of props.columns) {
    for (const reinforcement of column.reinforcements || [])
      add(reinforcement.rod_diameter ?? reinforcement.horizontal_diameter, reinforcementWeight(reinforcement))
    for (const stirrup of column.stirrups || []) add(stirrup.diameter, stirrup.weight)
  }
  return [...totals].map(([diameter, weight]) => ({ diameter, weight }))
    .sort((a, b) => a.diameter === null ? 1 : b.diameter === null ? -1 : a.diameter - b.diameter)
})
const combinedWeight = computed(() => weightByDiameter.value.reduce((sum, row) => sum + row.weight, 0))
// The value the user typed is stored next to the millimetre value (*_original). Showing it
// verbatim keeps the output identical to the input, instead of re-converting mm into the
// global target unit and printing a rounded number that no longer matches what was entered.
// Records without an original value (old/preset data) still fall back to the converted value.
const enteredValue = (original?: string | null) => (original ?? '').trim()
// Rows saved while "cm" was read as cubic metre carry "25 m³" for a 25 cm measurement.
// Show the repaired text instead of the nonsense original.
const originalForDisplay = (value: number | string | undefined, original?: string | null) =>
  repairLegacyLinear(value, original)?.original || enteredValue(original)
const convertedLinear = (value: number | undefined) =>
  `${formatNumber(unitStore.convertUnit('mm', value ?? 0))} ${unitStore.targetUnit}`
const linearValue = (value: number | undefined, original?: string | null) =>
  originalForDisplay(value, original) || convertedLinear(value)
const dimension = (value: number | undefined, original?: string | null) => {
  const entered = originalForDisplay(value, original)
  if (entered) return entered
  return value !== undefined && value > 0
    ? `${formatNumber(unitStore.convertUnit('mm', value))} ${unitStore.targetUnit}`
    : 'N/A'
}
// Bar diameters stay in millimetres unless the user typed them in another unit.
const diameterValue = (value: string | number | undefined, original?: string | null) =>
  originalForDisplay(value, original) || `${Number(value) || 0} mm`
const measureOrDash = (value: string | number | undefined, original?: string | null) => {
  const numeric = Number(value)
  if (!numeric) return '—'
  return originalForDisplay(value, original) ||
    `${formatNumber(unitStore.convertUnit('mm', numeric))} ${unitStore.targetUnit}`
}
</script>

<style scoped>
.structural-results { color: #e2e9e7; padding: 1.15rem clamp(0.8rem, 2vw, 2rem) 1.5rem; }
.section-heading, .card-header, .card-heading, .detail-heading { display: flex; align-items: center; }
.section-heading, .card-header { justify-content: space-between; gap: 1rem; }
.eyebrow { color: #8aaba4; font-size: 0.64rem; font-weight: 700; letter-spacing: 0.13em; margin: 0 0 0.35rem; }
h2, h3, h4, p { margin: 0; }
h2 { font-size: 1.1rem; font-weight: 650; }
h3 { font-size: 1rem; font-weight: 650; overflow-wrap: anywhere; }
h4 { font-size: 0.9rem; font-weight: 600; }
.shape-label { color: #afd4ca; background: #273c38; border: 1px solid #39554e; border-radius: 999px; font-size: 0.7rem; padding: 0.35rem 0.65rem; white-space: nowrap; }
.overview, .column-card { background: #232b2a; border: 1px solid #3b4845; border-radius: 0.55rem; }
.overview { padding: 1.1rem; }
.volume-summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.7rem; margin: 1rem 0; }
.metric { padding: 0.85rem 1rem; border: 1px solid #354844; border-radius: 0.4rem; background: #1b2422; }
.metric span, .column-properties span, .weight-summary span { display: block; color: #a5b6b1; font-size: 0.72rem; }
.metric strong { display: block; color: #d5eee6; font-size: 1.15rem; margin-top: 0.3rem; font-variant-numeric: tabular-nums; }
small { color: #a5b6b1; font-size: 0.72em; font-weight: 500; }
.overview-table { width: 100%; }
.overview-table .column-table { table-layout: fixed; font-size: 0.72rem; }
.overview-table .column-table th, .overview-table .column-table td { padding: 0.65rem 0.35rem; text-align: center; overflow-wrap: anywhere; }
.overview-table .column-table th { background: #303b38; color: #c3d0cc; font-weight: 600; }
.overview-table .column-table td { border-bottom: 1px solid #384340; font-variant-numeric: tabular-nums; }
.column-id { display: block; color: #a5b6b1; font-size: 0.67rem; }
.empty-state, .empty-detail { color: #a4b3b0; font-size: 0.8rem; padding: 1rem 0; }
.connected-results { margin-top: 1.7rem; }
.column-card { margin-bottom: 0.85rem; }
.card-header { padding: 1rem 1.15rem; border-bottom: 1px solid #394642; }
.card-controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0.5rem; }
.card-heading { gap: 0.8rem; min-width: 0; }
.card-marker { display: block; width: 0.25rem; height: 2.4rem; border-radius: 1rem; background: #8abeb0; flex-shrink: 0; }
.column-properties { display: flex; flex-wrap: wrap; gap: 0.8rem 1.8rem; padding: 1rem 1.15rem; background: #1f2826; border-bottom: 1px solid #394642; }
.column-properties strong { display: block; color: #edf3f0; font-size: 0.84rem; margin-top: 0.3rem; font-variant-numeric: tabular-nums; }
.detail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); gap: 1rem; padding: 1.15rem; }
.detail-section { min-width: 0; }
.detail-heading { gap: 0.6rem; margin-bottom: 0.8rem; }
.detail-index { color: #8abeb0; font-size: 0.68rem; letter-spacing: 0.05em; }
.detail-table-scroll { overflow-x: auto; }
.detail-table { width: 100%; border-collapse: collapse; font-size: 0.75rem; text-align: left; }
.detail-table th, .detail-table td { padding: 0.55rem 0.6rem; border-bottom: 1px solid #3a4743; white-space: nowrap; font-variant-numeric: tabular-nums; }
.detail-table th { color: #a5b6b1; font-weight: 500; }
.detail-table td { color: #e3eeea; }
.weight-breakdown { padding: 1.1rem 1.2rem; background: #1e2826; border: 1px solid #3b4845; border-radius: 0.5rem; }
.weight-table { margin-top: 0.9rem; }
.weight-table th:last-child, .weight-table td:last-child { text-align: right; }
.weight-total { display: flex; justify-content: space-between; gap: 1rem; padding-top: 1rem; color: #d5eee6; font-size: 0.9rem; }
.weight-total strong { font-variant-numeric: tabular-nums; }
.weight-summary { display: flex; flex-wrap: wrap; gap: 1rem 2rem; padding: 1rem 1.2rem; background: #1e2826; border: 1px solid #3b4845; border-radius: 0.5rem; }
.weight-summary strong { display: block; color: #d5eee6; margin-top: 0.3rem; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
@media (max-width: 800px) { .card-header { flex-wrap: wrap; } .card-controls { justify-content: flex-start; } .volume-summary { grid-template-columns: 1fr; } .overview-table .column-table { font-size: 0.65rem; } }
</style>
