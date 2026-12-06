#!/usr/bin/env node
'use strict'

/**
 * electron-builder `afterPack` hook.
 *
 * Fails the build when a production dependency of the app cannot be resolved
 * inside the packaged `app.asar`. Without this check a dependency that was
 * dropped during packaging only shows up on the user's machine, as a
 * "Cannot find module 'x'" crash right after installation.
 *
 * Resolution mirrors Node's own algorithm, but runs against the archive
 * listing: a dependency of the package at `node_modules/a/node_modules/b` is
 * looked up in that package's `node_modules`, then in each ancestor's
 * `node_modules`, up to the archive root.
 *
 * Only `dependencies` are required. `optionalDependencies`,
 * `peerDependencies` and `devDependencies` are ignored, since their absence
 * is not a crash.
 *
 * Set VERIFY_PACKAGED_DEPS=off to skip the check.
 */

const fs = require('fs')
const path = require('path')

const LABEL = '[verify-packaged-deps]'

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

function readPackageJson(asar, archivePath, packageDir, sep = path.sep) {
  const file = packageDir === '' ? 'package.json' : `${packageDir}/package.json`
  return JSON.parse(asar.extractFile(archivePath, toArchivePath(file, sep)).toString('utf8'))
}

/**
 * Walk the production dependency closure inside the archive.
 *
 * @param {object} asar the `@electron/asar` module
 * @param {string} archivePath path to `app.asar`
 * @param {string} sep platform separator, `path.sep` by default
 * @returns {{ checked: number, missing: Array<{ name: string, requiredBy: string }> }}
 */
function verifyAsarDeps(asar, archivePath, sep = path.sep) {
  const files = new Set(asar.listPackage(archivePath).map((entry) => toPosix(entry, sep)))
  if (!files.has('package.json')) {
    throw new Error(`${LABEL} package.json is missing from the root of ${archivePath}`)
  }

  const missing = []
  const visited = new Set()
  const queue = [{ dir: '', pkg: readPackageJson(asar, archivePath, '', sep) }]

  while (queue.length > 0) {
    const { dir, pkg } = queue.shift()
    const requiredBy = dir === '' ? 'the app' : dir

    for (const name of Object.keys(pkg.dependencies || {})) {
      const resolved = resolveInArchive(files, dir, name)
      if (resolved === null) {
        missing.push({ name, requiredBy })
        continue
      }
      if (visited.has(resolved)) {
        continue
      }
      visited.add(resolved)
      queue.push({ dir: resolved, pkg: readPackageJson(asar, archivePath, resolved, sep) })
    }
  }

  return { checked: visited.size, missing }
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

  const { checked, missing } = verifyAsarDeps(asar, archivePath)

  if (missing.length === 0) {
    console.log(
      `${LABEL} ${checked} production dependenc${checked === 1 ? 'y is' : 'ies are'} present in ${path.basename(archivePath)}`
    )
    return { archivePath, checked, missing }
  }

  const details = missing
    .map(({ name, requiredBy }) => `  - ${name} (required by ${requiredBy})`)
    .join('\n')
  const error = new Error(
    `${LABEL} ${missing.length} production dependenc${missing.length === 1 ? 'y is' : 'ies are'} ` +
      `missing from ${archivePath}:\n${details}\n\n` +
      'The installed app would crash with "Cannot find module".\n' +
      'Fix: make node_modules match package-lock.json (run `npm ci`, or delete node_modules and run ' +
      '`npm install`), then build again. If a package is genuinely not needed, set ' +
      'VERIFY_PACKAGED_DEPS=off to skip this check.'
  )
  error.missing = missing
  throw error
}

module.exports = run
module.exports.run = run
module.exports.findAsar = findAsar
module.exports.toPosix = toPosix
module.exports.toArchivePath = toArchivePath
module.exports.resolveInArchive = resolveInArchive
module.exports.verifyAsarDeps = verifyAsarDeps
