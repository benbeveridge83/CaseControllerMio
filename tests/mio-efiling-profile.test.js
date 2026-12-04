import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyEfilingDocument,
  determineFilingCode,
  draftToFirmDefaultsPatch,
  draftToMatterProfilePatch,
  EFILING_DOCUMENT_CLASSIFICATIONS,
  efilingProfileExceptions,
  isPlaceholderTylerIdentifier,
  matterParties,
  mergeEfilingProfile,
  prepareEfilingFilingFromProfile,
  profileToDraftOverrides,
} from '../src/efiling/mioEfilingProfile.js'
import { createInMemoryEfilingRepository } from '../src/efiling/mioEfilingRepository.js'

function firmDefaults(overrides = {}) {
  return {
    jurisdictionState: 'TX',
    defaultFilingMode: 'efile_and_serve',
    filingAttorneyParticipantId: 'atty-firm',
    filingAttorneyName: 'Firm Attorney',
    filingAttorneyBarNumber: '24000000',
    filingPartyParticipantId: 'party-firm',
    paymentAccountId: 'pay-firm',
    paymentAccountLabel: 'Firm Operating Account',
    serviceRecipients: [{ serviceContactId: '2001', name: 'Firm Default Recipient', role: 'opposing_counsel' }],
    filingCodeMappings: [
      { documentClassification: 'motion', filingCode: 'Motion', filingCodeId: 'fc-motion', filingDescription: 'Motion' },
      { documentClassification: 'petition', filingCode: 'Petition', filingCodeId: 'fc-petition', filingDescription: 'Petition' },
      { documentClassification: 'motion', filingCode: 'Motion - 311th', filingCodeId: 'fc-motion-311', courtLocationId: '311' },
    ],
    ...overrides,
  }
}

function matterProfile(overrides = {}) {
  return {
    courtLocationId: '311',
    courtName: '311th District Court',
    county: 'Harris',
    causeNumber: '2026-00001',
    caseCategoryCode: 'Family',
    caseTypeCode: 'SAPCR/Modification',
    caseTrackingId: 'case-tyler-1',
    filingAttorneyParticipantId: 'atty-matter',
    filingAttorneyName: 'Matter Attorney',
    filingAttorneyBarNumber: '24111111',
    filingPartyParticipantId: 'party-matter',
    filingMode: 'efile_and_serve',
    serviceRecipients: [{ serviceContactId: '2002', name: 'Matter Opposing Counsel', role: 'opposing_counsel' }],
    paymentAccountId: 'pay-matter',
    paymentAccountLabel: 'Matter Trust Account',
    refreshedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

test('mergeEfilingProfile: matter overrides win and firm defaults fill gaps', () => {
  const merged = mergeEfilingProfile({ firmDefaults: firmDefaults(), matterProfile: matterProfile() })
  assert.equal(merged.courtLocationId, '311')
  assert.equal(merged.caseTrackingId, 'case-tyler-1')
  assert.equal(merged.filingAttorneyParticipantId, 'atty-matter')
  assert.equal(merged.paymentAccountId, 'pay-matter')
  assert.equal(merged.serviceRecipients[0].serviceContactId, '2002')
  assert.equal(merged.source, 'matter_profile')
})

test('mergeEfilingProfile: firm defaults fill gaps when the matter has none', () => {
  const merged = mergeEfilingProfile({ firmDefaults: firmDefaults(), matterProfile: {} })
  assert.equal(merged.filingAttorneyParticipantId, 'atty-firm')
  assert.equal(merged.filingMode, 'efile_and_serve')
  assert.equal(merged.serviceRecipients[0].serviceContactId, '2001')
  assert.equal(merged.source, 'firm_defaults')
})

test('classifyEfilingDocument maps names to semantic filing types', () => {
  assert.equal(classifyEfilingDocument({ documentName: 'Motion to Compel.pdf' }), 'motion')
  assert.equal(classifyEfilingDocument({ documentName: 'Original Petition for Divorce.docx' }), 'petition')
  assert.equal(classifyEfilingDocument({ documentName: 'Final Decree of Divorce.pdf' }), 'final_decree')
  assert.equal(classifyEfilingDocument({ documentName: 'mystery.bin' }), 'other')
  assert.equal(classifyEfilingDocument({ documentName: 'anything.pdf', classification: 'answer' }), 'answer')
})

test('determineFilingCode prefers court-specific and exact-classification matches', () => {
  const mappings = firmDefaults().filingCodeMappings
  const courtSpecific = determineFilingCode({ classification: 'motion', courtLocationId: '311', mappings })
  assert.equal(courtSpecific.filingCodeId, 'fc-motion-311')
  const general = determineFilingCode({ classification: 'motion', courtLocationId: '246', mappings })
  assert.equal(general.filingCodeId, 'fc-motion')
  assert.equal(determineFilingCode({ classification: 'unknown', mappings }), null)
})
test('profileToDraftOverrides maps Tyler identifiers into draft field names', () => {
  const overrides = profileToDraftOverrides(matterProfile())
  assert.equal(overrides.courtLocationId, '311')
  assert.equal(overrides.court, '311th District Court')
  assert.equal(overrides.caseId, 'case-tyler-1')
  assert.equal(overrides.filingAttorneyId, 'atty-matter')
  assert.equal(overrides.paymentAccountId, 'pay-matter')
  assert.equal(overrides.filingMode, 'efile_and_serve')
  assert.equal(overrides.serviceRecipients[0].serviceContactId, '2002')
})

test('draftToMatterProfilePatch maps back and stamps refreshedAt', () => {
  const draft = {
    courtLocationId: '311', court: '311th District Court', county: 'Harris',
    causeNumber: '2026-00001', caseCategory: 'Family', caseType: 'SAPCR/Modification',
    caseId: 'case-tyler-2', filingAttorneyId: 'atty-x', filingAttorneyName: 'A. Lawyer',
    filingAttorneyBarNumber: '24222222', filingMode: 'efile_only', paymentAccountId: 'pay-x',
    paymentAccountLabel: 'Trust', serviceRecipients: [{ serviceContactId: '2003', name: 'Recipient', role: 'opposing_party', selected: true }],
  }
  const patch = draftToMatterProfilePatch(draft, matterProfile())
  assert.equal(patch.courtLocationId, '311')
  assert.equal(patch.caseTrackingId, 'case-tyler-2')
  assert.equal(patch.filingAttorneyParticipantId, 'atty-x')
  assert.equal(patch.serviceRecipients[0].serviceContactId, '2003')
  assert.ok(patch.refreshedAt)
})

test('efilingProfileExceptions lists only missing/stale fields', () => {
  const now = Date.parse('2026-12-02T00:00:00.000Z')
  assert.deepEqual(efilingProfileExceptions({ profile: matterProfile(), filingMode: 'efile_and_serve', now }), [])
  const empty = efilingProfileExceptions({ profile: {}, filingMode: 'efile_and_serve', now })
  const fields = empty.map((e) => e.field)
  assert.ok(fields.includes('courtLocationId'))
  assert.ok(fields.includes('caseTrackingId'))
  assert.ok(fields.includes('filingAttorneyParticipantId'))
  assert.ok(fields.includes('paymentAccountId'))
  assert.ok(fields.includes('serviceRecipients'))
  const noServe = efilingProfileExceptions({ profile: { courtLocationId: '1', caseTrackingId: 'c', filingPartyParticipantId: 'p', filingAttorneyParticipantId: 'a', paymentAccountId: 'pay' }, filingMode: 'efile_only', now })
  assert.equal(noServe.some((e) => e.field === 'serviceRecipients'), false)
  const stale = efilingProfileExceptions({ profile: matterProfile(), filingMode: 'efile_and_serve', now: now + 31 * 24 * 3600 * 1000 })
  assert.equal(stale.some((e) => e.field === 'refreshedAt' && e.severity === 'warning'), true)
})

test('prepareEfilingFilingFromProfile pre-populates and resolves the filing code', () => {
  const result = prepareEfilingFilingFromProfile({
    matter: { id: 'matter-1', matter_type: 'SAPCR/Modification' },
    document: { id: 'doc-1', file_name: 'Motion to Compel.pdf' },
    filer: { userId: 'u1', name: 'Current User', barNumber: '24000000' },
    settings: {},
    firmDefaults: firmDefaults(),
    matterProfile: matterProfile(),
  })
  assert.equal(result.draft.courtLocationId, '311')
  assert.equal(result.draft.caseId, 'case-tyler-1')
  assert.equal(result.draft.filingAttorneyId, 'atty-matter')
  assert.equal(result.draft.paymentAccountId, 'pay-matter')
  assert.equal(result.classification, 'motion')
  assert.equal(result.filingCode.filingCodeId, 'fc-motion-311')
  assert.equal(result.draft.filingCodeId, 'fc-motion-311')
  assert.equal(result.exceptions.length, 0)
})

test('isPlaceholderTylerIdentifier flags mock values but not real identifiers', () => {
  assert.equal(isPlaceholderTylerIdentifier('court-311-harris'), true)
  assert.equal(isPlaceholderTylerIdentifier('fc-motion'), true)
  assert.equal(isPlaceholderTylerIdentifier('svc-1'), true)
  assert.equal(isPlaceholderTylerIdentifier('case-mock-1'), true)
  assert.equal(isPlaceholderTylerIdentifier('311'), false)
  assert.equal(isPlaceholderTylerIdentifier('case-tyler-1'), false)
  assert.equal(isPlaceholderTylerIdentifier(''), false)
})

test('matterParties collects client, petitioner, respondent, and litigation parties', () => {
  const parties = matterParties({
    client_name: 'Jane Client',
    petitioner_name: 'Jane Client',
    respondent_name: 'John Respondent',
    litigation_parties: [{ id: 'lp-1', name: 'Third Party Co', role: 'third_party' }],
  })
  const names = parties.map((p) => p.name)
  assert.ok(names.includes('Jane Client'))
  assert.ok(names.includes('John Respondent'))
  assert.ok(names.includes('Third Party Co'))
})

test('draftToFirmDefaultsPatch maps draft fields to firm defaults', () => {
  const patch = draftToFirmDefaultsPatch({
    filingAttorneyId: 'atty-1', filingAttorneyName: 'A', filingAttorneyBarNumber: '24000000',
    filingPartyParticipantId: 'party-1', filingPartyName: 'B', filingMode: 'efile_only',
    paymentAccountId: 'pay-1', paymentAccountLabel: 'Trust',
  })
  assert.equal(patch.filingAttorneyParticipantId, 'atty-1')
  assert.equal(patch.defaultFilingMode, 'efile_only')
  assert.equal(patch.paymentAccountId, 'pay-1')
})

test('efilingProfileExceptions flags placeholder/mock Tyler identifiers', () => {
  const profile = {
    courtLocationId: 'court-311-harris', caseTrackingId: 'case-mock-1',
    filingPartyParticipantId: 'party-1', filingPartyName: 'B',
    filingAttorneyParticipantId: 'atty-1', filingAttorneyName: 'A',
    paymentAccountId: 'acct-firm-trust',
    serviceRecipients: [{ serviceContactId: 'svc-1', name: 'X' }],
  }
  const exceptions = efilingProfileExceptions({ profile, filingMode: 'efile_and_serve' })
  const placeholderFields = exceptions.filter((e) => e.message.includes('placeholder')).map((e) => e.field)
  assert.ok(placeholderFields.includes('courtLocationId'))
  assert.ok(placeholderFields.includes('caseTrackingId'))
  assert.ok(placeholderFields.includes('paymentAccountId'))
  assert.ok(placeholderFields.includes('serviceRecipients'))
})

test('EFILING_DOCUMENT_CLASSIFICATIONS exposes the semantic filing types', () => {
  assert.ok(EFILING_DOCUMENT_CLASSIFICATIONS.includes('motion'))
  assert.ok(EFILING_DOCUMENT_CLASSIFICATIONS.includes('petition'))
  assert.ok(EFILING_DOCUMENT_CLASSIFICATIONS.includes('final_decree'))
})

test('matter profile and firm defaults round-trip through the in-memory repository', async () => {
  const repo = createInMemoryEfilingRepository()
  await repo.saveMatterProfile('owner-1', 'matter-1', { courtLocationId: '311', caseTrackingId: 'case-1' })
  const loaded = await repo.getMatterProfile('owner-1', 'matter-1')
  assert.equal(loaded.courtLocationId, '311')
  assert.equal(await repo.getMatterProfile('owner-2', 'matter-1'), null)
  await repo.saveFirmDefaults('owner-1', { defaultFilingMode: 'efile_only' })
  assert.equal((await repo.getFirmDefaults('owner-1')).defaultFilingMode, 'efile_only')
})

