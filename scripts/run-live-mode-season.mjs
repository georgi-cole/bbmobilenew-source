import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { buildLiveSeasonChat } from './build-live-season-chat.mjs'
import { createWindowsLiveCredentialProtection } from './live-season-windows-key.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REQUEST_LIMIT = 64_000

export function parseLiveSeasonOptions(args) {
  const options = {
    port: 8768,
    dataDirectory: join(homedir(), '.big-eye', 'live-season'),
    open: false,
  }
  for (let index = 0; index < args.length; index += 2) {
    const [option, value] = args.slice(index, index + 2)
    if (option === '--open') {
      options.open = true
      index -= 1
    } else if (option === '--recover') {
      options.recover = true
      index -= 1
    } else if (option === '--local-ai') {
      options.localAI = true
      index -= 1
    } else if (option === '--consent-preview') {
      options.consentPreview = true
      index -= 1
    } else if (option === '--port' && /^\d+$/.test(value ?? '')) options.port = Number(value)
    else if (option === '--data-dir' && value) options.dataDirectory = resolve(value)
    else
      throw new Error(
        'Usage: node scripts/run-live-mode-season.mjs [--port 8768] [--data-dir PATH] [--open] [--recover] [--local-ai] [--consent-preview]'
      )
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535)
    throw new Error('Port must be between 1024 and 65535.')
  const inside = relative(root, options.dataDirectory)
  if (inside === '' || (!isAbsolute(inside) && inside !== '..' && !inside.startsWith(`..${sep}`))) {
    throw new Error('Keep --data-dir outside the project so Vite cannot serve private chat data.')
  }
  return options
}

/** No remote Origin or rebinding Host may reach the local key/chat endpoints. */
export function isAllowedLiveSeasonRequest(request, port) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
  if (!hosts.has(request.headers.host ?? '')) return false
  const origin = request.headers.origin
  if (origin && ![...hosts].some((host) => origin === `http://${host}`)) return false
  if (!['GET', 'HEAD'].includes(request.method ?? '') && !origin) return false
  const site = request.headers['sec-fetch-site']
  return (
    site !== 'cross-site' ||
    (request.method === 'GET' &&
      request.headers['sec-fetch-mode'] === 'navigate' &&
      !request.url?.startsWith('/live-season/'))
  )
}

async function toWebRequest(request, origin) {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > REQUEST_LIMIT) throw new Error('request_too_large')
    chunks.push(chunk)
  }
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
  }
  const body = chunks.length ? Buffer.concat(chunks) : undefined
  const requestOrigin = request.headers.host ? `http://${request.headers.host}` : origin
  return new Request(new URL(request.url, requestOrigin), {
    method: request.method,
    headers,
    ...(!['GET', 'HEAD'].includes(request.method ?? '') && body ? { body } : {}),
  })
}

export async function runLiveSeason(options) {
  const inheritedNodeEnv = process.env.NODE_ENV
  const origin = `http://127.0.0.1:${options.port}`
  const base = options.consentPreview ? '/bbmobilenew/' : '/'
  await mkdir(options.dataDirectory, { recursive: true })
  let vite
  let chat
  let stopping = false
  const shutdown = async () => {
    if (stopping) return
    stopping = true
    try {
      if (vite) await vite.close()
      if (chat) await chat.close()
    } finally {
      if (inheritedNodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = inheritedNodeEnv
    }
  }
  try {
    for (const script of [
      'sync-marketplace-catalog.mjs',
      'generate-audio-manifest.mjs',
      'generate-after-the-eye-config.mjs',
    ]) {
      execFileSync(process.execPath, [join(root, 'scripts', script)], {
        cwd: root,
        stdio: 'pipe',
        windowsHide: true,
      })
    }
    const { createLiveSeasonChat } = await buildLiveSeasonChat()
    const credentialProtection = createWindowsLiveCredentialProtection()
    if (options.recover && !credentialProtection)
      throw new Error('Local season recovery requires Windows key protection')
    const localRecovery = options.recover
      ? { code: randomBytes(16).toString('hex'), expiresAt: Date.now() + 30 * 60_000 }
      : undefined
    chat = createLiveSeasonChat({
      databasePath: join(options.dataDirectory, 'chat.sqlite'),
      credentialProtection,
      localRecovery,
      managedGeminiKey:
        options.localAI || options.consentPreview ? undefined : process.env.BIG_EYE_LIVE_GEMINI_KEY,
      ...(options.consentPreview && {
        fetchImpl: async () =>
          Response.json({
            choices: [{ message: { content: 'I got your message. This is a local test reply.' } }],
          }),
      }),
      localModel: options.consentPreview
        ? { name: 'Local test replies', port: 18182 }
        : options.localAI
          ? {
              name: process.env.BIG_EYE_LOCAL_MODEL ?? 'Qwen3-4B-Instruct-2507',
              port: Number(process.env.BIG_EYE_LOCAL_MODEL_PORT ?? 18182),
            }
          : undefined,
    })
    // build() leaves NODE_ENV=production in this shared process. The browser
    // server needs development for both React's transform and refresh runtime;
    // keep it set until shutdown, including request-time dependency transforms.
    process.env.NODE_ENV = 'development'
    vite = await createServer({
      root,
      configFile: resolve(root, 'vite.config.ts'),
      envFile: false,
      envPrefix: [],
      mode: 'live-season',
      base,
      define: {
        'import.meta.env.VITE_LIVE_SEASON_LOCAL': JSON.stringify('true'),
        'import.meta.env.VITE_LIVE_CONSENT_PREVIEW': JSON.stringify(
          Boolean(options.consentPreview)
        ),
        'import.meta.env.VITE_VIP_DEV_ENTITLEMENT': JSON.stringify('true'),
        'import.meta.env.VITE_BUILD_TARGET': JSON.stringify('release'),
      },
      server: {
        host: '127.0.0.1',
        port: options.port,
        strictPort: true,
        open: options.open ? '/#/?menu=play' : false,
      },
      plugins: [
        {
          name: 'local-full-season-ai',
          configureServer(server) {
            server.middlewares.use(async (request, response, next) => {
              if (!isAllowedLiveSeasonRequest(request, options.port)) {
                response.writeHead(403, {
                  'Content-Type': 'text/plain',
                  'Cache-Control': 'no-store',
                })
                response.end('Local access only.')
                return
              }
              if (!request.url?.startsWith('/live-season/')) return next()
              try {
                const result = await chat.handle(await toWebRequest(request, origin))
                response.statusCode = result.status
                result.headers.forEach((value, name) => response.setHeader(name, value))
                response.setHeader('Cache-Control', 'no-store')
                response.setHeader('X-Content-Type-Options', 'nosniff')
                response.end(Buffer.from(await result.arrayBuffer()))
              } catch (error) {
                response.writeHead(error.message === 'request_too_large' ? 413 : 500, {
                  'Content-Type': 'application/json',
                  'Cache-Control': 'no-store',
                })
                response.end(
                  JSON.stringify({
                    status: 'rejected',
                    reason:
                      error.message === 'request_too_large'
                        ? 'request_too_large'
                        : 'local_service_unavailable',
                  })
                )
              }
            })
          },
        },
      ],
    })
    await vite.listen()
    if (localRecovery)
      console.log(`One-time LIVE recovery code (30 minutes): ${localRecovery.code}`)
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
    console.log(
      `\nTHE BIG EYE · Local LIVE season\nOpen ${origin}${base}#/?menu=play\nChoose LIVE to play the autonomous Hub stories. Story scenes work without an AI connection.\nOptional free-text chat history and estimated budget: ${options.dataDirectory}\nPress Ctrl+C to stop.\n`
    )
    return { shutdown, origin }
  } catch (error) {
    await shutdown()
    throw error
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runLiveSeason(parseLiveSeasonOptions(process.argv.slice(2))).catch((error) => {
    console.error(
      error.code === 'EADDRINUSE' || /already in use/.test(error.message)
        ? 'Port is already in use. Stop the old preview with Ctrl+C, then run this command again.'
        : `Unable to start LIVE: ${error.message}`
    )
    process.exitCode = 1
  })
}
