#!/usr/bin/env node
'use strict'

/**
 * electron-builder `afterPack` hook.
 *
 * Fails the build when the packaged `app.asar` cannot satisfy what the app
 * loads at runtime. Without this check a dependency that was dropped during
 * packaging only shows up on the user's machine, as a "Cannot find module 'x'"
 * crash right after installation.
 *
 * Two things are checked, both against the archive listing:
 *
 * 1. Runtime entry points (`out/main/index.js`, `out/preload/index.js`, or
 *    whatever `main` points at). Every bare `require()` / `import()` in them
 *    must resolve, and so must every `dependencies` entry of the packages it
 *    reaches. This is the check that matters: electron-vite bundles the HTTP
 *    server into the main bundle, so the archive is never asked for express,
 *    cors or the qs / side-channel tree, even though they are production
 *    dependencies.
 *
 * 2. The root `dependencies` closure, but only for the packages the archive is
 *    expected to carry. electron-builder 25 builds its dependency list with
 *    app-builder's `node-dep-tree --flatten`, which marks packages it finds
 *    nested in the build machine's node_modules as `conflictDependency` and
 *    *replaces* the hoisted entry with them. It then unpacks that nested copy
 *    under `node_modules/<parent>/node_modules/`. The dependencies of such a
 *    package (say `es-to-primitive -> es-abstract-get`) are still ordinary
 *    dependencies, so requiring them from the app root — as this check did
 *    until now — reports packages that no module in the archive ever asks
 *    for and that the packaging tool never intended to hoist. Those are
 *    skipped here, and the entry-point check above still guarantees that
 *    nothing the app actually loads is missing.
 *
 * Resolution mirrors Node's own algorithm, but runs against the archive
 * listing: a dependency of the package at `node_modules/a/node_modules/b` is
 * looked up in that package's `node_modules`, then in each ancestor's
 * `node_modules`, up to the archive root.
 *
 * Only `dependencies` are required. `optionalDependencies`,
 * `peerDependencies` and `devDependencies` are ignored, since their absence
 * is not a crash. `@types/*` packages are ignored everywhere: they are
 * compiler input, and electron-builder strips `.d.ts` from the archive.
 *
 * Set VERIFY_PACKAGED_DEPS=off to skip the check.
 */

const fs = require('fs')
const path = require('path')
const { builtinModules } = require('module')

const LABEL = '[verify-packaged-deps]'

/** Entry points electron-vite writes; `main` from package.json is used too. */
const DEFAULT_ENTRIES = ['out/main/index.js', 'out/preload/index.js']

const BUILTINS = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)])

/**
 * Modules the Electron runtime provides itself, so they are never installed in
 * `node_modules` or shipped in `app.asar`.
 */
function isFrameworkModule(specifier) {
  return specifier === 'electron' || specifier.startsWith('electron/')
}

/**
 * `@types/*` packages only carry `.d.ts` declarations: they are development
 * input for the compiler, never loaded by the packaged app (electron-builder
 * strips `.d.ts` as well). Several production packages list them under
 * `dependencies`. Treat them as type-only everywhere.
 */
function isTypesOnly(specifier) {
  return specifier.startsWith('@types/')
}

function loadAsar() {
  try {
    return require('@electron/asar')
  } catch {
    return null
  }
}

/** Locate `app.asar` in the layout electron-builder just produced. */
function findAsar(appOutDir) {
  const candidates = [path.join(appOutDir, 'resources', 'app.asar')]

  let entries = []
  try {
    entries = fs.readdirSync(appOutDir)
  } catch {
    return null
  }
  for (const entry of entries) {
    if (entry.endsWith('.app')) {
      candidates.push(path.join(appOutDir, entry, 'Contents', 'Resources', 'app.asar'))
    }
  }

  return candidates.find((candidate) => fs.existsSync(candidate)) || null
}

/**
 * `@electron/asar` works with platform-native paths. On Windows `listPackage`
 * returns entries such as `\node_modules\express\package.json`, and
 * `extractFile` resolves the directory with `dirname(p).split(path.sep)`, so it
 * only understands backslashes there. Everything in this file works with
 * archive-relative posix paths, so entries are normalised on the way in and
 * converted back on the way out.
 *
 * @param {string} entry an entry as returned by `listPackage`
 * @param {string} sep platform separator, `path.sep` by default
 * @returns {string} posix path without a leading slash
 */
function toPosix(entry, sep = path.sep) {
  const posix = sep === '\\' ? entry.split('\\').join('/') : entry
  return posix.replace(/^\/+/, '')
}

/**
 * Inverse of {@link toPosix} for `extractFile`.
 *
 * @param {string} file archive-relative posix path
 * @param {string} sep platform separator, `path.sep` by default
 * @returns {string} path in the form `extractFile` expects
 */
function toArchivePath(file, sep = path.sep) {
  return sep === '\\' ? file.split('/').join('\\') : file
}

/**
 * Node-style lookup of `name` from the package rooted at `fromDir`
 * (a posix path inside the archive, '' for the app root).
 *
 * @param {Set<string>} files archive entries, without a leading slash
 * @returns {string | null} the package directory, or null when not found
 */
function resolveInArchive(files, fromDir, name) {
  const parts = fromDir === '' ? [] : fromDir.split('/')

  for (let i = parts.length; i >= 0; i--) {
    const candidate = [...parts.slice(0, i), 'node_modules', name].join('/')
    if (files.has(`${candidate}/package.json`)) {
      return candidate
    }
  }

  return null
}

/** Package name of a `require()` specifier, e.g. `@scope/a/b` -> `@scope/a`. */
function packageNameOf(specifier) {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

/**
 * Bare specifiers a bundle loads at runtime: `require('x')` and `import('x')`.
 *
 * @param {string} code
 * @returns {Set<string>}
 */
function runtimeSpecifiers(code) {
  const specifiers = new Set()
  for (const pattern of [
    /\brequire\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g
  ]) {
    for (const match of code.matchAll(pattern)) {
      const specifier = match[1]
      if (!specifier.startsWith('.') && !specifier.startsWith('/')) {
        specifiers.add(specifier)
      }
    }
  }
  return specifiers
}

function readPackageJson(asar, archivePath, packageDir, sep = path.sep) {
  const file = packageDir === '' ? 'package.json' : `${packageDir}/package.json`
  return JSON.parse(asar.extractFile(archivePath, toArchivePath(file, sep)).toString('utf8'))
}

/**
 * Walk production dependencies inside the archive, starting from `roots`.
 *
 * A root with `dir === ''` is a dependency of the app itself, and is reported
 * as such when it is missing.
 *
 * @param {Set<string>} files archive entries, without a leading slash
 * @param {Array<{ dir: string, name: string }>} roots
 * @returns {{ visited: Set<string>, missing: Array<{ name: string, requiredBy: string }> }}
 */
function walkProductionDeps(asar, archivePath, files, roots, sep = path.sep) {
  const visited = new Set()
  const missing = []
  const queue = roots.map((root) => ({ dir: root.dir, name: root.name, requiredBy: null }))

  while (queue.length > 0) {
    const { dir, name, requiredBy } = queue.shift()
    const resolved = resolveInArchive(files, dir, name)

    if (resolved === null) {
      // `dir === ''` means the app itself is the requirer.
      missing.push({ name, requiredBy: requiredBy === null ? 'the app' : requiredBy })
      continue
    }
    if (visited.has(resolved)) {
      continue
    }
    visited.add(resolved)

    const pkg = readPackageJson(asar, archivePath, resolved, sep)
    for (const dependency of Object.keys(pkg.dependencies || {})) {
      queue.push({ dir: resolved, name: dependency, requiredBy: resolved })
    }
  }

  return { visited, missing }
}

/**
 * Packages the app actually loads, and the archive entries they need.
 *
 * @param {object} asar the `@electron/asar` module
 * @param {string} archivePath path to `app.asar`
 * @param {{ sep?: string, files?: Set<string> }} [options]
 *   `files` is the archive listing, read from `archivePath` when omitted
 * @returns {{ entries: string[], packages: Set<string>, missing: Array }}
 *   `packages` holds the package directories the entry points reach
 */
function verifyEntryPoints(asar, archivePath, options = {}) {
  const { sep = path.sep } = options
  const files =
    options.files || new Set(asar.listPackage(archivePath).map((entry) => toPosix(entry, sep)))
  const rootPkg = readPackageJson(asar, archivePath, '', sep)
  const candidates = new Set(DEFAULT_ENTRIES)
  if (typeof rootPkg.main === 'string') {
    candidates.add(path.posix.normalize(toPosix(rootPkg.main, sep === '\\' ? '\\' : '/')))
  }

  const entries = []
  const roots = []
  for (const entry of candidates) {
    if (!files.has(entry)) {
      continue
    }
    entries.push(entry)

    const code = asar.extractFile(archivePath, toArchivePath(entry, sep)).toString('utf8')
    for (const specifier of runtimeSpecifiers(code)) {
      if (BUILTINS.has(specifier) || isFrameworkModule(specifier) || isTypesOnly(specifier)) {
        continue
      }
      roots.push({ dir: '', name: packageNameOf(specifier), requiredBy: null })
    }
  }

  const { visited, missing } = walkProductionDeps(asar, archivePath, files, roots, sep)
  return { entries, packages: visited, missing }
}

/**
 * Is `name` a package electron-builder deliberately left out of the root
 * `node_modules`?
 *
 * app-builder's `node-dep-tree --flatten` registers packages it finds nested in
 * the build machine's node_modules as a `conflictDependency` of their parent
 * and drops the hoisted entry from the flat list. The parent is then copied
 * with the nested package inside it, so the root copy is not expected to exist.
 *
 * @param {string} name package name
 * @param {Set<string>} files the archive listing
 * @returns {boolean} true when the package is carried only inside another one
 */
function isNestedOnly(name, files) {
  const suffix = `/node_modules/${name}`
  for (const file of files) {
    if (!file.endsWith(`${suffix}/package.json`)) {
      continue
    }
    const dir = file.slice(0, -'/package.json'.length)
    const parent = dir.slice(0, dir.length - suffix.length)
    // `node_modules/a/node_modules/b`: carried inside package a, which the
    // archive does hold, instead of at the root.
    if (parent !== '') {
      return true
    }
  }
  return false
}

/**
 * Walk the production dependency closure of the archive's package.json.
 *
 * @param {object} asar the `@electron/asar` module
 * @param {string} archivePath path to `app.asar`
 * @param {{ sep?: string, files?: Set<string> }} [options]
 *   `files` is the archive listing, read from `archivePath` when omitted
 * @returns {{ checked: number, missing: Array<{ name: string, requiredBy: string }> }}
 */
function verifyAsarDeps(asar, archivePath, options = {}) {
  const { sep = path.sep } = options
  const files =
    options.files || new Set(asar.listPackage(archivePath).map((entry) => toPosix(entry, sep)))
  if (!files.has('package.json')) {
    throw new Error(`${LABEL} package.json is missing from the root of ${archivePath}`)
  }

  const rootPkg = readPackageJson(asar, archivePath, '', sep)
  const roots = Object.keys(rootPkg.dependencies || {})
    .filter((name) => !isTypesOnly(name))
    .map((name) => ({ dir: '', name, requiredBy: null }))

  const result = walkProductionDeps(asar, archivePath, files, roots, sep)
  result.missing = result.missing.filter(
    ({ name }) =>
      // What the entry points load is covered by verifyEntryPoints, and
      // type-only packages ship no runtime code.
      !isTypesOnly(name) && !isNestedOnly(name, files)
  )

  return { checked: result.visited.size, missing: result.missing }
}

/**
 * @param {{ appOutDir?: string }} context electron-builder afterPack context
 * @returns {Promise<{ archivePath: string, checked: number, missing: Array } | null>}
 *   null when the check was skipped; rejects when a dependency is missing
 */
async function run(context) {
  if (String(process.env.VERIFY_PACKAGED_DEPS || '').toLowerCase() === 'off') {
    console.log(`${LABEL} skipped (VERIFY_PACKAGED_DEPS=off)`)
    return null
  }

  const asar = loadAsar()
  if (asar === null) {
    console.warn(`${LABEL} warning: @electron/asar is not installed, skipping the check`)
    return null
  }

  const appOutDir = context && context.appOutDir
  if (!appOutDir) {
    console.warn(`${LABEL} warning: no appOutDir in the afterPack context, skipping the check`)
    return null
  }

  const archivePath = findAsar(appOutDir)
  if (archivePath === null) {
    console.warn(`${LABEL} warning: no app.asar found in ${appOutDir}, skipping the check`)
    return null
  }

  const files = new Set(asar.listPackage(archivePath).map((entry) => toPosix(entry)))
  const entryPoints = verifyEntryPoints(asar, archivePath, { files })
  const { checked, missing } = verifyAsarDeps(asar, archivePath, { files })

  // Several entry points can load the same missing package.
  const all = []
  const reported = new Set()
  for (const item of [...entryPoints.missing, ...missing]) {
    const key = `${item.name} in ${item.requiredBy}`
    if (!reported.has(key)) {
      reported.add(key)
      all.push(item)
    }
  }

  if (all.length === 0) {
    const entries = entryPoints.entries.length
    console.log(
      `${LABEL} checked ${entries} entr${entries === 1 ? 'y point' : 'y points'} and ` +
        `${checked} production dependenc${checked === 1 ? 'y' : 'ies'} in ` +
        `${path.basename(archivePath)}, all present`
    )
    return { archivePath, checked, missing: all }
  }

  const details = all
    .map(({ name, requiredBy }) => `  - ${name} (required by ${requiredBy})`)
    .join('\n')
  const error = new Error(
    `${LABEL} ${all.length} production dependenc${all.length === 1 ? 'y is' : 'ies are'} ` +
      `missing from ${archivePath}:\n${details}\n\n` +
      'The installed app would crash with "Cannot find module".\n' +
      'Fix: make node_modules match package-lock.json (run `npm ci`, or delete node_modules and run ' +
      '`npm install`), then build again. If a package is genuinely not needed, set ' +
      'VERIFY_PACKAGED_DEPS=off to skip this check.'
  )
  error.missing = all
  throw error
}

module.exports = run
module.exports.run = run
module.exports.findAsar = findAsar
module.exports.toPosix = toPosix
module.exports.toArchivePath = toArchivePath
module.exports.resolveInArchive = resolveInArchive
module.exports.packageNameOf = packageNameOf
module.exports.runtimeSpecifiers = runtimeSpecifiers
module.exports.verifyAsarDeps = verifyAsarDeps
module.exports.verifyEntryPoints = verifyEntryPoints
