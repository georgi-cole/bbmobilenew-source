import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { parseLiveSeasonOptions, isAllowedLiveSeasonRequest } from './run-live-mode-season.mjs'

const execFileAsync = promisify(execFile)

// Exercise the real build -> server sequence in a fresh process. Evaluate the
// actual served component and refresh runtime as ESM, without a browser global
// shim for $RefreshSig$. Other imports are inert because this checks module boot,
// before any component render or saved-season hydration takes place.
const startupProbe = String.raw`
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm'

const { runLiveSeason } = await import(process.argv[1])
const inheritedNodeEnv = process.env.NODE_ENV
const directory = await mkdtemp(join(tmpdir(), 'live-startup-test-'))
const reservation = createServer()
await new Promise((resolve, reject) => {
  reservation.once('error', reject)
  reservation.listen(0, '127.0.0.1', resolve)
})
const port = reservation.address().port
await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()))
let runner
try {
  runner = await runLiveSeason({ port, dataDirectory: directory, open: false })
  const read = async path => {
    const response = await fetch(runner.origin + path, { signal: AbortSignal.timeout(20000) })
    assert.equal(response.status, 200, path)
    return response.text()
  }
  const html = await read('/')
  assert.match(html, /\/\@react-refresh/, 'HTML must install the React refresh preamble')
  const code = await read('/src/i18n/I18nProvider.tsx')
  const runtimeCode = await read('/@react-refresh')
  const context = createContext({ console, setTimeout, clearTimeout, window: {} })
  const runtime = new SourceTextModule(runtimeCode, { context })
  const noop = () => undefined
  const bindings = {
    createHotContext: noop,
    injectQuery: noop,
    default: { useCallback: noop, useEffect: noop, useMemo: noop, useState: noop, jsx: noop, jsxDEV: noop },
    jsx: noop, jsxDEV: noop,
    FEATURE_LOCALIZATION_SETTINGS: true,
    useAppSelector: noop,
    selectLanguagePreference: noop,
    I18nContext: {},
    getSystemLanguageTags: noop,
    resolveLanguagePreference: noop,
    resolveSystemLanguage: noop,
    translate: noop,
  }
  const dependencies = new Map()
  const link = specifier => {
    if (specifier.includes('/@react-refresh')) return runtime
    if (!dependencies.has(specifier)) {
      dependencies.set(specifier, new SyntheticModule(Object.keys(bindings), function () {
        for (const [name, value] of Object.entries(bindings)) this.setExport(name, value)
      }, { context }))
    }
    return dependencies.get(specifier)
  }
  await runtime.link(link)
  const module = new SourceTextModule(code, { context })
  await module.link(link)
  await module.evaluate()
  assert.equal(typeof module.namespace.I18nProvider, 'function')
  assert.equal(process.env.NODE_ENV, 'development')
} finally {
  await runner?.shutdown()
  await rm(directory, { recursive: true, force: true })
}
assert.equal(process.env.NODE_ENV, inheritedNodeEnv, 'shutdown restores the caller environment')
`

for (const inheritedMode of [undefined, 'production']) {
  test(
    `real LIVE startup evaluates hook modules with NODE_ENV=${inheritedMode ?? 'unset'}`,
    { timeout: 60000 },
    async () => {
      const env = { ...process.env }
      if (inheritedMode === undefined) delete env.NODE_ENV
      else env.NODE_ENV = inheritedMode
      try {
        await execFileAsync(
          process.execPath,
          [
            '--experimental-vm-modules',
            '--input-type=module',
            '--eval',
            startupProbe,
            new URL('./run-live-mode-season.mjs', import.meta.url).href,
          ],
          { env, timeout: 55000, maxBuffer: 1024 * 1024 }
        )
      } catch (error) {
        throw new Error(error.stderr?.trim() || error.message)
      }
    }
  )
}

test('full season launcher validates ports and keeps durable chat outside served sources', () => {
  assert.equal(parseLiveSeasonOptions([]).port, 8768)
  assert.equal(parseLiveSeasonOptions(['--port', '8769']).port, 8769)
  assert.equal(parseLiveSeasonOptions(['--open', '--port', '8769']).open, true)
  assert.equal(parseLiveSeasonOptions(['--port', '8769', '--open']).port, 8769)
  assert.throws(() => parseLiveSeasonOptions(['--port', '65536']))
  assert.throws(() => parseLiveSeasonOptions(['--port', '8768;whoami']))
  assert.throws(() => parseLiveSeasonOptions(['--data-dir', resolve('public')]))
  assert.throws(() => parseLiveSeasonOptions(['--data-dir', resolve('.')]))
  assert.throws(() => parseLiveSeasonOptions(['--unknown', 'value']))
})

test('local gateway refuses rebinding and cross-origin mutations but permits user navigation', () => {
  const request = {
    method: 'POST',
    url: '/live-season/chat',
    headers: {
      host: '127.0.0.1:8768',
      origin: 'http://127.0.0.1:8768',
      'sec-fetch-site': 'same-origin',
    },
  }
  assert.equal(isAllowedLiveSeasonRequest(request, 8768), true)
  assert.equal(
    isAllowedLiveSeasonRequest(
      { ...request, headers: { ...request.headers, host: 'evil.example:8768' } },
      8768
    ),
    false
  )
  assert.equal(
    isAllowedLiveSeasonRequest(
      { ...request, headers: { ...request.headers, origin: 'https://evil.example' } },
      8768
    ),
    false
  )
  assert.equal(
    isAllowedLiveSeasonRequest({ ...request, headers: { host: '127.0.0.1:8768' } }, 8768),
    false
  )
  assert.equal(
    isAllowedLiveSeasonRequest(
      {
        method: 'GET',
        url: '/',
        headers: {
          host: '127.0.0.1:8768',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
        },
      },
      8768
    ),
    true
  )
  assert.equal(
    isAllowedLiveSeasonRequest(
      {
        method: 'GET',
        url: '/live-season/session',
        headers: {
          host: '127.0.0.1:8768',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
        },
      },
      8768
    ),
    false
  )
})
