import test from 'node:test'
import assert from 'node:assert/strict'
import { draftFromInstructions } from '../lib/email/newDraft.js'
import { emailBillingProposals, approvedEmailBillingContext } from '../src/email/billingReview.js'
test('plain-language instructions produce an editable draft with known To/CC addresses and no invented recipients', async () => {
  let prompt
  const result = await draftFromInstructions({ instructions: 'Email Charles and cc Elaine. Ask for the proposed order.', contacts: [{ name: 'Charles', email: 'charles@example.test' }, { name: 'Elaine', email: 'elaine@example.test' }], generate: async input => { prompt = input; return { text: JSON.stringify({ to: ['charles@example.test'], cc: ['elaine@example.test'], bcc: ['invented@example.test'], subject: 'Proposed order', body: 'Good afternoon, Charles,\n\nPlease send the proposed order for review.', warnings: [] }) } } })
  assert.deepEqual(result.to, ['charles@example.test']); assert.deepEqual(result.cc, ['elaine@example.test']); assert.deepEqual(result.bcc, [])
  assert.match(result.warnings[0], /Confirm/); assert.match(prompt.instructions, /not produce a verbatim/)
  assert.match(result.body, /Please send/)
})
test('explicit external addresses work; empty/malformed AI results preserve instructions by failing clearly', async () => {
  const generate = async () => ({ text: JSON.stringify({ to: ['outside@example.test'], body: 'Hello', subject: 'Question' }) })
  assert.deepEqual((await draftFromInstructions({ instructions: 'Write to outside@example.test', generate })).to, ['outside@example.test'])
  await assert.rejects(draftFromInstructions({ instructions: '', generate }), /Describe/)
  await assert.rejects(draftFromInstructions({ instructions: 'Say hello', generate: async () => ({ text: '{}' }) }), /empty/)
  await assert.rejects(draftFromInstructions({ instructions: 'Say hello', generate: async () => ({ text: 'bad JSON' }) }), /instructions are preserved/)
})
test('new sent email has six-minute billing review even if matter must be chosen manually', () => {
  const row = emailBillingProposals([{ id: 'sent', subject: 'New email', accountEmail: 'ben@beveridgelawfirm.com', matches: [] }], 'new')[0]
  assert.equal(row.minutes, 6); assert.equal(row.checked, false); assert.equal(row.description, 'Draft/send matter email')
  assert.throws(() => approvedEmailBillingContext(row), /Choose an open matter/)
})
