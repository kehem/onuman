'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const hook = require('../scripts/verify-packaged-deps.cjs')

let asar = null
try {
  asar = require('@electron/asar')
} catch {
  asar = null
}

const pkg = (dependencies = {}, extra = {}) => ({
  name: 'x',
  version: '1.0.0',
  dependencies,
  ...extra
})

/**
 * Write `files` (relative path -> package.json object) as an app directory and
 * pack it the way electron-builder does: `<out>/resources/app.asar`.
 */
async function pack(files, { mac = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onuman-asar-deps-'))
  const appDir = path.join(root, 'app')
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(appDir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(content))
  }

  const appOutDir = path.join(root, 'out')
  const archivePath = mac
    ? path.join(appOutDir, 'Onuman.app', 'Contents', 'Resources', 'app.asar')
    : path.join(appOutDir, 'resources', 'app.asar')
  fs.mkdirSync(path.dirname(archivePath), { recursive: true })
  await asar.createPackage(appDir, archivePath)

  return { root, appOutDir, archivePath }
}

async function rejects(run) {
  try {
    await run()
  } catch (error) {
    return error
  }
  assert.fail('expected the check to fail')
}

test(
  'verify-packaged-deps',
  { skip: asar === null && '@electron/asar is not installed' },
  async (t) => {
    await t.test('passes when the whole dependency tree is in the archive', async () => {
      const { appOutDir, archivePath } = await pack({
        'package.json': pkg({ express: '^5.1.0' }),
        'node_modules/express/package.json': pkg({ qs: '^6.14.0' }),
        'node_modules/qs/package.json': pkg({ 'side-channel': '^1.1.0' }),
        'node_modules/side-channel/package.json': pkg()
      })

      const result = await hook({ appOutDir })

      assert.equal(result.archivePath, archivePath)
      assert.equal(result.checked, 3)
      assert.deepEqual(result.missing, [])
    })

    await t.test('fails with the missing transitive dependency and its requirer', async () => {
      // Mirrors the shipped bug: dunder-proto cannot find call-bind-apply-helpers.
      const { appOutDir } = await pack({
        'package.json': pkg({ express: '^5.1.0' }),
        'node_modules/express/package.json': pkg({ qs: '^6.14.0' }),
        'node_modules/qs/package.json': pkg({ 'side-channel': '^1.1.0' }),
        'node_modules/side-channel/package.json': pkg({ 'get-intrinsic': '^1.3.0' }),
        'node_modules/get-intrinsic/package.json': pkg({ 'get-proto': '^1.0.1' }),
        'node_modules/get-proto/package.json': pkg({ 'dunder-proto': '^1.0.1' }),
        'node_modules/dunder-proto/package.json': pkg({ 'call-bind-apply-helpers': '^1.0.1' })
      })

      const error = await rejects(() => hook({ appOutDir }))

      assert.match(error.message, /call-bind-apply-helpers/)
      assert.match(error.message, /required by node_modules\/dunder-proto/)
      assert.deepEqual(error.missing, [
        { name: 'call-bind-apply-helpers', requiredBy: 'node_modules/dunder-proto' }
      ])
    })

    await t.test('accepts a dependency nested under the package that requires it', async () => {
      const { appOutDir } = await pack({
        'package.json': pkg({ a: '^1.0.0' }),
        'node_modules/a/package.json': pkg({ b: '^1.0.0' }),
        'node_modules/a/node_modules/b/package.json': pkg()
      })

      const result = await hook({ appOutDir })

      assert.equal(result.checked, 2)
      assert.deepEqual(result.missing, [])
    })

    await t.test('a nested copy shadows the hoisted one', async () => {
      const { appOutDir } = await pack({
        'package.json': pkg({ a: '^1.0.0', b: '^1.0.0' }),
        'node_modules/a/package.json': pkg({ b: '^2.0.0' }),
        'node_modules/b/package.json': pkg(),
        'node_modules/a/node_modules/b/package.json': pkg({ c: '^1.0.0' })
      })

      // The nested b needs c; the hoisted b does not. c is absent, so this must fail.
      const error = await rejects(() => hook({ appOutDir }))

      assert.deepEqual(error.missing, [{ name: 'c', requiredBy: 'node_modules/a/node_modules/b' }])
    })

    await t.test('resolves scoped packages', async () => {
      const { appOutDir } = await pack({
        'package.json': pkg({ '@scope/a': '^1.0.0' }),
        'node_modules/@scope/a/package.json': pkg({ '@scope/b': '^1.0.0' }),
        'node_modules/@scope/b/package.json': pkg()
      })

      const result = await hook({ appOutDir })

      assert.equal(result.checked, 2)
      assert.deepEqual(result.missing, [])
    })

    await t.test('ignores optional, peer and dev dependencies', async () => {
      const { appOutDir } = await pack({
        'package.json': pkg(
          {},
          {
            dependencies: { a: '^1.0.0' },
            optionalDependencies: { 'missing-optional': '^1.0.0' },
            peerDependencies: { 'missing-peer': '^1.0.0' },
            devDependencies: { 'missing-dev': '^1.0.0' }
          }
        ),
        'node_modules/a/package.json': pkg(
          {},
          {
            optionalDependencies: { 'another-optional': '^1.0.0' },
            peerDependencies: { 'another-peer': '^1.0.0' }
          }
        )
      })

      const result = await hook({ appOutDir })

      assert.equal(result.checked, 1)
      assert.deepEqual(result.missing, [])
    })

    await t.test('reports a missing direct dependency as required by the app', async () => {
      const { appOutDir } = await pack({
        'package.json': pkg({ express: '^5.1.0' })
      })

      const error = await rejects(() => hook({ appOutDir }))

      assert.deepEqual(error.missing, [{ name: 'express', requiredBy: 'the app' }])
    })

    await t.test('finds app.asar in the macOS bundle layout', async () => {
      const { appOutDir, archivePath } = await pack(
        {
          'package.json': pkg({ a: '^1.0.0' }),
          'node_modules/a/package.json': pkg()
        },
        { mac: true }
      )

      assert.equal(hook.findAsar(appOutDir), archivePath)
      const result = await hook({ appOutDir })
      assert.equal(result.checked, 1)
    })

    await t.test('does not loop forever on dependency cycles', async () => {
      const { appOutDir } = await pack({
        'package.json': pkg({ a: '^1.0.0' }),
        'node_modules/a/package.json': pkg({ b: '^1.0.0' }),
        'node_modules/b/package.json': pkg({ a: '^1.0.0' })
      })

      const result = await hook({ appOutDir })

      assert.equal(result.checked, 2)
    })

    await t.test('skips when VERIFY_PACKAGED_DEPS is off', async () => {
      const { appOutDir } = await pack({
        'package.json': pkg({ express: '^5.1.0' })
      })
      process.env.VERIFY_PACKAGED_DEPS = 'off'
      try {
        assert.equal(await hook({ appOutDir }), null)
      } finally {
        delete process.env.VERIFY_PACKAGED_DEPS
      }
    })

    await t.test('skips instead of failing when there is nothing to inspect', async () => {
      assert.equal(await hook({ appOutDir: path.join(os.tmpdir(), 'onuman-does-not-exist') }), null)
      assert.equal(await hook({}), null)
    })
  }
)
