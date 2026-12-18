import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const output = process.argv[2]
if (!output) throw new Error('Provide an output directory for the Live Edge Function.')
const root = fileURLToPath(new URL('../', import.meta.url))
await build({
  root,
  configFile: false,
  envDir: false,
  envPrefix: [],
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: fileURLToPath(new URL('../supabase/functions/live-season/index.ts', import.meta.url)),
    outDir: resolve(output),
    emptyOutDir: false,
    target: 'es2022',
    rollupOptions: {
      external: [/^node:/, /^npm:/],
      output: { entryFileNames: 'index.mjs' },
    },
  },
})
