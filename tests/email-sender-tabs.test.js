import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMatterIndex, senderRolesForMessage } from '../lib/email/matching.js'
const matters = [{ id: 'm1', clients: { first_name: 'Client', email: 'client@example.test' }, extra_info: { opposing_parties: [{ email: 'party@example.test', counsel: { email: 'opposing@law.test' } }], litigation_parties: [{ source: 'client', email: 'alternate-client@example.test', attorney_email: 'ben@beveridgelawfirm.com' }, { source: 'opposing', email: 'otherparty@example.test', attorney_directory_id: 'a1' }, { source: 'appointment', attorney_email: 'ad-litem@example.test' }] } }]
const index = buildMatterIndex(matters, [{ id: 'a1', email: 'directory@law.test' }])
test('client sender tab uses From only, accepting case-insensitive Graph and display-name addresses', () => {
 for (const from of ['CLIENT@EXAMPLE.TEST', { emailAddress: { address: 'client@example.test' } }, 'Client Name <client@example.test>', 'alternate-client@example.test']) assert.equal(senderRolesForMessage({ from }, index).isClient, true)
 assert.equal(senderRolesForMessage({ from: 'ben@beveridgelawfirm.com', to: ['client@example.test'], cc: ['opposing@law.test'] }, index).isClient, false)
})
test('opposing-counsel sender tab includes assigned attorneys, excluding parties, own counsel and appointees', () => {
 for (const from of ['opposing@law.test','directory@law.test']) assert.equal(senderRolesForMessage({ from }, index).isOpposingCounsel, true)
 for (const from of ['party@example.test','otherparty@example.test','ben@beveridgelawfirm.com','ad-litem@example.test','unknown@example.test']) assert.equal(senderRolesForMessage({ from, to: ['opposing@law.test'] }, index).isOpposingCounsel, false)
})
