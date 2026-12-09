const { test } = require('node:test')
const assert = require('node:assert/strict')
const { resolve } = require('node:path')

// The component talks to v-model through real DOM events, and the reported bug only showed up
// when the form was submitted without the input losing focus (no `change` event). A real DOM is
// therefore required: a custom renderer only exposes the props that the template sets.
function setupDom() {
  const { JSDOM } = require('jsdom')
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url: 'http://localhost/' })
  const previous = {
    window: global.window,
    document: global.document,
    navigator: global.navigator
  }
  global.window = dom.window
  global.document = dom.window.document
  global.navigator = dom.window.navigator
  global.SVGElement = dom.window.SVGElement
  global.Element = dom.window.Element
  global.Node = dom.window.Node
  global.HTMLElement = dom.window.HTMLElement
  global.localStorage = dom.window.localStorage
  const restore = () => {
    global.window = previous.window
    global.document = previous.document
    global.navigator = previous.navigator
  }
  return { dom, restore }
}

async function compileComponent(entry, stubs = {}) {
  const { build } = await import('vite')
  const vue = (await import('@vitejs/plugin-vue')).default
  const result = await build({
    configFile: false,
    root: process.cwd(),
    logLevel: 'silent',
    plugins: [
      {
        name: 'dom-test-stubs',
        enforce: 'pre',
        resolveId(id) {
          if (id === 'vue-router' && stubs.router) return '\0dom-test:router'
          const name = Object.keys(stubs).find(
            key => key !== 'router' && (id.endsWith('/' + key) || id.endsWith('/' + key + '.vue'))
          )
          if (name) return '\0dom-test:' + name
        },
        load(id) {
          if (id === '\0dom-test:router') return stubs.router
          if (id.startsWith('\0dom-test:')) return stubs[id.slice('\0dom-test:'.length)]
        }
      },
      vue()
    ],
    build: {
      write: false,
      lib: { entry: resolve(entry), formats: ['cjs'] },
      rollupOptions: { external: ['vue', 'pinia'] }
    }
  })
  const Module = require('node:module')
  const compiled = new Module(resolve('tests/dom-test-component.cjs'), module)
  compiled.filename = resolve('tests/dom-test-component.cjs')
  compiled.paths = module.paths
  compiled._compile(result[0].output.find(item => item.type === 'chunk').code, compiled.filename)
  return compiled.exports.default || compiled.exports
}

function columnInputStubs(api) {
  return {
    useApi: `export function useApi() { return ${api} }`,
    Toast: `export function useToast() { return { showToast() {} } }`,
    useImageUploader: `import { ref } from 'vue'; export function useImageUploader() { return { handleFileChange() {}, isUploading: ref(false), uploadProgress: ref(0), imageURL: ref(null) } }`,
    LongReinforcements: `import { h, defineComponent } from 'vue'; export default defineComponent({ setup() { return () => h('div') } })`,
    Stirrups: `import { h, defineComponent } from 'vue'; export default defineComponent({ setup() { return () => h('div') } })`,
    OnumanCombobox: `import { h, defineComponent } from 'vue'; export default defineComponent({ setup() { return () => h('div') } })`,
    ToolTip: `import { h, defineComponent } from 'vue'; export default defineComponent({ setup(_, { slots }) { return () => h('div', slots.default?.()) } })`,
    router: `export function useRoute() { return { query: { totalFloors: '4' } } }`
  }
}

test('typing into a unit input publishes the measurement without waiting for blur', async () => {
  const { dom, restore } = setupDom()
  try {
    const { createApp, h, nextTick } = require('vue')
    const { createPinia, setActivePinia } = require('pinia')
    setActivePinia(createPinia())
    const component = await compileComponent('src/renderer/src/components/INPUTS/UnitConverterInput.vue')
    let model = null
    let original = null
    const app = createApp({
      render: () => h(component, {
        modelValue: '',
        inputId: 'columnWidth',
        'onUpdate:modelValue': value => { model = value },
        'onUpdate:originalValue': value => { original = value }
      })
    })
    app.mount('#app')
    await nextTick()

    const input = document.querySelector('input')
    input.value = '25 cm'
    // Only the `input` event: this is what happens when the form is submitted from the
    // keyboard before the field loses focus.
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    await nextTick()

    assert.equal(model, '250.00 mm')
    assert.equal(original, '25 cm')

    // Invalid text must not leave the previous measurement in the parent state once committed.
    input.value = '25 xyz'
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    await nextTick()
    assert.equal(model, '250.00 mm')
    input.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    await nextTick()
    assert.equal(model, '')
    app.unmount()
  } finally {
    restore()
  }
})

test('the column form sends the typed dimensions even when nothing is blurred', async () => {
  const { dom, restore } = setupDom()
  try {
    const { createApp, h, nextTick } = require('vue')
    const { createPinia, setActivePinia } = require('pinia')
    setActivePinia(createPinia())
    let submitted = null
    const stubs = columnInputStubs(
      `{ get: async () => [], post: (url, payload) => { globalThis.__submitted = { url, payload }; return new Promise(() => {}) }, stripMm: value => (value || '').replace(/mm[²³]?/gi, '').trim() }`
    )
    delete globalThis.__submitted
    const component = await compileComponent('src/renderer/src/components/INPUTS/COLUMN/ColumnInputs.vue', stubs)
    const app = createApp({ render: () => h(component, { projectID: 42 }) })
    app.mount('#app')
    await nextTick()

    const type = async (selector, value) => {
      const element = document.querySelector(selector)
      assert.ok(element, `missing ${selector}`)
      element.value = value
      element.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      await nextTick()
    }

    const rectangle = document.querySelector('#rectangle')
    rectangle.checked = true
    rectangle.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    await nextTick()

    await type('#column-qty', '2')
    await type('#columnHeight', '3 m')
    await type('#clearCover', '4 cm')
    await type('#columnWidth', '25 cm')
    await type('#columnLength', '40 cm')

    document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
    await nextTick()

    submitted = globalThis.__submitted
    delete globalThis.__submitted
    assert.ok(submitted, 'the form posted')
    assert.equal(submitted.url, '/api/column/create')
    // These were all 0 before: the server had no dimensions to compute area/volume from.
    assert.deepEqual(
      [submitted.payload.height, submitted.payload.clear_cover, submitted.payload.width, submitted.payload.length, submitted.payload.quantity],
      [3000, 40, 250, 400, 2]
    )
    assert.deepEqual(
      [submitted.payload.height_original, submitted.payload.width_original, submitted.payload.length_original],
      ['3 m', '25 cm', '40 cm']
    )
    app.unmount()
  } finally {
    restore()
  }
})
