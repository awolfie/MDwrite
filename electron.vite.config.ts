import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import { thirdPartyLicenses } from './scripts/third-party-licenses'

export default defineConfig({
  main: {
    build: {
      rollupOptions: { input: { index: resolve('src/main/index.ts') } }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts') },
        // Sandboxed preload scripts must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    root: resolve('src/renderer'),
    // The main process and preload bundle no third-party packages; Electron ships unbundled.
    plugins: [thirdPartyLicenses({ root: resolve('.'), alsoInclude: ['electron'] })],
    build: {
      rollupOptions: { input: { index: resolve('src/renderer/index.html') } }
    }
  }
})
