const { test } = require('node:test')
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { createRenderer, defineComponent, h, nextTick, onErrorCaptured } = require('vue')

function createHost() {
  const node = (type, text = '') => ({
    type, text, children: [], props: {}, style: {}, parent: null, listeners: {}, options: [],
    addEventListener(event, fn) { this.listeners[event] = fn },
    removeEventListener(event) { delete this.listeners[event] }
  })
  const root = node('root')
  const renderer = createRenderer({
    createElement: type => node(type), createText: text => node('text', text),
    createComment: text => node('comment', text),
    insertStaticContent: (content, parent, anchor) => {
      const n = node('static', content); n.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(n); else parent.children.splice(index, 0, n)
      return [n, n]
    },
    setText: (n, text) => { n.text = text }, setElementText: (n, text) => { n.text = text },
    parentNode: n => n.parent,
    nextSibling: n => n.parent?.children[n.parent.children.indexOf(n) + 1] || null,
    insert: (n, parent, anchor) => {
      if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
      n.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(n); else parent.children.splice(index, 0, n)
    },
    remove: n => { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = null },
    patchProp: (n, key, _old, value) => { n.props[key] = value }
  })
  return { root, ...renderer }
}
function all(node, predicate) { return [...(predicate(node) ? [node] : []), ...node.children.flatMap(n => all(n, predicate))] }
const find = (node, predicate) => all(node, predicate)[0]
const text = node => [node.text, ...node.children.map(text)].join(' ')
const flush = async () => {
  for (let i = 0; i < 4; i++) { await new Promise(resolve => setImmediate(resolve)); await nextTick() }
}

const COLUMN_DATA = [
  {
    id: 11, projectId: 42, floor: 1, column_type: 'short', type: 'Rectangle', name: 'C1', quantity: 2,
    height: 3000, height_original: '3 m', clear_cover: 40, clear_cover_original: '40 mm',
    width: 250, width_original: '25 cm', length: 400, length_original: '40 cm', diameter: 0, diameter_original: '',
    area: 100000, volume: 300000000, imageUrl: null, preset: false,
    reinforcements: [{ rod_qty: 4, rod_diameter: 16, support: true, weight: 36.53, height: 3200, height_original: '3.2 m' }],
    stirrups: [{ deduction: '100', deduction_original: '10 cm', diameter: '8', diameter_original: '8 mm', height: '0', weight: '22.5', total_ring: '12' }]
  },
  {
    id: 12, projectId: 42, floor: '1,2', column_type: 'long', type: 'Circular', name: 'C2', quantity: 3,
    height: 6096, height_original: '20 ft', clear_cover: 40, clear_cover_original: '40 mm',
    width: 0, width_original: '', length: 0, length_original: '', diameter: 304.8, diameter_original: '1 ft',
    area: 72966, volume: 444849216, imageUrl: null, preset: false,
    reinforcements: [{ rod_qty: 6, rod_diameter: 12, support: false, weight: 10.28, height: 6096, height_original: '20 ft' }],
    stirrups: [{ deduction: '304.8', deduction_original: '1 ft', diameter: '8', diameter_original: '8 mm', height: '0', weight: '3.5', total_ring: '7' }]
  }
]

const RCC = {
  mix_ratio: { brick: 4, sand: 2, cement: 1, stone: 4, comment: '' },
  dry_mixture: 28316846.592, brick_volume: 1, sand_volume: 1, cement_volume: 1, stone_volume: 1,
  cement_bag: 12, brick_pcs: 400, cement_price: 5000, sand_price: 2000, stone_price: 3000, brick_price: 4000,
  total_price_brick: 11000, total_price_stone: 10000, ready_mixture_5: 0, ready_mixture_total: 12000,
  materials_cost: [{ id: 1, name: 'Cement', price: 520 }]
}

async function loadPage() {
  const { build } = await import('vite')
  const vue = (await import('@vitejs/plugin-vue')).default
  const empty = (name, attrs = '') =>
    `import { h, defineComponent } from 'vue'; export default defineComponent({ name: '${name}', setup() { return () => h('div', { class: '${attrs}' }) } })`
  const stubs = {
    useApi: `export function useApi() { return globalThis.__columnPageTest.api }`,
    Toast: `export function useToast() { return { showToast() {} } }`,
    useImageUploader: `import { ref } from 'vue'; export function useImageUploader() { return { handleFileChange() {}, isUploading: ref(false), uploadProgress: ref(0), imageURL: ref(null) } }`,
    useColumnResize: `import { ref } from 'vue'; export function useSimpleColumnResize() { return { container: ref(), leftPanel: ref(), rightPanel: ref() } }`,
    DefaultLayouts: `import { h, defineComponent } from 'vue'; export default defineComponent({ name: 'DefaultLayouts', setup(_, { slots }) { return () => h('div', { class: 'layout-stub' }, slots.default?.()) } })`,
    BottomBar: empty('BottomBar', 'bottom-bar-stub'),
    CurrentPath: empty('CurrentPath', 'current-path-stub'),
    Graph: empty('Graph', 'graph-stub'),
    Comments: `import { h } from 'vue'; export default { props: ['typeid', 'type', 'inline'], render() { return h('span', { class: 'comment' }) } }`,
    Actions: `import { h } from 'vue'; export default { props: ['sectionDATA', 'type', 'inline'], emits: ['send-data', 'delete-data'], render() { return h('div', { class: 'actions' }) } }`,
    router: `import { ref } from 'vue';
      export function useRoute() { return { query: { id: '42', totalFloors: '4' } } }
      export function useRouter() { return { currentRoute: ref({ path: '/exterior/column', fullPath: '/exterior/column?id=42&totalFloors=4', query: { id: '42', totalFloors: '4' } }) } }`
  }
  const result = await build({
    configFile: false, root: process.cwd(), logLevel: 'silent', plugins: [{
      name: 'column-page-test-stubs', enforce: 'pre',
      resolveId(id) {
        if (id === 'vue-router') return '\0column-page:router'
        const name = Object.keys(stubs).find(n => id.endsWith('/' + n) || id.endsWith('/' + n + '.vue'))
        if (name) return '\0column-page:' + name
      },
      load(id) { if (id.startsWith('\0column-page:')) return stubs[id.slice('\0column-page:'.length)] }
    }, vue()],
    build: {
      write: false,
      lib: { entry: resolve('src/renderer/src/pages/Exterior/Column.vue'), formats: ['cjs'] },
      rollupOptions: { external: ['vue', 'pinia'] }
    }
  })
  const Module = require('node:module')
  const compiled = new Module(resolve('tests/column-page-component.cjs'), module)
  compiled.filename = resolve('tests/column-page-component.cjs'); compiled.paths = module.paths
  compiled._compile(result[0].output.find(item => item.type === 'chunk').code, compiled.filename)
  return compiled.exports.default || compiled.exports
}

// Mounts the real page (inputs, tabs, results and CC calculation are the real components) with
// the given behaviour for the column endpoints.
async function mountPage(Page, options = {}) {
  const { createPinia, setActivePinia } = require('pinia')
  const requests = []
  const posts = []
  // An option that is not given answers with an empty list; null and '' are real payloads.
  const respond = (name, url) => (name in options ? (typeof options[name] === 'function' ? options[name](url) : options[name]) : [])
  const oldDocument = global.document, oldLocalStorage = global.localStorage
  global.document = { addEventListener() {}, removeEventListener() {}, querySelector: () => null, createElement: () => null }
  global.localStorage = { getItem: key => (key === 'currentView' ? 'detailed' : null), setItem() {} }
  globalThis.__columnPageTest = {
    api: {
      stripMm: value => (value || '').replace(/mm[²³]?/gi, '').trim(),
      get: async url => {
        requests.push(url)
        if (url.startsWith('/api/column/latest')) return respond('latest', url)
        if (url.startsWith('/api/column/list')) return respond('list', url)
        if (url.startsWith('/api/column/presets')) return []
        if (url.startsWith('/api/bar_list')) return [{ bar: '10', suta: '3' }, { bar: '16', suta: '5' }]
        if (url.startsWith('/api/rcc_calculate')) return RCC
        throw new Error(`unexpected request ${url}`)
      },
      post: async (url, body) => { posts.push({ url, payload: body }); return { ...body } },
      delete: async url => { requests.push(`DELETE ${url}`); return {} }
    }
  }
  setActivePinia(createPinia())
  const host = createHost()
  // A render that throws is what the app showed as a blank screen, so every error the page
  // (or anything below it) raises while rendering is recorded instead of being swallowed.
  const errors = []
  const Boundary = defineComponent({
    setup() {
      onErrorCaptured(error => { errors.push(error); return false })
      return () => h(Page)
    }
  })
  host.render(h(Boundary), host.root)
  await flush()
  const tabs = group => all(host.root, n => typeof n.props.class === 'string' && n.props.class.split(' ').includes(group))[0]
  const tabLabels = group => (tabs(group)?.children || []).filter(n => n.type === 'div' && n.props.class).map(n => ({ label: text(n).trim(), active: n.props.class.split(' ').includes('active'), node: n }))
  return {
    host, requests, posts, errors,
    unmount() {
      host.render(null, host.root)
      delete globalThis.__columnPageTest
      global.document = oldDocument; global.localStorage = oldLocalStorage
    },
    mainTabs: () => tabLabels('main-tabs'),
    subTabs: () => tabLabels('sub-tabs'),
    cards: () => all(host.root, n => n.type === 'article' && typeof n.props.class === 'string' && n.props.class.split(' ').includes('column-card'))
  }
}

// A render that throws replaces the page with a comment node, which is what the app showed as a
// blank screen. Every payload shape must therefore still produce the inputs and the results.
test('column page renders for every payload shape the column endpoints can return', async () => {
  const Page = await loadPage()
  const shapes = {
    'a bare array': [COLUMN_DATA, 2],
    'an empty array': [[], 0],
    'null': [null, 0],
    'an empty body': ['', 0],
    'a paginated payload': [{ count: 2, next: null, previous: null, results: COLUMN_DATA }, 2],
    'a wrapped payload': [{ status: 'success', data: COLUMN_DATA }, 2],
    'a single record': [COLUMN_DATA[0], 1],
    'a JSON string': [JSON.stringify(COLUMN_DATA), 2],
    'an empty paginated payload': [{ count: 0, results: [] }, 0]
  }
  for (const [label, [payload, expectedCards]] of Object.entries(shapes)) {
    const page = await mountPage(Page, { latest: payload, list: [] })
    try {
      assert.deepEqual(page.errors.map(error => error?.message ?? String(error)), [], `${label}: the page must render without errors`)
      assert.ok(find(page.host.root, n => n.type === 'form'), `${label}: the input form must render`)
      assert.match(text(page.host.root), /COULMN INPUTS/, label)
      assert.match(text(page.host.root), /Column overview/, `${label}: the results section must render`)
      assert.equal(page.cards().length, expectedCards, `${label}: column cards`)
      assert.match(text(page.host.root), /CC CALCULATIONS/, label)
      if (expectedCards === 0) assert.match(text(page.host.root), /No columns in this selection yet/, label)
      else assert.match(text(page.host.root), new RegExp(COLUMN_DATA[0].name), label)
    } finally {
      page.unmount()
    }
  }
})

test('column page shows the records of a wrapped payload and preselects the first floor of a multi-floor column', async () => {
  const Page = await loadPage()
  const page = await mountPage(Page, { latest: { results: [COLUMN_DATA[1], COLUMN_DATA[0]] } })
  try {
    assert.deepEqual(page.errors, [])
    assert.equal(page.cards().length, 2)
    assert.match(text(page.cards()[0]), /C2/)
    assert.deepEqual(page.requests.filter(url => url.startsWith('/api/column/')), ['/api/column/presets?projectId=42', '/api/column/latest?projectId=42'])
    assert.deepEqual(page.mainTabs().filter(tab => tab.active).map(tab => tab.label), ['1'])
    assert.deepEqual(page.subTabs().filter(tab => tab.active).map(tab => tab.label), ['long'])
  } finally {
    page.unmount()
  }
})

test('column page loads the selected tab when the latest payload is empty', async () => {
  const Page = await loadPage()
  const page = await mountPage(Page, { latest: [], list: url => (url.includes('/long') ? [COLUMN_DATA[1]] : []) })
  try {
    assert.deepEqual(page.errors, [])
    assert.deepEqual(page.requests.filter(url => url.startsWith('/api/column/list')), ['/api/column/list/1/short?projectId=42'])
    assert.match(text(page.host.root), /No columns in this selection yet/)
    page.subTabs().find(tab => tab.label === 'long').node.props.onClick()
    await flush()
    assert.deepEqual(page.requests.filter(url => url.startsWith('/api/column/list')).slice(-1), ['/api/column/list/1/long?projectId=42'])
    assert.equal(page.cards().length, 1)
    page.mainTabs().find(tab => tab.label === '2').node.props.onClick()
    await flush()
    assert.deepEqual(page.requests.filter(url => url.startsWith('/api/column/list')).slice(-1), ['/api/column/list/2/long?projectId=42'])
  } finally {
    page.unmount()
  }
})

test('column page still loads data on tab clicks after the first request failed', async () => {
  const Page = await loadPage()
  const page = await mountPage(Page, {
    latest: () => { throw new Error('Request failed with status code 500') },
    list: [COLUMN_DATA[0]]
  })
  try {
    assert.deepEqual(page.errors, [])
    assert.ok(find(page.host.root, n => n.type === 'form'), 'the page must stay rendered after a failed request')
    assert.deepEqual(page.requests.filter(url => url.startsWith('/api/column/list')), [])
    // Floor tabs are hidden while "short" is selected, so reveal them first.
    page.subTabs().find(tab => tab.label === 'long').node.props.onClick()
    await flush()
    page.mainTabs().find(tab => tab.label === '3').node.props.onClick()
    await flush()
    assert.deepEqual(page.requests.filter(url => url.startsWith('/api/column/list')), [
      '/api/column/list/1/long?projectId=42',
      '/api/column/list/3/long?projectId=42'
    ])
    assert.equal(page.cards().length, 1)
  } finally {
    page.unmount()
  }
})

// Records saved while "cm" was read as cubic metre still hold the corrupted millimetre values,
// so the area/volume the server computed from them are wrong. Opening the page re-saves those
// rows once and reloads so the corrected numbers are shown.
test('columns saved with the old cm bug are recalculated and reloaded once', async () => {
  const Page = await loadPage()
  const legacy = {
    ...COLUMN_DATA[0], id: 51, width: 25000000000, width_original: '25 m³',
    clear_cover: 4000000000, clear_cover_original: '4 m³',
    area: 9000000000000, volume: 9000000000000000
  }
  const fixed = { ...legacy, width: 250, width_original: '25 cm', clear_cover: 40, clear_cover_original: '4 cm', area: 100000, volume: 300000000 }
  let latestCalls = 0
  const page = await mountPage(Page, {
    latest: () => {
      latestCalls += 1
      return latestCalls === 1 ? [legacy] : [fixed]
    }
  })
  try {
    assert.deepEqual(page.errors, [])
    assert.equal(latestCalls, 2)
    assert.equal(page.posts.length, 1)
    assert.equal(page.posts[0].url, '/api/column/update/51')
    assert.deepEqual(
      [page.posts[0].payload.width, page.posts[0].payload.width_original, page.posts[0].payload.clear_cover, page.posts[0].payload.clear_cover_original],
      [250, '25 cm', 40, '4 cm']
    )
    assert.deepEqual(
      [page.posts[0].payload.height, page.posts[0].payload.length, page.posts[0].payload.type, page.posts[0].payload.quantity],
      [3000, 400, 'Rectangle', 2]
    )
    assert.match(text(page.cards()[0]), /25 cm/)
    assert.match(text(page.cards()[0]), /Area\s+100000\s+mm/)
  } finally {
    page.unmount()
  }
})

test('columns that are already correct are never re-saved', async () => {
  const Page = await loadPage()
  const page = await mountPage(Page, { latest: COLUMN_DATA })
  try {
    assert.deepEqual(page.errors, [])
    assert.equal(page.posts.length, 0)
  } finally {
    page.unmount()
  }
})
