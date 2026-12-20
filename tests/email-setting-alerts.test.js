import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { emailSettingAlert, settingReviewMatches } from '../lib/email/settingAlerts.js'
import { readSuggestion } from '../src/email/presentation.js'
const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
const start = app.indexOf("const SERVICE_HEARING_SCAN_SCHEMA =")
const end = app.indexOf('function serviceHearingCandidateLabel(', start)
const scan = new Function(app.slice(start,end) + '\nreturn scanServiceFilingTextForHearing')()
test('dashboard reuses Service Inbox date scanning for explicit court notices without inventing a missing year', () => {
  const alert = emailSettingAlert({ subject: 'Notice of Hearing', matchingText: 'The hearing is set for January 19, 2027 at 9:00 a.m. by Zoom.' }, scan)
  assert.equal(alert.level, 'high'); assert.ok(alert.dates.some(date => date.includes('January 19, 2027')))
  assert.ok(alert.times.some(time => time.includes('9:00')))
  const noYear = emailSettingAlert({ subject: 'Hearing date', bodyPreview: 'The hearing is set for January 19 at 9 AM.' }, scan)
  assert.ok(noYear.dates.includes('January 19'))
  assert.ok(!noYear.dates.some(date => date.includes('2026') || date.includes('2027')))
})
test('body dates, proposed dates, changes, cancellations and attachment-only notices need review', () => {
  const proposed = emailSettingAlert({ subject: 'Entry dates', bodyPreview: 'Court coordinator: only available hearing date is 12/11 at 9 AM. Would that work?' }, scan)
  assert.equal(proposed.level, 'possible')
  const changed = emailSettingAlert({ subject: 'Hearing reset', body: 'The January 19 hearing is cancelled and rescheduled to February 2 at 10 AM.' }, scan)
  assert.match(changed.title, /change \/ cancellation/); assert.equal(changed.level, 'high')
  const attached = emailSettingAlert({ subject: 'Notice of Hearing attached', hasAttachments: true }, scan)
  assert.ok(emailSettingAlert({ subject: 'Hearing notice attached', hasAttachments: true }, scan))
  assert.ok(emailSettingAlert({ subject: 'Scheduling order', hasAttachments: true }, scan))
  assert.ok(attached); assert.equal(attached.dates.length, 0); assert.match(attached.scope, /attachments are not scanned/)
  const fullOnly = emailSettingAlert({ subject: 'Case update', bodyPreview: 'Please see below.', matchingText: 'You must appear before the court for a hearing on 01/19/2027 at 9 AM.' }, scan)
  assert.ok(fullOnly); assert.ok(fullOnly.dates.some(date => date.includes('01/19/2027')))
})
test('ordinary email, marketing and filing timestamps are not hearing settings', () => {
  for (const message of [
    { subject: 'Invoice available', bodyPreview: 'Pay by January 19, 2027.' },
    { subject: 'Filing Submitted for Case 143042-F', bodyPreview: 'E-filed on 12/03/2026 at 2:30 PM.' },
    { subject: 'CLE webinar: preparing for hearings', bodyPreview: 'Register now for January 19.' },
    { subject: 'Daily Case Activity Summary', bodyPreview: 'Court filings for December 9, 2026.' },
    { subject: 'Hearing strategy', bodyPreview: 'Let us discuss strategy.' },
    { subject: 'Notice of Hearing', bodyPreview: 'January 19', isDraft: true },
  ]) assert.equal(emailSettingAlert(message, scan), null, message.subject)
})
test('review is evidence-specific, independent of replies, and alerts cannot be suggested for Read', () => {
  const message = { id: 'one', subject: 'Notice of hearing', bodyPreview: 'Hearing is set for January 19, 2027 at 9 AM.', hasAttachments: true }
  const alert = emailSettingAlert(message, scan)
  const review = { fingerprint: alert.fingerprint }
  assert.equal(settingReviewMatches(alert, review), true)
  assert.equal(settingReviewMatches(emailSettingAlert({ ...message, bodyPreview: 'Hearing is set for January 20, 2027 at 9 AM.' }, scan), review), false)
  assert.equal(readSuggestion({ ...message, settingAlert: alert, responseSentAt: '2026-12-09T12:00:00Z', readReview: { reason: 'No action needed' } }), '')
})
