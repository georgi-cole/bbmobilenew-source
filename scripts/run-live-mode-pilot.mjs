import { createServer } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import { buildLiveSeasonChat } from './build-live-season-chat.mjs'

const appOrigin = 'capacitor://localhost'
const publicUrl = new URL(process.env.BIG_EYE_LIVE_PUBLIC_ORIGIN ?? '')
const dataDirectory = process.env.BIG_EYE_LIVE_DATA_DIR ?? ''
const port = Number(process.env.PORT ?? 8769)
if (
  publicUrl.protocol !== 'https:' ||
  publicUrl.href !== publicUrl.origin + '/' ||
  !isAbsolute(dataDirectory) ||
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535
)
  throw new Error('LIVE requires an HTTPS public origin, a persistent data directory and a port')

const { createLiveSeasonChat, createLiveTesterAuth } = await buildLiveSeasonChat()
const chat = createLiveSeasonChat({
  databasePath: join(dataDirectory, 'pilot-chat.sqlite'),
  managedGeminiKey: process.env.BIG_EYE_LIVE_GEMINI_KEY,
  authenticateTester: createLiveTesterAuth({
    supabaseUrl: process.env.BIG_EYE_LIVE_SUPABASE_URL ?? '',
    publishableKey: process.env.BIG_EYE_LIVE_SUPABASE_PUBLISHABLE_KEY ?? '',
    accountIds: (process.env.BIG_EYE_LIVE_TESTER_IDS ?? '').split(',').map((id) => id.trim()),
  }),
})

const server = createServer({ requestTimeout: 45_000 }, async (incoming, outgoing) => {
  const { method, headers } = incoming
  outgoing.setHeader('Cache-Control', 'no-store')
  outgoing.setHeader('Vary', 'Origin')
  if (headers.origin && headers.origin !== appOrigin) {
    outgoing.writeHead(403).end()
    return
  }
  if (headers.origin) {
    outgoing.setHeader('Access-Control-Allow-Origin', appOrigin)
    outgoing.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    outgoing.setHeader('Access-Control-Allow-Headers', 'authorization, content-type')
  }
  try {
    const url = new URL(incoming.url ?? '/', publicUrl)
    if (url.origin !== publicUrl.origin || !url.pathname.startsWith('/live-season/')) {
      outgoing.writeHead(404).end()
      return
    }
    if (method === 'OPTIONS') {
      outgoing.writeHead(204).end()
      return
    }
    const request = new Request(url, {
      method,
      headers,
      ...(method === 'POST' ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}),
    })
    const response = await chat.handle(request)
    response.headers.forEach((value, name) => outgoing.setHeader(name, value))
    outgoing.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()))
  } catch {
    outgoing.writeHead(503, { 'Content-Type': 'application/json' })
    outgoing.end(JSON.stringify({ status: 'rejected', reason: 'service_unavailable' }))
  }
})

server.listen(port, process.env.BIG_EYE_LIVE_BIND ?? '127.0.0.1', () =>
  console.log(`LIVE tester service listening on port ${port}`)
)
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => chat.close()))
}
