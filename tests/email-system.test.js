import test from 'node:test'
import assert from 'node:assert/strict'
import { systemEmailSection } from '../lib/email/systemEmails.js'
test('automated filing and research groups are independent of AI and matter matches', () => {
  for (const subject of ['Filing Submitted for Case 143042-F','RE: Filing Accepted for Case 123','Notification of Service for Case: 143042-F','Envelope Rejected: 123']) assert.equal(systemEmailSection({ subject }), 'efile', subject)
  for (const from of ['no-reply@research.txcourts.gov','no-reply@researchtx.com']) assert.equal(systemEmailSection({ from, subject: 'New case alert' }), 'research')
  assert.equal(systemEmailSection({ subject: 're:SearchTX Daily Case Activity Summary - 12/9/2026' }), 'research')
  assert.equal(systemEmailSection({ from: 'no-reply@research.txcourts.gov', subject: 'Notification of Service' }), 'research')
  for (const subject of ['Can you e-file this motion?', 'Research for our hearing','Support Case Updated - 123', 'Re: Their Order']) assert.equal(systemEmailSection({ subject }), '', subject)
  assert.equal(systemEmailSection({ from: 'no-reply@research.txcourts.gov.evil.test', subject: 'Offer' }), '')
})
