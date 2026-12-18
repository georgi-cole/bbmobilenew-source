import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--output' || !args[1])) {
  throw new Error('Usage: node scripts/run-live-mode-spike.mjs [--output path.json]')
}
const outputDirectory = await mkdtemp(join(tmpdir(), 'big-eye-live-spike-'))
try {
  await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    ssr: { noExternal: true },
    build: {
      ssr: resolve(root, 'src/live/spike.ts'),
      outDir: outputDirectory,
      emptyOutDir: true,
      target: 'es2022',
      rollupOptions: { output: { entryFileNames: 'spike.mjs' } },
    },
  })
  const { runLiveModeSpike } = await import(pathToFileURL(join(outputDirectory, 'spike.mjs')).href)
  const report = `${JSON.stringify(runLiveModeSpike(), null, 2)}\n`
  if (args.length) {
    const reportPath = resolve(root, args[1])
    await mkdir(dirname(reportPath), { recursive: true })
    await writeFile(reportPath, report)
  }
  process.stdout.write(report)
} finally {
  await rm(outputDirectory, { recursive: true, force: true })
}
