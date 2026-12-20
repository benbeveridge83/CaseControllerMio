import test from 'node:test'
import assert from 'node:assert/strict'
import { isProductionPilotEnabled, pilotAttorneyAllowlist, isPilotAttorney, isConfidentialProviderConfigured } from '../lib/paralegal/pilotGate.js'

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
  // Empty allowlist = allow all firm staff (backward compatible).
  assert.equal(isPilotAttorney({ email: 'anyone@b.com' }, {}), true)
})

test('confidential provider requires zero-retention and an allowlisted vendor', () => {
  assert.equal(isConfidentialProviderConfigured({ AI_ZERO_DATA_RETENTION: 'true' }, { provider: 'anthropic' }), true)
  assert.equal(isConfidentialProviderConfigured({ AI_ZERO_DATA_RETENTION: 'true' }, { provider: 'openai' }), false)
  assert.equal(isConfidentialProviderConfigured({}, { provider: 'anthropic' }), false)
})
