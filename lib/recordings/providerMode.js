// Provider resolution + strict-mode policy.
//
// The single place that decides whether a recordings provider runs REAL, MOCK,
// or DISABLED. In strict mode (production, or RECORDINGS_STRICT=1) a provider is
// NEVER allowed to fall back to synthetic/mock fixtures: it is either wired to a
// real transport or it is DISABLED. This guarantees that a failed real connection
// can never silently produce synthetic recordings in production.

import { createPlaudAdapter } from './plaudAdapter.js'
import { createPlaudWorkerClient } from './plaudWorker.js'
import { createPlaudCli } from './plaudCli.js'
import { createSangomaAdapter } from './sangomaAdapter.js'
import { RECORDING_SOURCES } from './providers.js'

export const PROVIDER_MODES = Object.freeze({ REAL: 'real', MOCK: 'mock', DISABLED: 'disabled' })

export function isStrictMode(env = process.env) {
  if (String(env.NODE_ENV || '').toLowerCase() === 'production') return true
  if (String(env.RECORDINGS_STRICT || '').trim() === '1') return true
  return false
}

// Build the PLAUD transport. Priority: remote worker (cloud) > local CLI.
export function resolvePlaudTransport(env = process.env) {
  const workerUrl = String(env.PLAUD_WORKER_URL || '').trim()
  const workerSecret = String(env.PLAUD_WORKER_SECRET || '').trim()
  if (workerUrl && workerSecret) return createPlaudWorkerClient({ baseUrl: workerUrl, secret: workerSecret })
  const cliPath = String(env.PLAUD_CLI_PATH || '').trim()
  if (String(env.PLAUD_ENABLED || '').trim() === '1' || cliPath) return createPlaudCli({ bin: cliPath || 'plaud' })
  return null
}

export function resolvePlaud(env = process.env) {
  const transport = resolvePlaudTransport(env)
  if (transport) return { provider: RECORDING_SOURCES.PLAUD, adapter: createPlaudAdapter({ cli: transport }), mode: PROVIDER_MODES.REAL }
  if (isStrictMode(env)) return { provider: RECORDING_SOURCES.PLAUD, adapter: null, mode: PROVIDER_MODES.DISABLED }
  return { provider: RECORDING_SOURCES.PLAUD, adapter: createPlaudAdapter(), mode: PROVIDER_MODES.MOCK }
}

export function resolveSangoma(env = process.env) {
  // The real Sangoma connector is not yet authorized. In strict mode we disable
  // it rather than synthesize call records; non-strict keeps the mock for dev.
  if (isStrictMode(env)) return { provider: RECORDING_SOURCES.SANGOMA, adapter: null, mode: PROVIDER_MODES.DISABLED }
  return { provider: RECORDING_SOURCES.SANGOMA, adapter: createSangomaAdapter(), mode: PROVIDER_MODES.MOCK }
}

export function resolveProviders(env = process.env) {
  return [resolvePlaud(env), resolveSangoma(env)]
}

// Only the providers that actually have an adapter (used to drive sync).
export function activeAdapters(providers) {
  return providers.filter((p) => p && p.adapter).map((p) => ({ provider: p.provider, adapter: p.adapter, mode: p.mode }))
}
