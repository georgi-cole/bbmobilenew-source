import { createServer } from 'node:http'
import { builtinModules } from 'node:module'
import { lstat, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import react from '@vitejs/plugin-react'
import { build } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const clientHtml = 'dev/live-preview/index.html'
const mediaTypes = new Map([
  ['.avif', 'image/avif'],
  ['.gif', 'image/gif'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.wp2', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
])
const clientTypes = new Map([
  ...mediaTypes,
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
])
const publicMediaDirectories = [
  'assets/skins',
  'assets/avatar_badges',
  'assets/clean_glassy_dock',
  'assets/updated_nav_fab_bar',
  'assets/control_dock',
  'assets/icons',
  'assets/side_utilities_button',
  'assets/formal_attires',
  'assets/Informal_attires',
  'assets/ceremonies/shared',
  ...['lia', 'rae', 'finn', 'mimi', 'aria', 'ali', 'nova'].map(
    (id) => `assets/ceremonies/characters/${id}`
  ),
]
const publicMediaFiles = [
  'favicon.svg',
  'evictionmark/evictionmark.png',
  'avatars/placeholder.png',
  'assets/bb-gameplay-bg.svg',
  'assets/bed_avatar_glass_v2.svg',
  'assets/eliminated_stamp.png',
  'assets/full_body_fallback_female.png',
  'assets/full_body_fallback_male.png',
  'assets/full_body_fallback_neutral.png',
  'assets/silhouette_female - Copy.webp',
  'assets/silhouette_male - Copy.webp',
]

function normalizedPath(value) {
  const normalized = value.replaceAll('\\', '/')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function isWithin(directory, path) {
  const difference = relative(directory, path)
  return (
    difference === '' ||
    (!isAbsolute(difference) && difference !== '..' && !difference.startsWith(`..${sep}`))
  )
}

function routeFor(path) {
  return `/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** Fail the dedicated client build before server code or the ordinary game store can enter it. */
export function livePreviewClientBoundary(projectRoot) {
  const base = normalizedPath(resolve(projectRoot))
  const forbiddenDirectories = [`${base}/server/`, `${base}/scripts/`]
  const forbiddenFiles = new Set(
    [`${base}/src/store/store.ts`, `${base}/src/main.tsx`, `${base}/src/App.tsx`].map(
      normalizedPath
    )
  )
  const builtins = new Set(builtinModules.map((name) => name.replace(/^node:/, '')))
  function assertAllowed(id, context) {
    const clean = normalizedPath(id.split('?')[0])
    if (
      id.startsWith('node:') ||
      builtins.has(id) ||
      forbiddenDirectories.some((directory) => clean.startsWith(directory)) ||
      forbiddenFiles.has(clean) ||
      /(?:^|\/)\.env(?:\.|$)/.test(clean) ||
      /\.(?:sqlite|sqlite3|db)(?:-|$)/.test(clean)
    ) {
      context.error(`LIVE preview client cannot import this runtime module: ${id}`)
    }
  }
  return {
    name: 'live-preview-client-boundary',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      assertAllowed(source, this)
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
      if (resolved) assertAllowed(resolved.id, this)
      return resolved
    },
    load(id) {
      assertAllowed(id, this)
      return null
    },
    generateBundle() {
      for (const id of this.getModuleIds()) assertAllowed(id, this)
    },
  }
}

/** Only this build's output is published; its source root and backend bundle are never served. */
export async function buildLivePreviewClient(projectRoot, outDir) {
  const result = await build({
    root: projectRoot,
    configFile: false,
    envFile: false,
    envPrefix: [],
    mode: 'live-preview',
    base: '/',
    publicDir: false,
    logLevel: 'error',
    assetsInclude: ['**/*.wp2'],
    plugins: [livePreviewClientBoundary(projectRoot), react()],
    define: {
      'import.meta.env.VITE_APP_VERSION': JSON.stringify('local-live-preview'),
      'import.meta.env.VITE_BUILD_TARGET': JSON.stringify('release'),
    },
    build: {
      outDir,
      emptyOutDir: true,
      target: 'es2022',
      assetsDir: 'preview-static',
      sourcemap: false,
      rollupOptions: { input: resolve(projectRoot, clientHtml) },
    },
  })
  const files = new Map()
  let usesGoogleFonts = false
  for (const output of Array.isArray(result) ? result : [result]) {
    for (const item of output.output) {
      const name = item.fileName
      const path = resolve(outDir, name)
      if (!isWithin(resolve(outDir), path) || name.includes('\\')) {
        throw new Error('Invalid LIVE preview client output path')
      }
      if (name === clientHtml) {
        const html = [path, 'text/html; charset=utf-8']
        files.set('/', html)
        files.set('/index.html', html)
        continue
      }
      const type = clientTypes.get(extname(name))
      if (!name.startsWith('preview-static/') || !type) {
        throw new Error(`Unexpected LIVE preview client output: ${name}`)
      }
      files.set(routeFor(name), [path, type])
      if (extname(name) === '.css') {
        usesGoogleFonts ||= /https:\/\/fonts\.googleapis\.com\//.test(await readFile(path, 'utf8'))
      }
    }
  }
  if (!files.has('/')) throw new Error('LIVE preview client did not emit its HTML entry')
  return { files, usesGoogleFonts }
}

/** Snapshot a bounded set of public media names; HTML, scripts, metadata and symlinks are excluded. */
export async function collectLivePreviewPublicMedia(projectRoot) {
  const publicRoot = resolve(projectRoot, 'public')
  const canonicalRoot = await realpath(publicRoot)
  const files = new Map()
  let visited = 0
  async function visit(name, depth) {
    if (depth > 4 || ++visited > 4096)
      throw new Error('LIVE preview media manifest exceeds its limit')
    const path = resolve(publicRoot, name)
    if (!isWithin(publicRoot, path)) throw new Error('Invalid LIVE preview media path')
    let stat
    try {
      stat = await lstat(path)
    } catch (error) {
      if (error.code === 'ENOENT') return
      throw error
    }
    if (stat.isSymbolicLink()) return
    const canonicalPath = await realpath(path)
    if (!isWithin(canonicalRoot, canonicalPath)) return
    if (stat.isDirectory()) {
      for (const entry of await readdir(path, { withFileTypes: true })) {
        if (!entry.name.startsWith('.') && !entry.isSymbolicLink()) {
          await visit(`${name}/${entry.name}`, depth + 1)
        }
      }
      return
    }
    const type = mediaTypes.get(extname(name).toLowerCase())
    if (stat.isFile() && type) files.set(routeFor(name), [canonicalPath, type])
  }
  for (const name of [...publicMediaDirectories, ...publicMediaFiles]) await visit(name, 0)
  return files
}

export function livePreviewHeaders(
  type = 'application/json; charset=utf-8',
  usesGoogleFonts = false
) {
  const fontStyles = usesGoogleFonts ? ' https://fonts.googleapis.com' : ''
  const fontFiles = usesGoogleFonts ? ' https://fonts.gstatic.com' : ''
  return {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self'${fontStyles}; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'${fontFiles}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  }
}

async function runPreview(port) {
  const origin = `http://127.0.0.1:${port}`
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'big-eye-live-preview-'))
  let store
  let server
  let stopping = false
  let usesGoogleFonts = false
  const headers = (type) => livePreviewHeaders(type, usesGoogleFonts)
  function fail(response, status, reason) {
    response.writeHead(status, headers())
    response.end(JSON.stringify({ status: 'rejected', reason }))
  }
  async function shutdown() {
    if (stopping) return
    stopping = true
    if (server) await new Promise((done) => server.close(done))
    store?.close()
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
  try {
    const client = await buildLivePreviewClient(root, join(temporaryDirectory, 'client'))
    usesGoogleFonts = client.usesGoogleFonts
    const files = new Map([...client.files, ...(await collectLivePreviewPublicMedia(root))])
    const bundleDirectory = join(temporaryDirectory, 'backend')
    await build({
      root,
      configFile: false,
      envFile: false,
      envPrefix: [],
      publicDir: false,
      logLevel: 'error',
      ssr: { noExternal: true },
      build: {
        ssr: resolve(root, 'server/live/previewSession.ts'),
        outDir: bundleDirectory,
        emptyOutDir: true,
        target: 'es2022',
        sourcemap: false,
        rollupOptions: { output: { entryFileNames: 'preview.mjs' } },
      },
    })
    const api = await import(pathToFileURL(join(bundleDirectory, 'preview.mjs')).href)
    store = new api.SqliteLiveStore(join(temporaryDirectory, 'seasons.sqlite'))
    const chat = api.createLivePreviewChat({ apiKey: process.env.OPENAI_API_KEY })
    const handle = api.createLivePreviewSession({ store, origin, chat })
    server = createServer(async (request, response) => {
      try {
        const host = request.headers.host
        if (
          ![`127.0.0.1:${port}`, `localhost:${port}`].includes(host) ||
          typeof request.url !== 'string' ||
          !request.url.startsWith('/') ||
          request.url.startsWith('//')
        ) {
          fail(response, 403, 'invalid_origin')
          return
        }
        const url = new URL(request.url, `http://${host}`)
        if (url.pathname.startsWith('/preview/')) {
          const chunks = []
          let bytes = 0
          for await (const chunk of request) {
            bytes += chunk.length
            if (bytes > 16_384) {
              fail(response, 413, 'body_too_large')
              return
            }
            chunks.push(chunk)
          }
          const body = Buffer.concat(chunks)
          const webRequest = new Request(url, {
            method: request.method,
            headers: request.headers,
            ...(body.length && !['GET', 'HEAD'].includes(request.method) ? { body } : {}),
          })
          const result = await handle(webRequest)
          const responseHeaders = new Headers(headers())
          for (const [name, value] of result.headers) responseHeaders.set(name, value)
          response.writeHead(result.status, Object.fromEntries(responseHeaders))
          response.end(Buffer.from(await result.arrayBuffer()))
          return
        }
        if (!['GET', 'HEAD'].includes(request.method)) {
          fail(response, 405, 'method_not_allowed')
          return
        }
        // Cache-busting queries are used by the real game artwork. Only the exact
        // prebuilt pathname selects a file; no request value becomes a disk path.
        const file = files.get(url.pathname)
        if (!file) {
          fail(response, 404, 'not_found')
          return
        }
        const content = await readFile(file[0])
        response.writeHead(200, { ...headers(file[1]), 'Content-Length': content.length })
        response.end(request.method === 'HEAD' ? undefined : content)
      } catch {
        if (!response.headersSent) fail(response, 503, 'preview_unavailable')
        else response.end()
      }
    })
    server.requestTimeout = 10_000
    server.headersTimeout = 10_000
    server.keepAliveTimeout = 5_000
    await new Promise((listening, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', listening)
    })
    console.log(`LIVE Day 1 local playtest: ${origin}/`)
    console.log(
      'Real game presentation. AI chat requires an API key and a sent message; no automatic provider calls.'
    )
    console.log('Stopping this process removes its temporary preview database.')
    for (const signal of ['SIGINT', 'SIGTERM'])
      process.once(signal, () => {
        void shutdown()
      })
  } catch (error) {
    await shutdown()
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 2 || args[0] !== '--port')) {
    throw new Error('Usage: node scripts/run-live-mode-preview.mjs [--port 8768]')
  }
  const port = args.length ? Number(args[1]) : 8768
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535)
    throw new Error('Invalid local preview port')
  await runPreview(port)
}
