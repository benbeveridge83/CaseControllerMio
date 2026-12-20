import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isProductionPilotEnabled,
  pilotAttorneyAllowlist,
  isPilotAttorneyAllowlistConfigured,
  isPilotAttorney,
  isProductionSupabase,
  isConfidentialProviderConfigured,
  assertGatewayEnforcement,
  isPilotDisabledByDb,
} from '../lib/paralegal/pilotGate.js'

test('production pilot is disabled by default (fail-safe)', () => {
  assert.equal(isProductionPilotEnabled({}), false)
  assert.equal(isProductionPilotEnabled({ PARALEGAL_PRODUCTION_ENABLED: 'false' }), false)
  assert.equal(isProductionPilotEnabled({ PARALEGAL_PRODUCTION_ENABLED: 'true' }), true)
})

test('attorney allowlist parses and gates users', () => {
  assert.deepEqual(pilotAttorneyAllowlist({ PARALEGAL_PILOT_ATTORNEYS: 'a@b.com, b@b.com' }), ['a@b.com', 'b@b.com'])
  assert.equal(pilotAttorneyAllowlist({}).length, 0)
  assert.equal(isPilotAttorney({ email: 'a@b.com' }, { PARALEGAL_PILOT_ATTORNEYS: 'a@b.com' }), true)
  assert.equal(isPilotAttorney({ email: 'c@b.com' }, { PARALEGAL_PILOT_ATTORNEYS: 'a@b.com' }), false)
})

test('allowlist is mandatory and fails closed when empty', () => {
  assert.equal(isPilotAttorneyAllowlistConfigured({}), false)
  assert.equal(isPilotAttorneyAllowlistConfigured({ PARALEGAL_PILOT_ATTORNEYS: 'a@b.com' }), true)
  // Empty allowlist authorizes nobody (fail closed).
  assert.equal(isPilotAttorney({ email: 'anyone@b.com' }, {}), false)
})

test('production Supabase target requires an exact allowlisted URL', () => {
  assert.equal(isProductionSupabase('https://prod.supabase.co'), false) // no allowlist configured
  const env = { PARALEGAL_PRODUCTION_SUPABASE_URL: 'https://prod.supabase.co' }
  assert.equal(isProductionSupabase('https://prod.supabase.co', env), true)
  assert.equal(isProductionSupabase('https://prod.supabase.co.evil.com', env), false)
  assert.equal(isProductionSupabase('https://prod2.supabase.co', env), false)
  assert.equal(isProductionSupabase('not a url', env), false)
})

test('confidential provider requires zero-retention and an allowlisted vendor', () => {
  assert.equal(isConfidentialProviderConfigured({ AI_ZERO_DATA_RETENTION: 'true' }, { provider: 'anthropic' }), true)
  assert.equal(isConfidentialProviderConfigured({ AI_ZERO_DATA_RETENTION: 'true' }, { provider: 'openai' }), false)
  assert.equal(isConfidentialProviderConfigured({}, { provider: 'anthropic' }), false)
})

test('gateway enforcement requires gateway-only auth, ZDR, and an allowlisted vendor', () => {
  assert.doesNotThrow(() => assertGatewayEnforcement({ zeroRetention: true, provider: 'anthropic' }, { mode: 'oidc' }))
  assert.doesNotThrow(() => assertGatewayEnforcement({ zeroRetention: true, provider: 'anthropic' }, { mode: 'gateway_api_key' }))
  assert.throws(() => assertGatewayEnforcement({ zeroRetention: true, provider: 'anthropic' }, { mode: 'direct' }), { code: 'GATEWAY_REQUIRED' })
  assert.throws(() => assertGatewayEnforcement({ zeroRetention: true, provider: 'anthropic' }, { mode: 'none' }), { code: 'GATEWAY_REQUIRED' })
  assert.throws(() => assertGatewayEnforcement({ zeroRetention: false, provider: 'anthropic' }, { mode: 'oidc' }), { code: 'ZDR_REQUIRED' })
  assert.throws(() => assertGatewayEnforcement({ zeroRetention: true, provider: 'openai' }, { mode: 'oidc' }), { code: 'PROVIDER_CONFIDENTIALITY_REJECTED' })
})

test('DB-backed emergency disable fails closed', async () => {
  assert.equal(await isPilotDisabledByDb(null), true) // no db -> fail closed
  const dbDisabled = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { disabled: true }, error: null }) }) }) }) }
  assert.equal(await isPilotDisabledByDb(dbDisabled), true)
  const dbEnabled = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { disabled: false }, error: null }) }) }) }) }
  assert.equal(await isPilotDisabledByDb(dbEnabled), false)
  const dbError = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'read failed' } }) }) }) }) }
  assert.equal(await isPilotDisabledByDb(dbError), true)
  // A missing pilot-state record (migration not applied) must fail closed.
  const dbMissing = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }
  assert.equal(await isPilotDisabledByDb(dbMissing), true)
})

