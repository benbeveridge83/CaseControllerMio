import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FAMILY_ROLE_OPTIONS,
  attorneyDisplayName,
  familyRoleLabel,
  filterAttorneyDirectory,
  isBlankPartyCell,
  isSpecialCounsel,
  partyVerification,
  pleadingFamilies,
  pleadingVersionLabel,
  representationFor,
  resetVerificationForSubstantiveChange,
  sortAttorneyDirectoryByName
} from '../src/partyCell.js'

test('family roles: combined parent + spouse labels and empty default', () => {
  assert.deepEqual(FAMILY_ROLE_OPTIONS, ['Mom', 'Dad', 'Husband', 'Wife'])
  assert.equal(familyRoleLabel({ family_roles: ['Mom', 'Wife'] }), 'MOM · WIFE')
  assert.equal(familyRoleLabel({ family_roles: ['Dad', 'Husband'] }), 'DAD · HUSBAND')
  assert.equal(familyRoleLabel({ family_roles: [] }), '')
  assert.equal(familyRoleLabel({}), '')
  assert.equal(familyRoleLabel({ family_roles: ['Mom', 'Bogus'] }), 'MOM')
})

test('representation: pro se wins, special counsel is gold-starred, absent attorney is never pro se', () => {
  assert.deepEqual(representationFor({}), { status: 'not_recorded', kind: 'unknown', label: 'Attorney not recorded' })
  assert.equal(representationFor({ attorney_name: 'Jane Lawyer' }).kind, 'attorney')
  assert.equal(representationFor({ representation_status: 'pro_se' }).kind, 'pro_se')
  assert.equal(representationFor({ representation_status: 'pro_se', attorney_name: 'Jane Lawyer' }).kind, 'pro_se')
  assert.equal(representationFor({ attorney_type: 'Amicus Attorney', attorney_name: 'Amicus' }).kind, 'special')
  assert.equal(isSpecialCounsel({ attorney_type: 'Attorney ad Litem' }), true)
  assert.equal(isSpecialCounsel({ attorney_type: 'Party Attorney' }), false)
})

test('attorney display: Last Name, First Name', () => {
  assert.equal(attorneyDisplayName('John Smith'), 'Smith, John')
  assert.equal(attorneyDisplayName('Jane Mary Smith'), 'Smith, Jane Mary')
  assert.equal(attorneyDisplayName('Cher'), 'Cher')
  assert.equal(attorneyDisplayName(''), '')
})

test('attorney directory: sorted by last name and matched by partial first or last, case/punctuation tolerant', () => {
  const directory = [
    { id: 'a1', name: 'Alice Anderson' },
    { id: 'b1', name: 'Bob Brown' },
    { id: 'c1', name: 'Carol Anderson' }
  ]
  const sorted = sortAttorneyDirectoryByName(directory)
  assert.deepEqual(sorted.map((a) => a.id), ['a1', 'c1', 'b1'])

  assert.deepEqual(filterAttorneyDirectory('and', directory).map((a) => a.id), ['a1', 'c1'])
  assert.deepEqual(filterAttorneyDirectory('Brown', directory).map((a) => a.id), ['b1'])
  assert.deepEqual(filterAttorneyDirectory('ALICE', directory).map((a) => a.id), ['a1'])
  assert.deepEqual(filterAttorneyDirectory('b. brown', directory).map((a) => a.id), ['b1'])
  assert.deepEqual(filterAttorneyDirectory('smith', directory).map((a) => a.id), [])

  const dupes = [{ id: 'x1', name: 'Sam Same' }, { id: 'x2', name: 'Sam Same' }]
  assert.deepEqual(filterAttorneyDirectory('Sam Same', dupes).map((a) => a.id), ['x1', 'x2'])
})

test('verification: normalized state and substantive-change reset', () => {
  assert.deepEqual(partyVerification({}), { verified: false, verified_at: '', verified_by: '' })
  assert.deepEqual(partyVerification({ verification: { verified: true, verified_at: '2026-12-22T00:00:00.000Z', verified_by: 'u1' } }), { verified: true, verified_at: '2026-12-22T00:00:00.000Z', verified_by: 'u1' })

  const verified = { name: 'Jane', role: 'Petitioner', verification: { verified: true, verified_at: 't', verified_by: 'u1' } }

  const reset = resetVerificationForSubstantiveChange(verified, { name: 'Janie' })
  assert.deepEqual(reset.verification, { verified: false, verified_at: '', verified_by: '' })

  const toggle = resetVerificationForSubstantiveChange(verified, { verification: { verified: true, verified_at: 'new', verified_by: 'u2' } })
  assert.deepEqual(toggle.verification, { verified: true, verified_at: 'new', verified_by: 'u2' })

  const noop = resetVerificationForSubstantiveChange(verified, { name: 'Jane' })
  assert.equal(noop.verification, undefined)

  const unverified = { name: 'Jane', verification: { verified: false, verified_at: '', verified_by: '' } }
  assert.equal(resetVerificationForSubstantiveChange(unverified, { role: 'Respondent' }).verification, undefined)
})

test('pleadings: grouped into families with latest primary and ordered history', () => {
  const filings = {
    petition: { name: 'Petition.pdf', webUrl: 'https://x/p.pdf' },
    amended_petition: { name: 'First Amended.pdf', webUrl: 'https://x/a1.pdf' },
    amended_petition_2: { name: 'Second Amended.pdf', webUrl: 'https://x/a2.pdf' },
    answer: { name: 'Answer.pdf', webUrl: 'https://x/ans.pdf' }
  }
  const families = pleadingFamilies(filings)
  assert.equal(families.length, 2)
  const petition = families.find((f) => f.family === 'petition')
  const answer = families.find((f) => f.family === 'answer')
  assert.equal(petition.entries.length, 3)
  assert.equal(petition.primary.version, 2)
  assert.equal(petition.primary.filing.name, 'Second Amended.pdf')
  assert.deepEqual(petition.entries.map((e) => e.version), [0, 1, 2])
  assert.equal(answer.primary.version, 0)

  const noUrl = pleadingFamilies({ petition: { name: 'P' } })
  assert.equal(noUrl[0].primary.version, 0)
})

test('pleading labels: original vs amended versions', () => {
  assert.equal(pleadingVersionLabel('petition', 0), 'Petition')
  assert.equal(pleadingVersionLabel('petition', 1), 'Amended Petition')
  assert.equal(pleadingVersionLabel('petition', 2), 'Second Amended Petition')
  assert.equal(pleadingVersionLabel('answer', 1), 'Amended Answer')
})

test('blank cell detection: only empty, non-special slots are empty', () => {
  assert.equal(isBlankPartyCell({}), true)
  assert.equal(isBlankPartyCell({ name: 'Jane' }), false)
  assert.equal(isBlankPartyCell({ role: 'Petitioner' }), false)
  assert.equal(isBlankPartyCell({ attorney_name: 'Lawyer' }), false)
  assert.equal(isBlankPartyCell({}, { isAppointment: true }), false)
  assert.equal(isBlankPartyCell({}, { isFilingFiler: true }), false)
  assert.equal(isBlankPartyCell({}, { isDerived: true }), false)
})
