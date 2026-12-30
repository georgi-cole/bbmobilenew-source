import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ONLINE_MINIGAME_ID,
  ONLINE_MINIGAME_MAX_BYTES,
  parseOnlineMinigameCatalog,
} from '../src/content/onlineMinigameCatalog.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const catalog = JSON.parse(
  await readFile(path.join(root, 'src/content/contentCatalog.json'), 'utf8')
)
const legacyFiles = [
  'live-config.json',
  'weather-config.json',
  'weather-bank.json',
  'credits.json',
  'afterTheEyeOutcomes.json',
]

const outputs = new Map()
const entries = {}

async function prepareOnlineMinigames(data) {
  const definition = JSON.parse(data.toString('utf8'))
  if (!Array.isArray(definition?.games) || definition.games.length > 100) {
    throw new Error('The online minigame catalog must contain an array of up to 100 games.')
  }
  const games = []
  for (const game of definition.games) {
    if (typeof game?.id !== 'string' || game.id.length > 64 || !ONLINE_MINIGAME_ID.test(game.id)) {
      throw new Error('Each online minigame must have a valid ID.')
    }
    const source = `content/online-minigames/${game.id}/index.html`
    const html = await readFile(path.join(root, source))
    if (html.length > ONLINE_MINIGAME_MAX_BYTES) {
      throw new Error(`${source} exceeds ${ONLINE_MINIGAME_MAX_BYTES} bytes.`)
    }
    if (!/^<!doctype html>/i.test(html.toString('utf8'))) {
      throw new Error(`${source} must be a self-contained HTML document.`)
    }
    const revision = createHash('sha256').update(html).digest('hex')
    games.push({ ...game, revision, bytes: html.length })
    outputs.set(`content/online-minigames/games/${revision}.txt`, html)
  }
  const prepared = parseOnlineMinigameCatalog({ ...definition, games })
  if (!prepared) throw new Error('Invalid online minigame catalog or game metadata.')
  return Buffer.from(`${JSON.stringify(prepared)}\n`)
}

for (const [id, { source, extension, maxBytes }] of Object.entries(catalog)) {
  const sourceData = await readFile(path.join(root, source))
  const data = id === 'online-minigames' ? await prepareOnlineMinigames(sourceData) : sourceData
  if (data.length === 0 || data.length > maxBytes) {
    throw new Error(`${source} has ${data.length} bytes. The limit is ${maxBytes}.`)
  }
  if (extension === 'json') JSON.parse(data.toString('utf8'))
  if (extension === 'mp4' && data.toString('ascii', 4, 8) !== 'ftyp') {
    throw new Error(`${source} must contain MP4 video.`)
  }
  const revision = createHash('sha256').update(data).digest('hex')
  entries[id] = { revision, bytes: data.length }
  outputs.set(`content/${id}/${revision}.${extension}`, data)
}
for (const name of legacyFiles) {
  const data = await readFile(path.join(root, 'public/config', name))
  JSON.parse(data.toString('utf8'))
  outputs.set(`config/${name}`, data)
}
outputs.set('content/manifest.json', `${JSON.stringify({ schemaVersion: 1, entries }, null, 2)}\n`)

const target = process.argv[2]
if (target && target !== '--check') {
  const directory = path.resolve(target)
  for (const [relative, data] of outputs) {
    const destination = path.join(directory, relative)
    await mkdir(path.dirname(destination), { recursive: true })
    await writeFile(destination, data)
  }
}
console.log(
  `Prepared ${Object.keys(entries).length} content revisions and ${legacyFiles.length} stable URLs.`
)
