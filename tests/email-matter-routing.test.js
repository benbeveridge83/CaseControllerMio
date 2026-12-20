import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMatterIndex, matchMessageToMatters, isOpenEmailMatter, unmatchedEmailGroup } from '../lib/email/matching.js'
const matters = [
 { id: 'sallah', client_id: 'c1', name: 'Divorce', case_status: 'Open', cause_number: '143006-F', clients: { first_name: 'Muhammed', last_name: 'Sallah', is_active: true, email: 'sallah@example.test' }, opposing_counsel: 'Katie Hamilton', opposing_counsel_email: 'shared@law.test' },
 { id: 'wedge', client_id: 'c2', name: 'SAPCR/Modification', case_status: 'Open', matter_status: 'Finalized- Need Order', cause_number: '468-52014-2020', clients: { first_name: 'Scott', last_name: 'Wedge', is_active: true, email: 'wedge@example.test' }, opposing_counsel: 'Kenneth Moore', opposing_counsel_email: 'shared@law.test' },
 { id: 'sam', client_id: 'c3', name: 'DFPS Appeal', cause_number: '143042-f', case_status: 'Open', clients: { first_name: 'Shelita', last_name: 'Sam', is_active: true, email: 'sam@example.test' } },
 { id: 'closed-wedge', client_id: 'c2', name: 'Defend Enforcement', case_status: 'Closed', clients: { first_name: 'Scott', last_name: 'Wedge', email: 'wedge@example.test' } },
 { id: 'ben-test', name: 'Test - Ben Test Matter', case_status: 'Open', clients: { first_name: 'Ben', last_name: 'Beveridge', email: 'ben@beveridgelawfirm.com' } },
 { id: 'law-firm', name: 'testestese', case_status: 'Open', clients: { first_name: 'Law', last_name: 'Firm', email: 'office@beveridgelawfirm.com' } },
]
const index = buildMatterIndex(matters)
const ids = message => matchMessageToMatters(message, matters, index).map(m => m.matterId)
test('subject examples resolve to actual open matters without sender-email matches', () => {
 for (const subject of ['RE: Sallah/Gumaneh-', 'Sala / Gremena', 'Salah divorce']) assert.deepEqual(ids({ subject, to: ['ben@beveridgelawfirm.com'] }), ['sallah'], subject)
 for (const subject of ['073026 - ITMOTMO Wedge/Wei', 'Wedge Way']) assert.deepEqual(ids({ subject }), ['wedge'], subject)
 for (const subject of ['Notification of Service for Case: 143042-F', 'Motion 1430-42-F', 'Shalita Sam withdrawal', 'Shelita Sam signed']) assert.deepEqual(ids({ subject }), ['sam'], subject)
})
test('body cause numbers, client names and opposing counsel names establish context', () => {
 assert.deepEqual(ids({ subject: 'Attached', matchingText: 'Notification of Service Case Number: 143042-F, Department of Family and Protective Services.' }), ['sam'])
 assert.deepEqual(ids({ subject: 'Transcript', body: '<p>Requested transcript for Scott Wedge.</p>' }), ['wedge'])
 assert.deepEqual(ids({ subject: 'Attached', matchingText: 'The motion for Shalita Sam is attached.' }), ['sam'])
 assert.deepEqual(ids({ subject: 'Correspondence', bodyPreview: 'Kenneth Moore requests proposed entry language.' }), ['wedge'])
})
test('cause and subject evidence beat shared counsel; counsel alone cannot identify which client', () => {
 assert.deepEqual(ids({ from: 'shared@law.test', subject: 'Sallah / Gumaneh' }), ['sallah'])
 assert.deepEqual(ids({ from: 'shared@law.test', subject: 'Hello' }), [])
 assert.deepEqual(ids({ from: 'wedge@example.test', subject: '143042-F motion', bodyPreview: 'Scott Wedge' }), ['sam'])
 assert.deepEqual(ids({ subject: '143042-F1' }), [])
})
test('firm recipients, closed matters/clients and fake firm/test matters never create case assignments', () => {
 assert.deepEqual(ids({ from: 'support@tylertech.com', to: ['ben@beveridgelawfirm.com','service@beveridgelawfirm.com'], subject: 'Support case updated' }), [])
 assert.ok(isOpenEmailMatter(matters[1]), 'finalized phase does not close an explicitly open matter')
 assert.equal(isOpenEmailMatter({ ...matters[0], clients: { ...matters[0].clients, is_active: false } }), false)
 assert.equal(isOpenEmailMatter({ ...matters[0], is_active: false }), false)
 assert.equal(index.matters.length, 3)
 assert.equal(index.has('ben@beveridgelawfirm.com'), false)
 assert.equal(unmatchedEmailGroup({ subject: 'EFSP support updated' }).key, '__firm__')
})
test('ambiguous surnames do not guess between clients', () => {
 const rows = [{ id:'1', clients:{ first_name:'John', last_name:'Smith' } },{ id:'2', clients:{ first_name:'Mary', last_name:'Smith' } }]
 assert.deepEqual(matchMessageToMatters({ subject:'Smith order' },rows),[])
})


test('opposing counsel names are usable even when their email address has not been entered', () => {
 const rows = [{ id:'named', name:'Matter', clients:{ first_name:'Jane',last_name:'Client' }, extra_info:{ opposing_parties:[{counsel:{name:'Kenneth Moore'}}] } }]
 const matches=matchMessageToMatters({bodyPreview:'Kenneth Moore provided a proposed order.'},rows)
 assert.equal(matches[0].matterId,'named')
})
