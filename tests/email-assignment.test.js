import test from 'node:test'
import assert from 'node:assert/strict'
import {assignmentKey,clientMatterOptions,effectiveMatches,sharedSenderOptions,selectedSender} from '../src/email/assignmentModel.js'
import {createAssignmentClient} from '../src/email/assignmentClient.js'
const client={id:'client',first_name:'Jane',last_name:'Adams',email:'jane@example.test',is_active:true}
const matters=[{id:'m2',name:'Modification',client_id:client.id,clients:client},{id:'m1',name:'Divorce',client_id:client.id,clients:client},{id:'m3',name:'Appeal',clients:{first_name:'Alex',last_name:'Young'}},{id:'closed',name:'Old',is_active:false,clients:client},{id:'former',name:'Former',clients:{...client,is_active:false}}]
const message={id:'graph',internetMessageId:'<stable@example.test>',accountEmail:'ben@beveridgelawfirm.com',from:'jane@example.test'}
test('open client choices sort last/first/matter and retain separate matters for one client',()=>{
 const list=clientMatterOptions(matters);assert.deepEqual(list.map(x=>x.value),['m1','m2','m3']);assert.match(list[0].label,/^Adams, Jane — Divorce/)
 const auto=[{matterId:'m1'}];assert.equal(effectiveMatches(message,auto,null,matters),auto)
 const selected=effectiveMatches(message,auto,{matter_mode:'manual',matter_id:'m2'},matters);assert.equal(selected[0].matterName,'Modification');assert.equal(selected[0].clientName,'Jane Adams')
 assert.deepEqual(effectiveMatches(message,auto,{matter_mode:'manual',matter_id:null},matters),[])
 assert.deepEqual(effectiveMatches(message,auto,{matter_mode:'manual',matter_id:'closed'},matters),[])
})
test('sender choices reference shared parties, attorneys, witnesses and court contacts with stable aliases',()=>{
 const matter={...matters[0],extra_info:{court_people:[{name:'Court Coordinator',email:'court@example.test'}]}}
 const options=sharedSenderOptions({matter,parties:[{id:'p1',name:'Opposing Person',source:'opposing',email:'party@example.test',attorney_directory_id:'a1'}],attorneys:[{id:'a1',name:'Opposing Lawyer',email:'lawyer@example.test'}],people:[{id:'w1',matter_id:'m2',name:'Witness',email:'w@example.test',role:'Witness'},{id:'wrong',matter_id:'m3',name:'Other case person'}]})
 assert.equal(options.length,5);assert.ok(!options.some(p=>p.value==='person:wrong'))
 assert.equal(selectedSender(message,options,null).kind,'client')
 const lawyer=selectedSender(message,options,{sender_mode:'manual',sender_ref:'attorney:a1'});assert.equal(lawyer.kind,'opposing_counsel')
 assert.equal(selectedSender(message,options,{sender_mode:'manual',sender_ref:'deleted'}),null)
 const court=options.find(p=>p.kind==='court');assert.ok(court.value.includes('Court%20Coordinator'))
})
test('assignment persistence survives Graph moves and only changes the signed-in owner record',async()=>{
 const saved=new Map();let owner,key,payload
 const query={select:()=>query,eq:(k,v)=>{if(k==='user_id')owner=v;return query},order:()=>query,range:async()=>({data:[...saved.values()].filter(r=>r.user_id===owner)}),upsert:(row)=>{payload=row;return query},single:async()=>{saved.set(payload.user_id+payload.message_key,payload);return {data:payload}}}
 const client=createAssignmentClient({from:table=>{assert.equal(table,'mio_email_assignments');return query}},'owner')
 await client.save(message,{matter_mode:'manual',matter_id:'m2',sender_mode:'manual',sender_ref:'person:w1'})
 assert.equal(assignmentKey(message),assignmentKey({...message,id:'moved'}));const loaded=await client.load();assert.equal(loaded[assignmentKey(message)].matter_id,'m2')
 assert.notEqual(assignmentKey(message),assignmentKey({...message,accountEmail:'office@beveridgelawfirm.com'}))
})

test('pending billing save and reply remain one activity when Outlook changes the message ID on a move',async()=>{
 const {emailBillingProposals,mergeEmailBillingProposals}=await import('../src/email/billingReview.js')
 const original={...message,matches:[{matterId:'m1'}]},moved={...original,id:'new-graph-id'}
 const reply=emailBillingProposals([original],'reply',()=>({rate:300}))[0]
 const save={...emailBillingProposals([moved],'save',()=>({rate:300}))[0],archiveId:'archive'}
 const result=mergeEmailBillingProposals([reply],[save]);assert.equal(result.length,1);assert.match(result[0].description,/save to client file/)
})
