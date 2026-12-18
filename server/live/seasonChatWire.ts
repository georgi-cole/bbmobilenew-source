import { createHash } from 'node:crypto'

export async function boundedJson(source: Request | Response, maxBytes: number): Promise<unknown> {
  if (!source.body) throw new Error('Empty JSON')
  const reader = source.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let value = ''
  try {
    while (true) {
      const { done, value: chunk } = await reader.read()
      if (done) break
      bytes += chunk.byteLength
      if (bytes > maxBytes) {
        await reader.cancel()
        throw new Error('JSON size limit')
      }
      value += decoder.decode(chunk, { stream: true })
    }
    return JSON.parse(value + decoder.decode()) as unknown
  } finally {
    reader.releaseLock()
  }
}

export function fingerprint(input: unknown): string {
  const stable = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(stable)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, item]) => [key, stable(item)])
          )
        : value
  return createHash('sha256')
    .update(JSON.stringify(stable(input)))
    .digest('hex')
}
