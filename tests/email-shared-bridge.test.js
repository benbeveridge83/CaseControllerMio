import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {SIGNATURE_ACCOUNTS,messageWithSignature} from '../lib/email/signatureModel.js'
import {isOpenEmailMatter} from '../lib/email/matching.js'
const bridge=fs.readFileSync(new URL('../src/email/sharedBridge.inc',import.meta.url),'utf8')
test('legacy browser sendMail/reply/forward route to independent sender signatures and preserve recipient lists',async()=>{
 const source=bridge.slice(bridge.indexOf('  async function mioEmailSendPayload'))
 const lookup=[]
 const send=new Function('supabase','serviceGraphAuth','session','mioSignatureAccounts','mioLoadEmailSignatures','mioMessageWithSignature',source+'\nreturn mioEmailSendPayload')({}, {account:{username:'ben@beveridgelawfirm.com'}},{user:{email:'ben@beveridgelawfirm.com'}},SIGNATURE_ACCOUNTS,async()=>({'ben@beveridgelawfirm.com':{html:'<p>Personal Ben</p>',auto_new:true,auto_reply:true},'billing@beveridgelawfirm.com':{html:'<p>Billing team</p>',auto_new:true}}),messageWithSignature)
 const billing=await send('/users/billing%40beveridgelawfirm.com/sendMail',{message:{body:{contentType:'Text',content:'Retainer request'}}})
 assert.match(billing.message.body.content,/Billing team/);assert.ok(!billing.message.body.content.includes('Personal Ben'))
 const recipients=[{emailAddress:{address:'client@example.test'}}]
 const forward=await send('/me/messages/source/forward',{comment:'Forward text',toRecipients:recipients})
 assert.equal(forward.comment,undefined);assert.deepEqual(forward.toRecipients,recipients);assert.match(forward.message.body.content,/Personal Ben/)
 const service=await send('/users/service%40beveridgelawfirm.com/sendMail',{message:{body:{contentType:'Text',content:'Service'}}})
 assert.equal(service.message.body.content,'Service','An unconfigured shared account never borrows Ben’s footer')
})
test('adding a party writes the existing shared matter records; witnesses use existing People records',async()=>{
 const source=bridge.slice(bridge.indexOf('  async function mioEmailAddCasePerson'),bridge.indexOf('  async function mioEmailSendPayload'))
 const extra={m1:{litigation_parties:[{id:'old',name:'Existing Party',email:'existing@example.test',source:'opposing'}]}},people=[],writes=[]
 const extraRef={current:extra},peopleRef={current:people},matter={id:'m1',name:'Divorce',client_id:'c1',is_active:true},client={id:'c1',first_name:'Jane',last_name:'Client',is_active:true}
 const args=['session','mioCloudStateSkipSaveRef','matters','clients','mioEmailOpenMatter','mioEmailPeopleFor','mioEmailExtraRef','mioEmailPeopleRef','cloneMatterExtraInfo','matterExtraFor','litigationMatterPartyRows','ensureLitigationPartyShape','syncOpposingPartiesFromLitigationParties','saveMioStateBatchNow','setMatterExtraInfoById','setMatterPeople']
 const add=new Function(...args,source+'\nreturn mioEmailAddCasePerson')({user:{id:'owner'}},{current:false},[matter],[client],isOpenEmailMatter,()=>[],extraRef,peopleRef,structuredClone,()=>extraRef.current.m1,()=>extraRef.current.m1.litigation_parties,p=>p,p=>p,async entries=>writes.push(entries),()=>{},()=>{})
 const party=await add('m1',{name:'New Party',email:'new@example.test',kind:'opposing'})
 assert.match(party,/^party:/);assert.equal(extraRef.current.m1.litigation_parties.length,2);assert.equal(peopleRef.current.length,0)
 assert.equal(writes[0][0].key,'caseControllerMatterExtraInfo')
 const witness=await add('m1',{name:'Expert Witness',email:'expert@example.test',kind:'witness'})
 assert.match(witness,/^person:/);assert.equal(peopleRef.current[0].role,'Witness');assert.equal(extraRef.current.m1.litigation_parties.length,2)
 assert.equal(writes[1][1].key,'caseControllerPeople')
 await assert.rejects(add('missing',{name:'Unknown'}),/open client/)
})
