import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {PNC_DEFAULTS} from '../src/mioPncModel.js'

test('real React components render contact details, row controls, engagement options and retainer default',async()=>{
 const server=await createServer({configFile:'tests/fixtures/formspree/vite.config.js',resolve:{alias:[{find:/.*\.css$/,replacement:new URL('./fixtures/formspree/empty.js',import.meta.url).pathname}]},server:{host:'127.0.0.1'}})
 try{
  const {MioPncRow,MioPncModal}=await server.ssrLoadModule('/src/MioPnc.jsx')
  const {SubmissionDetails}=await server.ssrLoadModule('/src/MioFormspree.jsx')
  const {RecipientListEditor,FormRouting}=await server.ssrLoadModule('/src/MioFormspreeSettings.jsx')
  const matter={id:'test',name:'Test Person',matter_type:'Other',matter_status:'PNC- Need to Consult',clients:{email:'test@example.invalid'}}
  const row=renderToStaticMarkup(React.createElement(MioPncRow,{matter,workflow:{state:{}},control:{},colSpan:6,onEdit:()=>{}}))
  for(const text of ['Edit','Close / remove from queue','Move to Consult- Need to Client'])assert.ok(row.includes(text),text)
  matter.matter_status='Consult- Need to Client'
  const ctrl={modal:{id:'test'},matters:[matter],rows:{test:{config:{},state:{},revision:0}},defaults:PNC_DEFAULTS,intakeTemplates:[]}
  const agreement=renderToStaticMarkup(React.createElement(MioPncModal,{control:ctrl,caseTypes:[]}))
  for(const text of ['value="5000"','Send for Signature'])assert.ok(agreement.includes(text),text)
  ctrl.modal.mode='retainer'
  const retainer=renderToStaticMarkup(React.createElement(MioPncModal,{control:ctrl,caseTypes:[]}))
  for(const text of ['Retainer request','value="5000"','Retainer email'])assert.ok(retainer.includes(text),text)
  ctrl.modal.mode='agreement'
  ctrl.rows.test.state={signature:{id:'sent-agreement'}}
  const locked=renderToStaticMarkup(React.createElement(MioPncModal,{control:ctrl,caseTypes:[]}))
  assert.match(locked,/<input[^>]*disabled[^>]*value="5000"/)
  const details=renderToStaticMarkup(React.createElement(SubmissionDetails,{lead:{submitted_at:'2026-09-16',raw_submission:{submission:{name:'Example Person',email:'example@example.invalid',phone:'5551234567','opposing-party':'Other Person',message:'A <script> is just text'}}}}))
  for(const text of ['Example Person','example@example.invalid','5551234567','Other Person','&lt;script&gt;'])assert.ok(details.includes(text),text)
  const recipients=renderToStaticMarkup(React.createElement(RecipientListEditor,{label:'Personal injury recipients',values:['owner@example.com','helper@example.com'],draft:'new@example.com',onDraft:()=>{},onAdd:()=>{},onRemove:()=>{}}))
  for(const text of ['Personal injury recipients','owner@example.com','helper@example.com','new@example.com','Add recipient','Remove owner@example.com'])assert.ok(recipients.includes(text),text)
  assert.match(recipients,/helper@example\.com <small>Saved<\/small>/)
  const emptyRecipients=renderToStaticMarkup(React.createElement(RecipientListEditor,{label:'Family law recipients'}))
  assert.match(emptyRecipients,/No Mio recipients saved/)

  const sharedRouting=renderToStaticMarkup(React.createElement(FormRouting,{
   forms:[{id:'shared-endpoint',practices:new Set(['family_law','personal_injury'])}],
   settings:{family_law_form_ids:[],personal_injury_form_ids:[]}
  }))
  assert.match(sharedRouting,/The same website form receives Family Law and Personal Injury inquiries/)
  assert.match(sharedRouting,/<details><summary>Formspree IDs and routing overrides<\/summary>/)
  assert.match(sharedRouting,/<select disabled="">/)
  assert.doesNotMatch(sharedRouting,/Always use|Do not notify/)
  const sentDetails=renderToStaticMarkup(React.createElement(SubmissionDetails,{lead:{
   submitted_at:'2026-12-14T14:27:31Z',notified_at:'2026-12-14T14:27:35Z',
   notification_state:'sent',notification_recipients:['helper@example.com']
  }}))
  assert.match(sentDetails,/Outlook accepted the notification for helper@example\.com/)
  assert.match(sentDetails,/See Exchange message trace for mailbox delivery/)
 }finally{await server.close()}
})
