import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isStrictMode,
  resolveProviders,
  resolvePlaud,
  resolveSangoma,
  activeAdapters,
  PROVIDER_MODES,
} from '../lib/recordings/providerMode.js'

function env(extra = {}) { return { NODE_ENV: 'test', ...extra } }

test('non-strict: both providers run in mock mode', () => {
  const providers = resolveProviders(env())
  const plaud = providers.find((p) => p.provider === 'plaud')
  const sangoma = providers.find((p) => p.provider === 'sangoma')
  assert.equal(plaud.mode, PROVIDER_MODES.MOCK)
  assert.equal(sangoma.mode, PROVIDER_MODES.MOCK)
  assert.equal(activeAdapters(providers).length, 2)
})

test('strict mode (production) disables providers with no real transport — no mock fallback', () => {
  const providers = resolveProviders(env({ NODE_ENV: 'production' }))
  for (const p of providers) assert.equal(p.mode, PROVIDER_MODES.DISABLED, p.provider)
  assert.equal(activeAdapters(providers).length, 0)
})

test('RECORDINGS_STRICT=1 forces strict mode regardless of NODE_ENV', () => {
  assert.equal(isStrictMode(env({ NODE_ENV: 'development', RECORDINGS_STRICT: '1' })), true)
  assert.equal(isStrictMode(env({ NODE_ENV: 'test' })), false)
})

test('worker URL + secret resolves PLAUD to a REAL adapter', () => {
  const p = resolvePlaud(env({ PLAUD_WORKER_URL: 'https://worker.example', PLAUD_WORKER_SECRET: 's3cret' }))
  assert.equal(p.mode, PROVIDER_MODES.REAL)
  assert.ok(p.adapter)
})

test('CLI transport resolves PLAUD to a REAL adapter', () => {
  const p = resolvePlaud(env({ PLAUD_ENABLED: '1', PLAUD_CLI_PATH: 'plaud' }))
  assert.equal(p.mode, PROVIDER_MODES.REAL)
  assert.ok(p.adapter)
})

test('worker URL without secret is not treated as real', () => {
  const p = resolvePlaud(env({ PLAUD_WORKER_URL: 'https://worker.example' }))
  assert.notEqual(p.mode, PROVIDER_MODES.REAL)
})
