<!-- src/pages/Exterior/Column -->
<template>
  <DefaultLayouts>
    <div class="main-screen project-insider">
      <!-- TOP (PROJECT SUMMARY) -->
      <CurrentPath :active="'Column'" />

      <section class="flex-col-container" ref="container">
        <!-- INPUT CONTAINER -->
        <aside ref="leftPanel" class="onuman-insider-scrollbar">
          <ColumnInputs @submit-response="handleSubmitResponse" :projectID="projectId" :columnData="selectedColumnData"
            :unit="currentUnit" />
        </aside>

        <!-- OUTPUT CONTAINER -->
        <aside ref="rightPanel" class="span-8 onuman-insider-scrollbar onuman-input-height-2">

          <div v-if="toggleStore.isDetailedView">
            <!-- ALL FLOORS -->
            <Tabs :mainTabs="mainTabs" :subTabs="subTabs" :exceptions="'short'"
              @update:selectedMainTab="handleMainTabSelect" @update:selectedSubTab="handleSubTabSelect"
              :itemType="'Column Type'" :initialMainTab="initialMainTab" :initialSubTab="initialSubTab" />

            <StructuralResults :columns="getResponse" :type="type" :total-volume="totalVolume"
              @edit="handleDataFromActions" @delete="handleDelete" />

            <!-- RCC CALCULATION -->
            <RCCCalculation :projectId="projectId" :type="type" :totalVolume="totalVolume" />

          </div>
          <Graph v-if="toggleStore.isGraphView" :initialMainTab="initialMainTab" :initialSubTab="initialSubTab" />
        </aside>
      </section>
    </div>
    <BottomBar />
  </DefaultLayouts>
</template>

<!-- PAGES/Column.vue -->
<script setup lang="ts">
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import DefaultLayouts from '../../layouts/DefaultLayouts.vue';
import { useRouter } from 'vue-router';
import { ColumnItem } from '../../Interfaces/Column';
import { useToast } from '../../composables/Toast';
import CurrentPath from '../../components/Dashboard/CurrentPath.vue';
import ColumnInputs from '../../components/INPUTS/COLUMN/ColumnInputs.vue';
import StructuralResults from '../../components/OUTPUTS/StructuralResults.vue';
import { useApi } from '../../composables/useApi';
import { buildRepairedColumnPayload, canAutoRepairColumn } from '../../composables/columnRepair';
const { get, post, delete: del } = useApi()
import RCCCalculation from '../../components/OUTPUTS/RCCCalculation.vue';
import BottomBar from '../../components/Dashboard/BottomBar.vue';
import { useRoute } from 'vue-router';
import { useSimpleColumnResize } from '../../composables/useColumnResize';
const { container, leftPanel, rightPanel } = useSimpleColumnResize()

// TOGGLE GRAPH OR DETAILED
import { useToggleViewStore } from '../../stores/useToggleViewStore'
const toggleStore = useToggleViewStore()
import Graph from '../../components/OUTPUTS/COLUMN/Graph.vue';



// UNIT CONVERSION
import Tabs from '../../components/OUTPUTS/Tabs.vue';
import { InputItems } from '../../Interfaces/Inputs';

const { showToast } = useToast();
const router = useRouter();

// Extract project ID from URL
const projectId = computed(() => {
  const queryString = router.currentRoute.value.fullPath.split('?')[1];
  const params = new URLSearchParams(queryString);
  return Number(params.get('id'));
});
const currentUnit = computed(() => {
  const unit = router.currentRoute.value.query.unit;
  if (Array.isArray(unit)) return unit[0] ?? undefined;
  return unit ?? undefined;
});

const type = computed(() => router.currentRoute.value.path.replace('/', ''));


// Column data
const getResponse = ref<ColumnItem[]>([]);
const selectedColumnData = ref<ColumnItem | null>(null);
const initialMainTab = ref<number | null>(null);
const initialSubTab = ref<string | null>(null);

/* ------------------------------------------
 * API PAYLOAD NORMALISATION
 * ------------------------------------------ */
// The column endpoints can answer with a bare array, a paginated payload ({ results: [...] }),
// a wrapped payload ({ data: [...] }), a single record, null or an empty body. Anything that
// is not an array used to be assigned straight to getResponse, so totalVolume called .reduce
// on it while the page rendered, the render threw, and the whole screen went blank (the header
// lives inside this component too). Everything that reaches getResponse is coerced to a list.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const COLUMN_FIELDS = ['name', 'column_type', 'volume', 'area', 'height', 'floor', 'reinforcements', 'stirrups'];
const looksLikeColumn = (value: Record<string, unknown>): boolean =>
  'id' in value && COLUMN_FIELDS.some(field => field in value);

const LIST_KEYS = ['results', 'data', 'columns', 'items', 'rows', 'column', 'result'];

const toColumnList = (response: unknown): ColumnItem[] => {
  if (Array.isArray(response)) {
    return response.filter((item): item is ColumnItem => isRecord(item));
  }
  if (typeof response === 'string') {
    const trimmed = response.trim();
    if (!trimmed) return [];
    try {
      return toColumnList(JSON.parse(trimmed));
    } catch {
      return [];
    }
  }
  if (!isRecord(response)) return [];
  if (looksLikeColumn(response)) return [response as unknown as ColumnItem];
  for (const key of LIST_KEYS) {
    const nested = response[key];
    if (Array.isArray(nested) || isRecord(nested)) {
      const columns = toColumnList(nested);
      if (columns.length) return columns;
    }
  }
  return [];
};

// A long column stores every floor it spans ("1,2,3" or a list) while the floor tabs work with
// one floor at a time, so the first floor is the one to preselect.
const firstFloor = (floor: ColumnItem['floor']): number | null => {
  if (floor === null || floor === undefined || floor === '') return null;
  const candidate = Array.isArray(floor) ? floor[0] : String(floor).split(',')[0];
  const numeric = Number(candidate);
  return Number.isFinite(numeric) ? numeric : null;
};

// Total volume
const totalVolume = computed(() => {
  const columns = Array.isArray(getResponse.value) ? getResponse.value : [];
  return columns.reduce((sum, column) => sum + (Number(column?.volume) || 0), 0);
});

// FLOOR AND COLUMN TYPE TAB COMPONENT
const totalFloors = Number(useRoute().query.totalFloors);

const mainTabs = Array.from({ length: totalFloors }, (_, i) => i + 1);
const subTabs = ['short', 'long'];

const selectedMainTab = ref<number | null>(null);
const selectedSubTab = ref<string | null>(null);

// Flag to track if initial data loading is complete
const isInitialLoadComplete = ref(false);

// Watch for tab changes - only trigger fetchColumnDataByTab after initial load is complete
watch([selectedMainTab, selectedSubTab], ([main, sub]) => {
  if (main !== null && sub !== null && isInitialLoadComplete.value) {
    fetchColumnDataByTab();
  }
});

function handleMainTabSelect(value: number) {
  selectedMainTab.value = value;
}

function handleSubTabSelect(value: string) {
  selectedSubTab.value = value;
}

// Records saved before the cm/cubic-metre fix still hold corrupted millimetre values, so the
// area/volume the server derived from them stay wrong. Re-save those rows once with the
// repaired dimensions. repairedColumnIds stops a loop when an endpoint ignores the update.
const repairedColumnIds = new Set<number>();

const repairLegacyColumns = async (columns: ColumnItem[]): Promise<boolean> => {
  const targets = (Array.isArray(columns) ? columns : []).filter(column =>
    column && !repairedColumnIds.has(column.id) && canAutoRepairColumn(column)
  );
  if (!targets.length) return false;

  let repaired = 0;
  for (const column of targets) {
    repairedColumnIds.add(column.id);
    try {
      await post(
        `/api/column/update/${column.id}`,
        buildRepairedColumnPayload(column, projectId.value),
        { suppressErrorToast: true }
      );
      repaired++;
    } catch (error) {
      console.error(`Failed to recalculate column #${column.id}`, error);
    }
  }

  if (repaired > 0) {
    showToast('success', `${repaired} column${repaired === 1 ? '' : 's'} ${repaired === 1 ? 'was' : 'were'} saved with the old unit bug and recalculated.`, 5000, 'right-bottom');
  }
  return repaired > 0;
};

// Fetch latest column data (for initial load)
const fetchLatestColumnData = async () => {
  try {

    const response = await get(`/api/column/latest?projectId=${projectId.value}`);
    const columns = toColumnList(response);
    getResponse.value = columns;

    // Repair legacy rows first, then reload so the corrected area/volume are shown.
    if (await repairLegacyColumns(columns)) {
      await fetchLatestColumnData();
      return;
    }

    // Set initial tab values based on response data
    if (columns.length > 0) {
      const firstItem = columns[0];
      const floor = firstFloor(firstItem.floor);
      const columnType = firstItem.column_type || null;

      if (floor !== null) initialMainTab.value = floor;
      if (columnType) initialSubTab.value = columnType;

      // Set the reactive variables for tab display (without triggering watcher)
      if (floor !== null) selectedMainTab.value = floor;
      if (columnType) selectedSubTab.value = columnType;
      return;
    }

    // Nothing came back from "latest": load the tab that is already selected so records on
    // that floor/type are not hidden until the user happens to click a different tab.
    if (selectedMainTab.value !== null && selectedSubTab.value !== null) {
      await fetchColumnDataByTab();
    }
  } catch (error: any) {
    const errorMessage = error.response?.message || error.message || 'Failed to fetch latest column data';
    showToast('error', errorMessage, 5000, 'right-bottom');
    console.error('Fetch latest column data error:', error);
  } finally {
    // Wait for next tick to ensure all components are updated
    await nextTick();

    // Mark initial load as complete - this will enable the watcher for future tab changes
    // (also when the first request failed or returned nothing, otherwise tab clicks never load)
    isInitialLoadComplete.value = true;
  }
};

// Fetch column data by tab selection
const fetchColumnDataByTab = async () => {
  try {
    const response = await get(`/api/column/list/${selectedMainTab.value}/${selectedSubTab.value}?projectId=${projectId.value}`);
    const columns = toColumnList(response);
    getResponse.value = columns;
    if (await repairLegacyColumns(columns)) await fetchColumnDataByTab();
  } catch (error: any) {
    const errorMessage = error.response?.message || error.message || 'Failed to fetch column data';
    showToast('error', errorMessage, 5000, 'right-bottom');
    console.error('Fetch column data error:', error);
  }
};

// Handle form submission response
const handleSubmitResponse = (response: ColumnItem) => {
  const column = toColumnList(response)[0] ?? (isRecord(response) ? (response as unknown as ColumnItem) : null);
  if (column) {
    const index = getResponse.value.findIndex(item => item.id === column.id);
    if (index !== -1) {
      // Update existing column
      getResponse.value[index] = column;
    } else {
      // Add new column
      getResponse.value.push(column);
    }
    selectedColumnData.value = null;
    showToast('success', index !== -1 ? 'Column updated successfully' : 'Column created successfully', 5000, 'right-bottom');
  }
};

// Handle edit action
const handleDataFromActions = (data: InputItems) => {
  // Ensure selectedFloors is always [number]
  if (!data.selectedFloors || !Array.isArray(data.selectedFloors) || Number(data.selectedFloors.length) === 0) {
    // Provide a default value, e.g., [1]
    data.selectedFloors = [1];
  }
  selectedColumnData.value = data as ColumnItem;
};

// Handle delete action
const handleDelete = async (id: string) => {
  const columnId = Number(id);
  const confirmed = await window.electronAPI.showConfirmDialog('Are you sure you want to delete this item?');
  if (!confirmed) return;

  try {
    await del(`/api/column/delete/${columnId}`);
    getResponse.value = getResponse.value.filter(column => column.id !== columnId);
    showToast('success', 'Column deleted successfully', 5000, 'right-bottom');
  } catch (error: any) {
    const errorMessage = error.response?.message || error.message || 'Failed to delete column';
    showToast('error', errorMessage, 5000, 'right-bottom');
    console.error('Delete column error:', error);
  }
};


// Initialize component on mount
onMounted(() => {
  fetchLatestColumnData();
});
</script>
