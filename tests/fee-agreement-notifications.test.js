import assert from 'node:assert/strict'
import test from 'node:test'
import { notifyFeeAgreementOwner } from '../lib/feeAgreementNotifications.js'
import { createPortalMailer } from '../lib/portal/mail.js'

function fixture() {
  const row = {
    id: 'agreement', user_id: 'firm-user', recipient_name: 'Test Client',
    recipient_email: 'client@example.invalid', signed_at: '2026-12-02T20:55:00Z',
    notification_state: 'pending',
  }
  const db = {
    auth: { admin: { getUserById: async (id) => {
      assert.equal(id, row.user_id)
      return { data: { user: { email: 'ben@beveridgelawfirm.com', email_confirmed_at: '2026-01-01' } } }
    } } },
    from(table) {
      assert.equal(table, 'mio_fee_agreement_signatures')
      return { update(patch) {
        const filters = []
        const apply = () => {
          if (!filters.every(([key, value]) => row[key] === value)) return { data: null }
          Object.assign(row, patch)
          return { data: { id: row.id } }
        }
        const q = {
          eq(key, value) { filters.push([key, value]); return q },
          select: () => q,
          maybeSingle: async () => apply(),
          then(resolve) { return Promise.resolve(apply()).then(resolve) },
        }
        return q
      } }
    },
  }
  return { row, db }
}

test('a completed agreement emails its verified firm owner once, with a dashboard link only', async () => {
  const { row, db } = fixture()
  const mail = []
  const send = async (message) => { mail.push(message) }
  await Promise.all([
    notifyFeeAgreementOwner(db, { ...row }, { send }),
    notifyFeeAgreementOwner(db, { ...row }, { send }),
  ])
  assert.equal(mail.length, 1)
  assert.equal(mail[0].ownerEmail, 'ben@beveridgelawfirm.com')
  assert.match(mail[0].subject, /Fee agreement signed.*Test Client/)
  assert.match(mail[0].content, /#matters/)
  assert.doesNotMatch(mail[0].content, /sign-agreement=|client@example/)
  assert.equal(row.notification_state, 'sent')
  assert.ok(row.notification_sent_at)
  await notifyFeeAgreementOwner(db, { ...row }, { send })
  assert.equal(mail.length, 1)
})

test('a confirmed rejection can be retried, and uncertain delivery needs staff confirmation', async () => {
  const { row, db } = fixture()
  const sendFailure = (statusCode) => async () => { throw Object.assign(new Error('failure'), { statusCode }) }
  assert.equal(await notifyFeeAgreementOwner(db, { ...row }, { send: sendFailure(401) }), 'failed')
  assert.equal(await notifyFeeAgreementOwner(db, { ...row }, { send: sendFailure(502) }), 'unconfirmed')
  const send = async () => {}
  assert.equal(await notifyFeeAgreementOwner(db, { ...row }, { send }), 'unconfirmed')
  assert.equal(await notifyFeeAgreementOwner(db, { ...row }, { send, retryUnconfirmed: true }), 'sent')
})

test('staff notices use the authorized matching Microsoft mailbox, without shared send-as', async () => {
  const token = { sender_login: 'ben@beveridgelawfirm.com', scopes: 'Mail.Send Mail.Send.Shared',
    expires_at: '2999-01-01', access_token: 'test-only' }
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: token }) }) }) }) }
  const calls = []
  const { sendStaffNotice } = createPortalMailer({ db, graph: async (value) => { calls.push(value); return { status: 202 } } })
  const notice = { staffId: 'firm-user', ownerEmail: token.sender_login, subject: 'Signed', content: 'Open Mio.' }
  await sendStaffNotice(notice)
  assert.equal(calls[0].path, '/me/sendMail')
  assert.equal(calls[0].body.message.from, undefined)
  assert.equal(calls[0].body.message.toRecipients[0].emailAddress.address, token.sender_login)
  await assert.rejects(sendStaffNotice({ ...notice, ownerEmail: 'office@beveridgelawfirm.com' }), { code: 'PORTAL_MAIL_SCOPE' })
  assert.equal(calls.length, 1)
})
