// Synthetic tests for the read-only Tyler filing-history provider. No network, no
// dependencies — runs with `node --test` (the provider takes an injected retrieval).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTylerHistoryProvider } from '../src/efiling/mioEfilingTylerHistoryProvider.js'

test('provider requires a retrieval client', () => {
  assert.throws(() => createTylerHistoryProvider({}), /retrieval/)
})

test('provider fails closed without a production session (userNameHeader)', async () => {
  const provider = createTylerHistoryProvider({ retrieval: { getFilingList: async () => [] } })
  await assert.rejects(() => provider.getFirmFilingHistory(), /authentication is not configured/)
})

test('provider maps filings through filingToHistoryRow and tags source', async () => {
  const retrieval = { getFilingList: async () => [{ filingId: 'f1', envelopeId: '3121', caseNumber: 'CV-2000-10', filingProvider: 'OFS EFSP Filing Interface', status: 'accepted' }] }
  const provider = createTylerHistoryProvider({ retrieval, userNameHeader: { userName: 'x', password: 'h' } })
  const result = await provider.getFirmFilingHistory()
  assert.equal(result.source, 'tyler')
  assert.equal(result.filings.length, 1)
  assert.equal(result.filings[0].filingId, 'f1')
  assert.equal(result.filings[0].filingProvider, 'OFS EFSP Filing Interface')
})

test('provider exposes no submission, payment, fee, or e-service operations', () => {
  const provider = createTylerHistoryProvider({ retrieval: { getFilingList: async () => [] } })
  for (const method of ['submitFiling', 'getPaymentAccounts', 'calculateFees', 'getServiceInformation', 'getStampedDocuments', 'getFilingStatus']) {
    assert.equal(method in provider, false, `${method} must not be reachable`)
  }
  assert.equal(typeof provider.getFirmFilingHistory, 'function')
})
