import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyAttorneyType, normalizeRole, extractLitigationParties } from '../lib/court/parties.js'
import { encryptCredential, decryptCredential, createCourtCredentialStore } from '../lib/court/credentialStore.js'
import { COURT_TOOL_SCHEMAS, dispatchCourtTool } from '../lib/court/tools.js'
import { createPortalRegistry } from '../lib/court/portalRegistry.js'
import { syntheticCourtAdapter } from '../lib/court/adapter.js'

test('classifyAttorneyType recognizes ad litem, amicus, and guardian', () => {
  assert.equal(classifyAttorneyType('Attorney ad Litem'), 'Attorney ad Litem')
  assert.equal(classifyAttorneyType('Amicus Attorney'), 'Amicus Attorney')
  assert.equal(classifyAttorneyType('Guardian ad Litem'), 'Guardian ad Litem')
  assert.equal(classifyAttorneyType('Party Attorney'), 'Party Attorney')
})

test('normalizeRole maps combined procedural roles', () => {
  assert.equal(normalizeRole('Petitioner'), 'Petitioner')
  assert.equal(normalizeRole('Counter-Petitioner'), 'Respondent / Counter-Petitioner')
  assert.equal(normalizeRole('Petitioner / Cross-Respondent'), 'Petitioner / Cross-Respondent')
  assert.equal(normalizeRole('Children'), 'Children')
})

test('extractLitigationParties maps parties and attorneys to the litigation shape', () => {
  const docket = {
    parties: [
      { name: 'Jane Doe', role: 'Petitioner', citations: ['Original Petition'] },
      { name: 'John Smith', role: 'Respondent', citations: ['Answer'] },
    ],
    attorneys: [
      { name: 'Alice Attorney', type: 'Party Attorney', for: 'Jane Doe' },
      { name: 'Bob Ad Litem', type: 'Attorney ad Litem', for: 'John Smith' },
    ],
  }
  const { parties, conflicts, uncertain } = extractLitigationParties(docket)
  assert.equal(parties.length, 2)
  assert.equal(parties[0].name, 'Jane Doe')
  assert.equal(parties[0].attorney_name, 'Alice Attorney')
  assert.equal(parties[1].attorney_type, 'Attorney ad Litem')
  assert.equal(conflicts.length, 0)
  assert.equal(uncertain.length, 0)
})

test('extractLitigationParties flags duplicates and unattached attorneys', () => {
  const docket = {
    parties: [{ name: 'Jane Doe', role: 'Petitioner' }, { name: 'Jane Doe', role: 'Petitioner' }],
    attorneys: [{ name: 'Unattached Counsel', type: 'Party Attorney' }],
  }
  const { conflicts, uncertain } = extractLitigationParties(docket)
  assert.ok(conflicts.some((c) => /duplicate/i.test(c)))
  assert.ok(uncertain.some((u) => /no associated party/i.test(u)))
})

test('credential encryption round-trips and rejects a wrong secret', () => {
  const ciphertext = encryptCredential('secret-a', '{"user":"ben","pass":"hunter2"}')
  assert.match(ciphertext, /^\{/)
  assert.equal(decryptCredential('secret-a', ciphertext), '{"user":"ben","pass":"hunter2"}')
  assert.throws(() => decryptCredential('secret-b', ciphertext))
  assert.ok(!ciphertext.includes('hunter2'))
})

test('court tool schemas are model-agnostic', () => {
  const names = COURT_TOOL_SCHEMAS.map((t) => t.function.name)
  assert.deepEqual(names, ['court_portal_list', 'court_docket_retrieve', 'court_filing_download', 'court_parties_extract', 'court_parties_apply', 'court_monitoring_list', 'court_monitoring_save', 'court_monitoring_remove'])
})

test('dispatchCourtTool routes to adapters', async () => {
  const ctx = {
    listPortals: async () => 'portals',
    retrieveDocket: async () => 'docket',
    downloadFiling: async () => 'filing',
    extractParties: async () => 'parties',
  }
  assert.equal(await dispatchCourtTool('court_portal_list', {}, ctx), 'portals')
  assert.equal(await dispatchCourtTool('court_parties_extract', { docket: {} }, ctx), 'parties')
  await assert.rejects(dispatchCourtTool('bogus', {}, ctx), /Unknown court tool/)
})

test('portal registry lists portals via the injected db', async () => {
  const db = {
    from: (table) => {
      assert.equal(table, 'mio_court_portals')
      return {
        select: () => ({ order: () => ({ eq: () => ({ data: [{ id: 'p1', county: 'Brazoria' }], error: null }) }) }),
      }
    },
  }
  const registry = createPortalRegistry({ url: 'u', serviceKey: 'k', supabase: db })
  const portals = await registry.list()
  assert.equal(portals.length, 1)
  assert.equal(portals[0].county, 'Brazoria')
})

test('synthetic adapter returns isolated sample data', async () => {
  const docket = await syntheticCourtAdapter().retrieveDocket({ county: 'Brazoria', causeNumber: '123' })
  assert.equal(docket.source, 'synthetic')
  assert.ok(docket.entries.length > 0)
})
