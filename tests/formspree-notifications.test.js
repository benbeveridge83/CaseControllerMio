import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeRecipientList,practiceForLead,notificationForLead,deliverFormspreeNotification} from '../lib/formspreeNotifications.js'

test('recipient lists trim, deduplicate and reject malformed email addresses',()=>{
 assert.deepEqual(normalizeRecipientList([' Intake@Example.com ','intake@example.com','helper@example.com']),['intake@example.com','helper@example.com'])
 assert.throws(()=>normalizeRecipientList(['not-an-email']),/valid email/i)
})

test('configured form IDs keep family-law and personal-injury delivery separate',()=>{
 const settings={family_law_form_ids:['family123'],personal_injury_form_ids:['injury456']}
 assert.equal(practiceForLead({form_id:'family123',matter_kind:'personal injury'},settings),'family_law')
 assert.equal(practiceForLead({form_id:'injury456',family_type:'Divorce'},settings),'personal_injury')
 assert.equal(practiceForLead({form_id:'unmapped',matter_kind:'auto accident'},settings),'personal_injury')
 assert.equal(practiceForLead({form_id:'unmapped',family_type:'Modification'},settings),'family_law')
 assert.equal(practiceForLead({form_id:'unmapped'},settings),'unknown')
})

test('notification uses only the selected practice recipients and includes intake details',()=>{
 const result=notificationForLead({form_id:'injury456',status:'new',full_name:'Pat Example',email:'pat@example.com',phone:'555-0100',county:'Brazoria',matter_kind:'Auto accident',message:'Rear-end collision'}, {
  family_law_form_ids:['family123'],personal_injury_form_ids:['injury456'],
  family_law_recipients:['family@example.com'],personal_injury_recipients:['owner@example.com','pi@example.com']
 })
 assert.deepEqual(result.recipients,['owner@example.com','pi@example.com'])
 assert.equal(result.practice,'personal_injury')
 assert.equal(result.subject,'New personal injury intake — Pat Example')
 for(const value of ['Pat Example','pat@example.com','555-0100','Brazoria','Auto accident','Rear-end collision'])assert.match(result.body,new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')))
})

test('spam, unknown forms and practices without recipients do not send notifications',()=>{
 const settings={family_law_form_ids:['family123'],personal_injury_form_ids:['injury456'],family_law_recipients:[],personal_injury_recipients:['pi@example.com']}
 assert.equal(notificationForLead({form_id:'injury456',status:'spam'},settings),null)
 assert.equal(notificationForLead({form_id:'family123',status:'new'},settings),null)
 assert.equal(notificationForLead({form_id:'unknown',status:'new'},settings),null)
})

test('delivery refreshes an expired Outlook token, sends once and records success',async()=>{
 const events=[]
 const result=await deliverFormspreeNotification({
  lead:{id:'lead-1',form_id:'injury456',status:'new',full_name:'Pat Example'},
  settings:{sender_user_id:'user-1',personal_injury_form_ids:['injury456'],personal_injury_recipients:['pi@example.com']},
  loadToken:async userId=>({userId,accessToken:'expired',refreshToken:'refresh-me',expiresAt:'2026-01-01T00:00:00Z',accountEmail:'owner@example.com'}),
  refreshToken:async token=>{events.push(['refresh',token.refreshToken]);return {...token,accessToken:'fresh',expiresAt:'2099-01-01T00:00:00Z'}},
  saveToken:async(userId,token)=>events.push(['save',userId,token.accessToken]),
  send:async({accessToken,message})=>events.push(['send',accessToken,message.toRecipients.map(item=>item.emailAddress.address)]),
  update:async patch=>events.push(['update',patch])
 })
 assert.equal(result.status,'sent')
 assert.deepEqual(events.slice(0,3),[['refresh','refresh-me'],['save','user-1','fresh'],['send','fresh',['pi@example.com']]])
 assert.equal(events[3][1].notification_state,'sent')
 assert.deepEqual(events[3][1].notification_recipients,['pi@example.com'])
})

test('delivery is idempotent and does not send a lead already marked sent',async()=>{
 let sends=0
 const result=await deliverFormspreeNotification({lead:{id:'lead-1',notification_state:'sent'},settings:{},send:async()=>{sends++}})
 assert.equal(result.status,'already_sent')
 assert.equal(sends,0)
})

test('delivery records an actionable error when Outlook is unavailable',async()=>{
 const patches=[]
 await assert.rejects(()=>deliverFormspreeNotification({
  lead:{id:'lead-1',form_id:'injury456',status:'new'},
  settings:{sender_user_id:'user-1',personal_injury_form_ids:['injury456'],personal_injury_recipients:['pi@example.com']},
  loadToken:async()=>null,
  update:async patch=>patches.push(patch)
 }),/Connect Outlook/i)
 assert.equal(patches[0].notification_state,'failed')
 assert.match(patches[0].notification_error,/Connect Outlook/i)
})

test('a shared website form routes personal injury and family law to their own recipients',()=>{
 const settings={family_law_form_ids:[],personal_injury_form_ids:[],
  family_law_recipients:['family@example.com'],personal_injury_recipients:['injury@example.com']}
 const lead={form_id:'shared-endpoint',status:'new'}
 assert.deepEqual(notificationForLead({...lead,matter_kind:'injury'},settings).recipients,['injury@example.com'])
 assert.deepEqual(notificationForLead({...lead,matter_kind:'family',family_type:'Divorce'},settings).recipients,['family@example.com'])
 assert.equal(notificationForLead(lead,settings),null)
})
