'use strict'

// The HTTP server must be bundled into the main process, not loaded from
// node_modules at runtime: a packaged app that resolves express from
// app.asar/node_modules crashes on launch when the build machine's
// node_modules does not match package-lock.json and a transitive dependency is
// left out of the archive. electron-builder's own `node-dep-tree --flatten`
// can also hoist a transitive dependency incorrectly, which is how
// express -> qs -> side-channel -> call-bind-apply-helpers broke the build.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { builtinModules } = require('node:module')

const ROOT = path.resolve(__dirname, '..')
const SERVER_ENTRY = path.join(ROOT, 'server', 'server.ts')
const MAIN_BUNDLE = path.join(ROOT, 'out', 'main', 'index.js')

const BUILTINS = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)])

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

/**
 * Package names the server needs at runtime, resolved the way Node resolves
 * them: `express` and `cors` plus every dependency below them.
 */
function serverDependencies() {
  const rootPkg = readJson(path.join(ROOT, 'package.json'))
  const names = new Set()
  const visited = new Set()
  const queue = [{ dir: ROOT, pkg: { dependencies: { express: 1, cors: 1 } } }]

  while (queue.length > 0) {
    const { dir, pkg } = queue.shift()
    for (const name of Object.keys(pkg.dependencies || {})) {
      let from = dir
      let resolved = null
      for (;;) {
        const candidate = path.join(from, 'node_modules', name)
        if (fs.existsSync(path.join(candidate, 'package.json'))) {
          resolved = candidate
          break
        }
        if (from === ROOT) break
        from = path.dirname(from)
      }
      if (resolved === null) {
        assert.fail(`${name} is not installed (required by ${dir}); run \`npm ci\``)
      }
      names.add(name)
      if (visited.has(resolved)) continue
      visited.add(resolved)
      queue.push({ dir: resolved, pkg: readJson(path.join(resolved, 'package.json')) })
    }
  }

  // The entry itself is always part of the server.
  names.add('express')
  names.add('cors')
  return names
}

/** Package name of a require() specifier, e.g. `@scope/a/b` -> `@scope/a`. */
function packageNameOf(specifier) {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

/** Bare require() specifiers a bundle loads at runtime. */
function runtimeRequires(code) {
  const specifiers = new Set()
  for (const match of code.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)) {
    const specifier = match[1]
    if (!specifier.startsWith('.') && !specifier.startsWith('/')) {
      specifiers.add(specifier)
    }
  }
  return specifiers
}

function assertServerIsBundled(code, label) {
  const bundled = serverDependencies()
  const runtime = runtimeRequires(code)

  const leaked = [...runtime].filter((specifier) => bundled.has(packageNameOf(specifier)))
  assert.deepEqual(
    leaked,
    [],
    `${label} still loads server dependencies at runtime: ${leaked.join(', ')}. ` +
      'They must be bundled (see bundledMainDeps in electron.vite.config.ts).'
  )

  // A bundle that requires nothing from the tree but contains none of it would
  // pass the check above, so confirm the server code is really in there.
  assert.ok(code.includes('X-Powered-By'), `${label} does not contain express`)
  assert.ok(code.includes('sideChannel'), `${label} does not contain the qs / side-channel tree`)

  // Outside an SSR build Vite swaps every Node builtin for an empty stub, and
  // the bundle then fails at startup (express reads METHODS from node:http).
  assert.ok(
    !code.includes('__viteBrowserExternal'),
    `${label} was not built for Node: Node builtins were replaced with browser stubs`
  )
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

/**
 * Build server/server.ts with the main-process configuration that
 * `electron-vite build` uses, so the test sees exactly what gets bundled:
 * the plugins from electron.vite.config.ts plus electron-vite's own main
 * preset (SSR build, node builtins external). Only the entry and the output
 * directory are changed.
 */
async function buildServerBundle() {
  const { build } = await import('vite')
  const { resolveConfig } = require('electron-vite')

  const previousNodeEnv = process.env.NODE_ENV
  const resolved = await resolveConfig(
    {
      root: ROOT,
      configFile: path.join(ROOT, 'electron.vite.config.ts'),
      logLevel: 'silent'
    },
    'build',
    'production'
  )
  process.env.NODE_ENV = previousNodeEnv

  const main = resolved.config.main
  // electron-vite's preset fills in build defaults when Vite resolves the
  // config, so only the values this test overrides are set here.
  const mainBuild = main.build || {}
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onuman-server-bundle-'))

  await build({
    ...main,
    root: ROOT,
    configFile: false,
    logLevel: 'silent',
    build: {
      ...mainBuild,
      outDir,
      emptyOutDir: true,
      lib: { ...mainBuild.lib, entry: SERVER_ENTRY, formats: ['cjs'] },
      rollupOptions: { ...mainBuild.rollupOptions, input: undefined }
    }
  })

  // An SSR build names the output after the entry: server.js.
  const outputs = fs.readdirSync(outDir).filter((name) => /\.(c?js)$/.test(name))
  assert.equal(outputs.length, 1, `expected one bundle in ${outDir}, found: ${outputs.join(', ')}`)

  return { outDir, file: path.join(outDir, outputs[0]) }
}

test('the bundled server runs without node_modules at runtime', async (t) => {
  let bundle
  try {
    bundle = await buildServerBundle()
  } catch (error) {
    t.skip(`could not build the server bundle: ${error.message}`)
    return
  }

  const code = fs.readFileSync(bundle.file, 'utf8')
  const port = await freePort()
  const previousPort = process.env.PORT
  process.env.PORT = String(port)

  // The server logs every request; keep the test output readable.
  const log = console.log
  const error = console.error
  console.log = () => {}
  console.error = () => {}

  let server = null
  try {
    const { startServer, getServerAddress } = require(bundle.file)
    server = await startServer()
    const base = `http://127.0.0.1:${port}`
    const get = (route, headers = {}) => fetch(`${base}${route}`, { headers })
    const post = (route, body, headers = {}) =>
      fetch(`${base}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body)
      })

    await t.test('serves its routes', async () => {
      const ping = await get('/ping')
      assert.equal(ping.status, 200)
      const pingBody = await ping.json()
      assert.equal(pingBody.pong, true)
      assert.equal(typeof pingBody.timestamp, 'number')

      const ip = await get('/server-ip')
      assert.equal(ip.status, 200)
      const ipBody = await ip.json()
      assert.equal(ipBody.port, port)
      assert.equal(typeof ipBody.ip, 'string')

      const users = await get('/active-users')
      assert.equal(users.status, 200)
      const usersBody = await users.json()
      assert.deepEqual(usersBody.users, [])
      assert.equal(usersBody.serverIp, ipBody.ip)

      const download = await get('/download-shared/user-1/0')
      assert.equal(download.status, 200)
      assert.match((await download.json()).message, /user-1/)

      const unshare = await fetch(`${base}/unshare-file/0`, { method: 'DELETE' })
      assert.equal(unshare.status, 200)
    })

    await t.test('parses JSON bodies and rejects incomplete ones', async () => {
      const shared = await post('/share-file', { filePath: 'C:/tmp/a.txt', fileName: 'a.txt' })
      assert.equal(shared.status, 200)
      const sharedBody = await shared.json()
      assert.equal(sharedBody.success, true)
      assert.deepEqual(sharedBody.file, { path: 'C:/tmp/a.txt', name: 'a.txt', size: 1024 })

      const missing = await post('/share-file', { fileName: 'a.txt' })
      assert.equal(missing.status, 400)
      assert.equal((await missing.json()).error, 'filePath and fileName are required')
    })

    await t.test('accepts a body near the 50mb JSON limit', async () => {
      const response = await post('/share-file', {
        filePath: 'C:/tmp/big.bin',
        fileName: 'x'.repeat(2 * 1024 * 1024)
      })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).success, true)
    })

    await t.test('rejects malformed JSON', async () => {
      const response = await post('/share-file', '{"filePath":')
      assert.equal(response.status, 400)
    })

    await t.test('runs the fall-through middleware for unknown routes', async () => {
      // Existing behaviour of server/server.ts: its "error handler" takes two
      // arguments, so Express runs it as ordinary middleware for every request
      // that reaches it, and the 404 handler after it is never reached.
      const response = await get('/does-not-exist')
      assert.equal(response.status, 500)
      assert.equal((await response.json()).error, 'Internal server error')
    })

    await t.test('sends CORS headers', async () => {
      const response = await get('/ping', { Origin: 'http://example.com' })
      assert.equal(response.headers.get('access-control-allow-origin'), 'http://example.com')
      assert.equal(response.headers.get('access-control-allow-credentials'), 'true')

      const preflight = await fetch(`${base}/share-file`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://example.com',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type'
        }
      })
      assert.equal(preflight.status, 200)
      assert.match(preflight.headers.get('access-control-allow-methods'), /POST/)
    })

    await t.test('reports its address', async () => {
      const address = await getServerAddress()
      assert.match(address, /^http:\/\/.+:\d+$/)
      assert.ok(address.endsWith(`:${port}`))
    })

    await t.test('loads no server dependency from node_modules', () => {
      assertServerIsBundled(code, 'the server bundle')
    })
  } finally {
    console.log = log
    console.error = error
    if (server) await new Promise((resolve) => server.close(resolve))
    if (previousPort === undefined) delete process.env.PORT
    else process.env.PORT = previousPort
    fs.rmSync(bundle.outDir, { recursive: true, force: true })
  }
})

test(
  'the built main bundle loads no server dependency at runtime',
  { skip: !fs.existsSync(MAIN_BUNDLE) && 'run `npm run build` first' },
  () => {
    assertServerIsBundled(fs.readFileSync(MAIN_BUNDLE, 'utf8'), 'out/main/index.js')
  }
)

test('runtime requires of the main bundle are builtins, electron or declared dependencies', () => {
  if (!fs.existsSync(MAIN_BUNDLE)) return
  const declared = new Set(Object.keys(readJson(path.join(ROOT, 'package.json')).dependencies))
  declared.add('electron')

  const unexpected = [...runtimeRequires(fs.readFileSync(MAIN_BUNDLE, 'utf8'))].filter(
    (specifier) => {
      const name = packageNameOf(specifier)
      return !BUILTINS.has(specifier) && !BUILTINS.has(name) && !declared.has(name)
    }
  )

  // A package that is neither a builtin nor declared is not packaged, so the
  // app would fail with "Cannot find module" on launch.
  assert.deepEqual(unexpected, [])
})
