import test from 'node:test'
import assert from 'node:assert/strict'
import { emailBillingProposals, mergeEmailBillingProposals, approvedEmailBillingContext } from '../src/email/billingReview.js'
const source = { id: 'message1', accountEmail: 'ben@beveridgelawfirm.com', subject: 'Matter update', matches: [{ matterId: 'matter1', clientName: 'Client' }] }
test('successful email activity defaults to one six-minute proposal per source copy and uses Central date', () => {
  const proposals = emailBillingProposals([source, source, { ...source, accountEmail: 'service@beveridgelawfirm.com' }, { ...source, id: 'unmatched', matches: [] }], 'move', () => ({ rate: 300 }), '', new Date('2026-12-10T01:00:00Z'))
  assert.equal(proposals.length, 2)
  assert.ok(proposals.every(row => row.checked && row.minutes === 6 && row.rate === 300 && row.date === '2026-12-09'))
  assert.equal(proposals[0].description, 'Received/read/dispose of matter email')
  const reply = emailBillingProposals([source], 'reply', () => ({ rate: 300 }), 'provider-draft')[0]
  assert.equal(reply.description, 'Received/read/reply to matter email')
  const approved = approvedEmailBillingContext(reply)
  assert.equal(approved.billing_time, 0.1); assert.equal(approved.source_email_account, source.accountEmail)
  assert.equal(approved.id, reply.id)
})
test('ambiguous matters require a deliberate choice; queue preserves approvals and stable billing IDs', () => {
  const proposal = emailBillingProposals([{ ...source, matches: [...source.matches, { matterId: 'matter2' }] }], 'move')[0]
  assert.equal(proposal.checked, false); assert.equal(proposal.matter_id, '')
  assert.throws(() => approvedEmailBillingContext(proposal), /Choose/)
  const original = emailBillingProposals([source], 'move', () => ({ rate: 300 }))[0]
  const current = [{ ...original, status: 'approved', checked: false }]
  const merged = mergeEmailBillingProposals(current, emailBillingProposals([source], 'move'))
  assert.equal(merged.length, 1); assert.equal(merged[0].id, original.id); assert.equal(merged[0].status, 'approved')
  const reply = emailBillingProposals([source], 'reply', () => ({ rate: 300 }), 'draft-2')
  assert.equal(mergeEmailBillingProposals(current, reply).length, 2)
})
test('edits are validated before approval and amounts are not submitted for failed/empty fields', () => {
  const row = emailBillingProposals([source], 'move', () => ({ rate: 300 }))[0]
  for (const patch of [{ minutes: 0 }, { minutes: 'x' }, { rate: '' }, { rate: -1 }, { description: '' }, { date: '2026-02-30' }]) assert.throws(() => approvedEmailBillingContext({ ...row, ...patch }))
  assert.equal(approvedEmailBillingContext({ ...row, minutes: 12, description: 'Edited description' }).billing_time, .2)
})
