import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import {
  buildLivePreviewClient,
  collectLivePreviewPublicMedia,
  livePreviewHeaders,
} from './run-live-mode-preview.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'big-eye-live-client-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  async function write(path, content) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  await write(
    'dev/live-preview/index.html',
    '<!doctype html><html><body><script type="module" src="/src/live/preview/main.ts"></script></body></html>'
  )
  await mkdir(join(root, 'public'))
  return { root, write, build: () => buildLivePreviewClient(root, join(root, 'built')) }
}

test('build publishes only emitted files, without environment injection or source maps', async (t) => {
  const project = await fixture(t)
  const previous = process.env.VITE_LIVE_PREVIEW_PRIVATE_TEST
  process.env.VITE_LIVE_PREVIEW_PRIVATE_TEST = 'process-environment-secret-sentinel'
  t.after(() => {
    if (previous === undefined) delete process.env.VITE_LIVE_PREVIEW_PRIVATE_TEST
    else process.env.VITE_LIVE_PREVIEW_PRIVATE_TEST = previous
  })
  await project.write('.env', 'VITE_FILE_SECRET=file-environment-secret-sentinel\n')
  await project.write(
    'src/live/preview/main.ts',
    "import './main.css'; document.body.textContent = JSON.stringify(import.meta.env)"
  )
  await project.write(
    'src/live/preview/main.css',
    "@import url('https://fonts.googleapis.com/css2?family=Montserrat&display=swap'); body{color:white}"
  )
  const result = await project.build()
  assert.ok(result.files.has('/'))
  assert.ok(result.files.has('/index.html'))
  assert.ok([...result.files.keys()].some((path) => /^\/preview-static\/.*\.js$/.test(path)))
  assert.ok(
    [...result.files.keys()].every(
      (path) => path === '/' || path === '/index.html' || path.startsWith('/preview-static/')
    )
  )
  assert.equal(result.files.has('/src/live/preview/main.ts'), false)
  assert.equal(result.files.has('/.env'), false)
  const text = (
    await Promise.all([...result.files.values()].map(([path]) => readFile(path, 'utf8')))
  ).join('\n')
  assert.doesNotMatch(
    text,
    /process-environment-secret-sentinel|file-environment-secret-sentinel|sourceMappingURL/
  )
  assert.equal(result.usesGoogleFonts, true)
})

test('client build rejects server, scripts, ordinary app/store and Node runtime imports', async (t) => {
  for (const source of [
    '/server/private.ts',
    '/scripts/private.ts',
    '/src/store/store.ts',
    '/src/main.tsx',
    '/src/App.tsx',
    'node:fs',
    'fs',
  ]) {
    await t.test(source, async (t) => {
      const project = await fixture(t)
      if (source.startsWith('/')) await project.write(source.slice(1), 'export const value = 42')
      await project.write(
        'src/live/preview/main.ts',
        `import * as imported from ${JSON.stringify(source)}; document.body.textContent = String(imported)`
      )
      await assert.rejects(project.build(), /LIVE preview client cannot import this runtime module/)
    })
  }
})

test('type-only backend imports are erased before the client runtime boundary', async (t) => {
  const project = await fixture(t)
  await project.write(
    'server/types.ts',
    'export interface PublicView { title: string }; export const privateValue = "server-only-sentinel"'
  )
  await project.write(
    'src/live/preview/main.ts',
    'import type { PublicView } from "../../../server/types"; const view: PublicView = {title:"LIVE"}; document.body.textContent = view.title'
  )
  const result = await project.build()
  const content = (
    await Promise.all([...result.files.values()].map(([path]) => readFile(path, 'utf8')))
  ).join('\n')
  assert.doesNotMatch(content, /server-only-sentinel/)
  assert.equal(result.usesGoogleFonts, false)
})

test('public media manifest excludes scripts, metadata, hidden paths, unselected roots and symlinks', async (t) => {
  const project = await fixture(t)
  await project.write('public/assets/skins/Lia_avatar.webp', 'portrait')
  await project.write('public/assets/skins/.private.webp', 'hidden')
  await project.write('public/assets/skins/skins.json', '{"private":"metadata"}')
  await project.write('public/assets/clean_glassy_dock/fab_shell_clean.svg', '<svg/>')
  await project.write('public/assets/clean_glassy_dock/preview.html', 'private html')
  await project.write('public/assets/clean_glassy_dock/app.js', 'private script')
  await project.write('public/private/private.webp', 'unselected root')
  await project.write('outside/secret.webp', 'outside media')
  await symlink(
    join(project.root, 'outside'),
    join(project.root, 'public/assets/skins/linked'),
    'junction'
  )
  const files = await collectLivePreviewPublicMedia(project.root)
  assert.deepEqual([...files.keys()].sort(), [
    '/assets/clean_glassy_dock/fab_shell_clean.svg',
    '/assets/skins/Lia_avatar.webp',
  ])
  const bustingUrl = new URL(
    'http://127.0.0.1:8768/assets/clean_glassy_dock/fab_shell_clean.svg?v=precision-glass-8'
  )
  assert.ok(files.has(bustingUrl.pathname))
})

test('CSP permits game style attributes but limits scripts and API connections to the local origin', () => {
  const local = livePreviewHeaders('text/html')['Content-Security-Policy']
  assert.match(local, /script-src 'self';/)
  assert.match(local, /connect-src 'self';/)
  assert.match(local, /style-src-attr 'unsafe-inline';/)
  assert.doesNotMatch(local, /googleapis|gstatic|unsafe-eval/)
  const fonts = livePreviewHeaders('text/html', true)['Content-Security-Policy']
  assert.match(fonts, /style-src 'self' https:\/\/fonts\.googleapis\.com;/)
  assert.match(fonts, /font-src 'self' https:\/\/fonts\.gstatic\.com;/)
  assert.match(fonts, /connect-src 'self';/)
})
