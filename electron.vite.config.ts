// electron.vite.config.ts
import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

/**
 * Main-process dependencies that are bundled into out/main/index.js instead
 * of being loaded from node_modules at runtime.
 *
 * The HTTP server (server/server.ts) and everything it pulls in belong here,
 * so a packaged app never has to resolve them from app.asar/node_modules. A
 * node_modules on the build machine that does not match package-lock.json can
 * otherwise leave a transitive dependency out of the archive, and the app then
 * crashes on launch with "Cannot find module" (this happened with
 * call-bind-apply-helpers, a dependency of express -> qs -> side-channel).
 *
 * Anything server/server.ts imports must be listed here. A dependency that is
 * left out stays external: the packaged app then requires it from
 * app.asar/node_modules, and the afterPack check in
 * scripts/verify-packaged-deps.cjs fails the build if it is missing there.
 *
 * call-bind-apply-helpers is a direct dependency as a fallback for anything
 * else that might require it; it is part of the express tree, so it is
 * bundled here as well.
 */
const bundledMainDeps = ['express', 'cors', 'call-bind-apply-helpers']

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: bundledMainDeps })],
    css: {
      devSourcemap: true
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [vue()]
  }
})
