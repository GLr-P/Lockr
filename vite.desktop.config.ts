// Builds the Windows app's main process and preload (Node side) into out/main. The page itself is the normal
// Vite build with base "/" into out/renderer (see the app:build script).
import { builtinModules } from 'node:module'
import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'out/main',
    emptyOutDir: true,
    ssr: true,
    target: 'node22',
    minify: false,
    rollupOptions: {
      input: { main: 'desktop/main.ts', preload: 'desktop/preload.ts' },
      external: ['electron', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
      output: { format: 'cjs', entryFileNames: '[name].cjs' },
    },
  },
})
