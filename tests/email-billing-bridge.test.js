import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { isOpenEmailMatter } from '../lib/email/matching.js'
const bridge = fs.readFileSync(new URL('../src/email/billingBridge.inc', import.meta.url), 'utf8')
function fixture() {
  const stored = new Map(), state = { entries: [], fail: false, unconfirmed: false, matter: { id: 'm1', name: 'Client Divorce', client_id: 'c1', is_active: true } }
  const db = { from: table => {
    assert.equal(table, 'mio_billing_entries')
    const query = { select: () => query, eq: (key, value) => { query[key] = value; return query }, maybeSingle: async () => ({ data: state.unconfirmed ? null : stored.get(query.id), error: null }), upsert: async (row, options) => { assert.equal(options.ignoreDuplicates, true); if (state.fail) return { error: new Error('offline') }; if (!stored.has(row.id)) stored.set(row.id, { ...row }); return { error: null } } }
    return query
  } }
  const merge = (incoming, existing) => [...new Map([...existing, ...incoming].map(row => [row.id, row])).values()]
  const names = ['session','currentBillingUserId','matters','clients','mioEmailOpenMatter','rateForBilling','billingMatterClientId','billingMatterClientName','billingMatterCauseNumber','billingMatterStatus','billingEntryToRelationalRow','supabase','billingEntryFromRelationalRow','setBillingEntries','mergeBillingEntriesForState','billingEntriesRef']
  const reference = { current: [] }
  const approve = new Function(...names, bridge + '\nreturn mioApproveEmailBilling')({ user: { id: 'owner' } }, () => 'professional', [state.matter], [{ id: 'c1', is_active: true }], isOpenEmailMatter, () => 300, () => 'c1', () => 'Client', () => '123-F', () => 'Open', entry => ({ ...entry, user_member_id: entry.user_id, user_id: 'owner', payload: { ...entry } }), db, row => row.payload, update => { state.entries = update(state.entries) }, merge, reference)
  return { approve, state, stored, reference }
}
const context = { id: 'stable-billing-id', matter_id: 'm1', rate: 300, billing_time: .1, date: '2026-12-09', description: 'Received/read/dispose of matter email', source_email_action: 'move' }
test('approved email time is cloud-confirmed, uses matter billing context and retries without duplicate billing', async () => {
  const { approve, state, stored, reference } = fixture()
  await approve(context)
  assert.equal(stored.size, 1); assert.equal(state.entries[0].amount, 30); assert.equal(state.entries[0].user_id, 'professional')
  assert.equal(reference.current.length, 1)
  await approve({ ...context, rate: 999 })
  assert.equal(stored.size, 1); assert.equal(state.entries[0].rate, 300, 'Retry does not overwrite an already saved entry')
})
test('failed or unconfirmed writes do not mark time approved; closed matters fail validation', async () => {
  const { approve, state, stored } = fixture()
  state.fail = true; await assert.rejects(approve(context), /Could not save/); assert.equal(state.entries.length, 0)
  state.fail = false; state.unconfirmed = true; await assert.rejects(approve(context), /Could not confirm/); assert.equal(stored.size, 1); assert.equal(state.entries.length, 0)
  state.unconfirmed = false; await approve(context); assert.equal(stored.size, 1); assert.equal(state.entries.length, 1)
  state.matter.is_active = false; await assert.rejects(approve({ ...context, id: 'closed' }), /open matter/)
})
