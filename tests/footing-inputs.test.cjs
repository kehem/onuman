const { test } = require('node:test')
const assert = require('node:assert/strict')
const { resolve } = require('node:path')

// A saved footing shows the text the user typed ("3 ft 6 in") in its dimension boxes, and the
// panel used to parse that text with parseFloat, so updating it posted 3 mm for a 3 ft 6 in
// footing. The server then derived area = 9 mm² and volume from it: the 0.00 area/volume rows.
// A real DOM and the real FootingBasic + UnitConverterInput are needed to reproduce the load
// path, because that is what fills the boxes with the original text.
function setupDom() {
  const { JSDOM } = require('jsdom')
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url: 'http://localhost/' })
  const previous = { window: global.window, document: global.document, navigator: global.navigator }
  global.window = dom.window
  global.document = dom.window.document
  global.navigator = dom.window.navigator
  global.SVGElement = dom.window.SVGElement
  global.Element = dom.window.Element
  global.Node = dom.window.Node
  global.HTMLElement = dom.window.HTMLElement
  global.Document = dom.window.Document
  global.ShadowRoot = dom.window.ShadowRoot
  global.localStorage = dom.window.localStorage
  const restore = () => {
    global.window = previous.window
    global.document = previous.document
    global.navigator = previous.navigator
  }
  return { dom, restore }
}

async function compileFootingInputs() {
  const { build } = await import('vite')
  const vue = (await import('@vitejs/plugin-vue')).default
  const stub = name =>
    `import { h, defineComponent } from 'vue'; export default defineComponent({ name: '${name}', ` +
    `props: ['reinforcements', 'options', 'selected', 'spacing', 'spacing_original', 'rodDiameter', ` +
    `'rodDiameter_original', 'midSpacing', 'midSpacing_original', 'midRodDiameter', 'midRodDiameter_original', 'stirrups'], ` +
    `setup(_, { slots }) { return () => h('div', slots.default?.()) } })`
  const sources = {
    useApi:
      `export function useApi() { return { get: async () => [], ` +
      `post: (...args) => globalThis.__footingTest.post(...args), ` +
      `stripMm: value => (value || '').replace(/mm[²³]?/gi, '').trim() } }`,
    Toast: `export function useToast() { return { showToast() {} } }`,
    useImageUploader:
      `import { ref } from 'vue'; export function useImageUploader() { ` +
      `return { handleFileChange() {}, isUploading: ref(false), uploadProgress: ref(0), imageURL: ref(null) } }`,
    OnumanCombobox: stub('OnumanCombobox'),
    ToolTip: stub('ToolTip'),
    Reinforcements: stub('Reinforcements'),
    Stirrups: stub('Stirrups')
  }
  const result = await build({
    configFile: false,
    root: process.cwd(),
    logLevel: 'silent',
    plugins: [
      {
        name: 'footing-test-stubs',
        enforce: 'pre',
        resolveId(id) {
          const match = Object.keys(sources).find(
            name => id.endsWith('/' + name) || id.endsWith('/' + name + '.vue')
          )
          if (match) return '\0footing-test:' + match
        },
        load(id) {
          if (id.startsWith('\0footing-test:')) return sources[id.slice('\0footing-test:'.length)]
        }
      },
      vue()
    ],
    build: {
      write: false,
      lib: { entry: resolve('src/renderer/src/components/INPUTS/FOOTING/FootingInputs.vue'), formats: ['cjs'] },
      rollupOptions: { external: ['vue', 'pinia'] }
    }
  })
  const Module = require('node:module')
  const compiled = new Module(resolve('tests/footing-component.cjs'), module)
  compiled.filename = resolve('tests/footing-component.cjs')
  compiled.paths = module.paths
  compiled._compile(result[0].output.find(item => item.type === 'chunk').code, compiled.filename)
  return compiled.exports.default || compiled.exports
}

const savedFooting = () => ({
  id: 6,
  name: 'footing(R)-12 in-5 in',
  type: 'Rectangle',
  quantity: 4,
  height: 304.8,
  height_original: '12 in',
  width: 1066.8,
  width_original: '3 ft 6 in',
  length: 1066.8,
  length_original: '3 ft 6 in',
  diameter: 0,
  diameter_original: '',
  footing_base: 0,
  footing_base_original: '',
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

async function submitSavedFooting(record) {
  const { dom, restore } = setupDom()
  const { createApp, h, ref, nextTick } = require('vue')
  const { createPinia } = require('pinia')
  const requests = []
  global.__footingTest = { post: async (url, payload) => { requests.push({ url, payload }); return { id: record.id } } }
  try {
    const component = await compileFootingInputs()
    const data = ref(null)
    const app = createApp({ setup: () => () => h(component, { projectID: 42, footingData: data.value }) })
    app.use(createPinia())
    app.mount(dom.window.document.getElementById('app'))
    await nextTick()
    data.value = record
    await nextTick()
    await nextTick()
    const boxes = ['footingHeight', 'footingWidth', 'footingLength'].map(
      id => dom.window.document.getElementById(id)?.value
    )
    const form = dom.window.document.querySelector('form')
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
    await nextTick()
    return { requests, boxes }
  } finally {
    restore()
  }
}

test('updating a saved footing posts the millimetres of its original text, not the leading number', async () => {
  const { requests, boxes } = await submitSavedFooting(savedFooting())

  // The panel still shows what was typed, so the same text can be read again later.
  assert.deepEqual(boxes, ['12 in', '3 ft 6 in', '3 ft 6 in'])

  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, '/api/footing/update/6')
  const payload = requests[0].payload
  assert.equal(payload.height, 304.8)
  assert.equal(payload.width, 1066.8)
  assert.equal(payload.length, 1066.8)
  // 3 ft 6 in x 3 ft 6 in is 12.25 ft², not the 9 mm² that parseFloat("3 ft 6 in") produced.
  assert.equal(Number((payload.width * payload.length).toFixed(2)), 1138062.24)
  assert.equal(payload.height_original, '12 in')
  assert.equal(payload.width_original, '3 ft 6 in')
  assert.equal(payload.length_original, '3 ft 6 in')
})

test('an empty dimension box posts zero instead of NaN', async () => {
  const record = { ...savedFooting(), width: 0, width_original: '', length: 0, length_original: '' }
  const { requests } = await submitSavedFooting(record)

  assert.equal(requests.length, 1)
  assert.equal(requests[0].payload.width, 0)
  assert.equal(requests[0].payload.length, 0)
})
