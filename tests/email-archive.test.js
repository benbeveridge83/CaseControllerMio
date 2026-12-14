import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'
import { PDFDocument } from 'pdf-lib'
import { archiveIdentity, archiveSearch, matterRootFromEfile, validatedRoot } from '../src/email/archiveModel.js'
import { makeArchivePdf, printableBody } from '../src/email/archivePdf.js'
import { createArchiveService } from '../src/email/archiveService.js'
import { emailBillingProposals,mergeEmailBillingProposals,approvedEmailBillingContext } from '../src/email/billingReview.js'
const raw={id:'id-before-move',subject:'Re: Sallah/Gumaneh',isDraft:false,internetMessageId:'<root@example.test>',sentDateTime:'2026-12-09T18:01:00Z',receivedDateTime:'2026-12-09T18:02:00Z',from:{emailAddress:{name:'Katie Hamilton',address:'katie@example.test'}},toRecipients:[{emailAddress:{name:'Ben Beveridge',address:'ben@example.test'}}],ccRecipients:[{emailAddress:{name:'Mia Donnelly',address:'mia@example.test'}}],body:{contentType:'text',content:'Please review.\n\nQuoted prior email. é 中文 🙂'},hasAttachments:false}
const fontBytes=await readFile(new URL('../public/fonts/LiberationSans-Regular.ttf',import.meta.url))
globalThis.DOMParser=new JSDOM().window.DOMParser
const message={id:raw.id,accountEmail:'ben@example.test',subject:raw.subject,matches:[{matterId:'m1'}]}, matter={id:'m1',name:'Sallah - Divorce'}
test('stable email identities survive moves and mailbox copies; a reply creates a new snapshot in the same chain',async()=>{
 const a=await archiveIdentity(raw,message.accountEmail)
 const moved=await archiveIdentity({...raw,id:'moved-id'},'service@example.test')
 assert.equal(a.snapshotKey,moved.snapshotKey)
 const reply=await archiveIdentity({...raw,id:'reply',internetMessageId:'<new@example.test>',internetMessageHeaders:[{name:'References',value:'<root@example.test>'}],sentDateTime:'2026-12-09T19:00:00Z',body:{contentType:'text',content:'Thanks'}},message.accountEmail)
 assert.equal(a.threadFolder,reply.threadFolder);assert.notEqual(a.snapshotKey,reply.snapshotKey);assert.notEqual(a.fileName,reply.fileName)
 assert.match(a.fileName,/20261209-180100Z.*Hamilton.*Beveridge.*Donnelly/)
 assert.equal(matterRootFromEfile('C:\\OneDrive\\All Matters\\Open Cases\\Sallah\\E-file'),'All Matters/Open Cases/Sallah')
 assert.equal(matterRootFromEfile('/All Matters/1. Open Cases/Murski, Matthew Modification 21-000630-CVD-361/E-filed'),'All Matters/1. Open Cases/Murski, Matthew Modification 21-000630-CVD-361')
 assert.equal(matterRootFromEfile('All Matters/Open Cases/Sallah'),'')
 assert.throws(()=>validatedRoot('../other'),/existing matter folder/)
 await assert.rejects(archiveIdentity({...raw,isDraft:true},'ben@example.test'),/Drafts/)
})
test('PDF preserves headers, full readable message and quoted history; retries are byte-identical',async()=>{
 const identity=await archiveIdentity(raw,message.accountEmail)
 const first=await makeArchivePdf(raw,identity,['Order.pdf (120 bytes)'],fontBytes),second=await makeArchivePdf(raw,identity,['Order.pdf (120 bytes)'],fontBytes)
 assert.equal(first.hash,second.hash);assert.match(new TextDecoder().decode(first.bytes.slice(0,8)),/^%PDF/)
 const pdf=await PDFDocument.load(first.bytes);assert.equal(pdf.getTitle(),raw.subject);assert.ok(pdf.getPageCount()>0)
 assert.equal(printableBody({contentType:'html',content:'<style>evil</style><p>First<br>Second</p><script>evil</script><p>Quoted history</p>'}),'First\nSecond\nQuoted history')
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
 const parsed=await getDocument({data:new Uint8Array(first.bytes),useSystemFonts:true}).promise
 const contents=(await parsed.getPage(1)).getTextContent();const text=(await contents).items.map(x=>x.str).join(' ')
 for(const expected of ['Katie Hamilton','Mia Donnelly','Quoted prior email','Order.pdf'])assert.ok(text.includes(expected),expected)
 await parsed.cleanup()
})
function fixture({conversation=false}={}){
 let record=null, registered=0, uploads=0, failRegister=false, file=null
 const blobs=new Map()
 const db={
  rpc:async(name,args)=>{
   if(record?.lease_token)throw new Error('locked')
   record ||= {id:'archive-uuid',matter_id:args.p_matter_id,status:'pending',payload:args.p_payload}
   if(record.status!=='ready')record.lease_token=args.p_token
   return {data:structuredClone(record)}
  },
  from:()=>{
   let patch,token
   const q={
    update:values=>{patch=values;return q},
    eq:(key,value)=>{if(key==='lease_token')token=value;return q},
    select:()=>patch ? Promise.resolve(token===record?.lease_token ? (Object.assign(record,patch),{data:[structuredClone(record)]}) : {data:[]}) : q,
    order:()=>q,
    range:async()=>({data:record?.status==='ready'?[structuredClone(record)]:[]}),
    then:resolve=>{if(token===record?.lease_token)Object.assign(record,patch);resolve({})}
   };return q
  },
  storage:{from:()=>({
   download:async path=>({data:blobs.get(path),error:blobs.has(path)?null:new Error('not found')}),
   upload:async(path,blob)=>{assert.ok(!blobs.has(path));blobs.set(path,blob);return {data:{path}}}
  })}
 }
 const graph=async(path,options={})=>{
  if(conversation && path.includes('$filter='))return {value:[{id:raw.id,isDraft:false,conversationId:'conversation-1',sentDateTime:raw.sentDateTime},{id:'unsent-draft',isDraft:true}], '@odata.nextLink':''}
  if(path.startsWith('/users/'))return {...structuredClone(raw),...(conversation?{conversationId:'conversation-1'}:{})}
  if(path.startsWith('/me/drive/root:'))return {id:'matter-folder',folder:{},parentReference:{driveId:'drive'}}
  if(path.endsWith(':/Emails'))return {id:'emails',folder:{}}
  if(path.startsWith('/drives/drive/items/emails:/'))return {id:'chain',folder:{}}
  if(options.method==='PUT'){assert.match(path,/conflictBehavior=fail/);uploads++;file={id:'pdf',size:options.body.size,parentReference:{id:'chain'},bytes:await options.body.arrayBuffer(),webUrl:'https://tenant.sharepoint.com/test.pdf'};return file}
  if(path.startsWith('/drives/drive/items/chain:/')){if(!file)throw new Error('Graph 404: not found');return file}
  throw new Error('Unexpected Graph path '+path)
 }
 const service=createArchiveService({db,userId:'owner',graph,readGraphFile:async()=>file.bytes,registerDocument:async()=>{if(failRegister)throw new Error('catalog offline');registered++},fontBytes:async()=>fontBytes})
 return {service,get record(){return record},get registered(){return registered},get uploads(){return uploads},set fail(value){failRegister=value},blobs}
}
test('two verified copies, resumable catalog failure, and repeat saves reuse one PDF without overwriting',async()=>{
 const f=fixture();f.fail=true
 await assert.rejects(f.service.save(message,matter,'All Matters/Sallah'),/catalog offline/)
 assert.equal(f.uploads,1);assert.equal(f.record.status,'pending');assert.equal(f.record.lease_token,null);assert.equal(f.blobs.size,1)
 f.fail=false;const saved=await f.service.save(message,matter,'All Matters/Sallah');assert.equal(saved.alreadySaved,false);assert.equal(f.uploads,1);assert.equal(f.record.status,'ready');assert.equal(f.registered,1)
 const repeat=await f.service.save(message,matter,'All Matters/Sallah');assert.equal(repeat.alreadySaved,true);assert.equal(f.uploads,1);assert.equal(f.blobs.size,1)
})
test('saving a conversation discovers its messages and reuses existing snapshots on retry',async()=>{
 const f=fixture({conversation:true})
 const first=await f.service.saveConversation(message,matter,'All Matters/Sallah')
 assert.equal(first.count,1);assert.equal(first.saved,1)
 const second=await f.service.saveConversation(message,matter,'All Matters/Sallah')
 assert.equal(second.count,1);assert.equal(second.saved,0);assert.equal(f.uploads,1)
 assert.equal(f.record.payload.conversationId,'conversation-1')
})
test('billing save merges with a pending reply or move; preserves edited time and never bills twice on retry',()=>{
 const reply=emailBillingProposals([message],'reply',()=>({rate:300}),'reply-event')[0];reply.minutes=12;reply.description='Review and reply to counsel'
 const save=emailBillingProposals([message],'save',()=>({rate:300}))[0];save.archiveId='archive-uuid'
 const merged=mergeEmailBillingProposals([reply],[save]);assert.equal(merged.length,1);assert.equal(merged[0].minutes,12);assert.equal(merged[0].id,reply.id);assert.match(merged[0].description,/save to client file/)
 assert.equal(mergeEmailBillingProposals(merged,[save]).length,1)
 assert.equal(approvedEmailBillingContext(merged[0]).source_email_archive_id,'archive-uuid')
 const reversed=mergeEmailBillingProposals([save],[reply]);assert.equal(reversed.length,1);assert.match(reversed[0].description,/save to client file/)
 const approved={...reply,status:'approved'};assert.equal(mergeEmailBillingProposals([approved],[save]).length,2,'Previously approved work is not silently changed')
 assert.equal(archiveSearch([{payload:{to:[{name:'Mia Donnelly'}],date:'2026-12-09'}}],'Donnelly 2026-12-09').length,1)
})
