import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--port')) {
  throw new Error('Usage: node scripts/run-live-mode-preview.mjs [--port 8768]')
}
const port = args.length ? Number(args[1]) : 8768
if (!Number.isSafeInteger(port) || port < 1024 || port > 65535)
  throw new Error('Invalid local preview port')
const origin = `http://127.0.0.1:${port}`
const temporaryDirectory = await mkdtemp(join(tmpdir(), 'big-eye-live-preview-'))
let store
let server
let stopping = false

const files = new Map([
  ['/', ['dev/live-preview/index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['dev/live-preview/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['dev/live-preview/app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['dev/live-preview/style.css', 'text/css; charset=utf-8']],
])
for (const name of ['Lia', 'Rae', 'Finn', 'mimi', 'Aria', 'Ali', 'Nova']) {
  const path = `/assets/skins/${name}_avatar.webp`
  files.set(path, [`public${path}`, 'image/webp'])
}
for (const id of ['lia', 'rae', 'finn', 'mimi', 'aria', 'ali', 'nova']) {
  const path = `/assets/ceremonies/characters/${id}/ceremony-front.webp`
  files.set(path, [`public${path}`, 'image/webp'])
}
for (const kind of ['chamber', 'city']) {
  const path = `/assets/ceremonies/shared/hub-${kind}.webp`
  files.set(path, [`public${path}`, 'image/webp'])
}

function headers(type = 'application/json; charset=utf-8') {
  return {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  }
}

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
  const bundleDirectory = join(temporaryDirectory, 'bundle')
  await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    ssr: { noExternal: true },
    build: {
      ssr: resolve(root, 'server/live/previewSession.ts'),
      outDir: bundleDirectory,
      emptyOutDir: true,
      target: 'es2022',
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
        response.writeHead(result.status, { ...headers(), ...Object.fromEntries(result.headers) })
        response.end(Buffer.from(await result.arrayBuffer()))
        return
      }
      if (!['GET', 'HEAD'].includes(request.method)) {
        fail(response, 405, 'method_not_allowed')
        return
      }
      const file = !url.search ? files.get(url.pathname) : undefined
      if (!file) {
        fail(response, 404, 'not_found')
        return
      }
      const content = await readFile(resolve(root, file[0]))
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
    'Synthetic local seasons. Real chat requires an API key and a sent message; no automatic provider calls.'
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
