import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { parseLiveSeasonOptions, isAllowedLiveSeasonRequest } from './run-live-mode-season.mjs'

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
