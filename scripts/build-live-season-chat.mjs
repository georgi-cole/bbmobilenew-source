import { builtinModules } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

export async function buildLiveSeasonChat() {
  const outDir = await mkdtemp(join(tmpdir(), 'big-eye-live-season-'))
  const root = fileURLToPath(new URL('../', import.meta.url))
  const clean = () => rm(outDir, { recursive: true, force: true })
  try {
    await build({
      root,
      configFile: false,
      envFile: false,
      envPrefix: [],
      publicDir: false,
      logLevel: 'error',
      ssr: { noExternal: true },
      build: {
        ssr: fileURLToPath(new URL('../server/live/seasonChat.ts', import.meta.url)),
        outDir,
        target: 'es2022',
        rollupOptions: {
          external: [...builtinModules, ...builtinModules.map((name) => `node:${name}`)],
          output: { entryFileNames: 'season-chat.mjs' },
        },
      },
    })
    return await import(pathToFileURL(join(outDir, 'season-chat.mjs')).href)
  } finally {
    await clean()
  }
}
