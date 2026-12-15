import test from 'node:test'
import assert from 'node:assert/strict'
import {discoveryAction,discoveryList} from '../lib/portal/discovery.js'
import {requireStaffClientAction} from '../lib/portal/security.js'
const matter={id:'matter',client_id:'client',clients:{email:'client@example.com'}}
function fixture(){
 const tables={mio_portal_discovery_sets:[{id:'set',matter_id:'matter',client_id:'client',recipient_email:'client@example.com',source_set_id:'native',title:'RFP',discovery_type:'production',requests:[{id:'r',request_number:'1',request_text:'Produce statements',client_must_respond:false,attorney_comments:'Optional guidance'}]}],mio_portal_discovery_answers:[{set_id:'set',request_id:'r',client_answer:'Original client words',attorney_response:'PRIVATE attorney draft',version:2}],mio_portal_discovery_files:[]},calls=[]
 const db={
  from(table){
   let predicates=[],mode='select',payload,range
   const q={
    select(){return q},
    eq(k,v){predicates.push(r=>r[k]===v);return q},
    is(k,v){predicates.push(r=>(r[k]??null)===v);return q},
    in(k,v){predicates.push(r=>v.includes(r[k]));return q},
    order(){return q},maybeSingle(){q.one=true;return q},
    range(from,to){range=[from,to];return q},
    insert(v){mode='insert';payload=v;return q},update(v){mode='update';payload=v;return q},upsert(v){mode='upsert';payload=v;return q},
    then(resolve){
     let rows=tables[table]||[],matches=rows.filter(r=>predicates.every(p=>p(r)))
     if(mode==='insert'){rows.push(payload);tables[table]=rows}
     else if(mode==='update')matches.forEach(r=>Object.assign(r,payload))
     else if(mode==='upsert'){
      const existing=rows.find(r=>r.source_set_id===payload.source_set_id&&r.matter_id===payload.matter_id)
      if(existing)Object.assign(existing,payload);else rows.push(payload)
      tables[table]=rows
     }
     return Promise.resolve({data:q.one?matches[0]||null:range?matches.slice(range[0],range[1]+1):matches,error:null}).then(resolve)
    }
   }
   return q
  },
  rpc:async(name,args)=>{calls.push([name,args]);return {data:{request_id:'r',client_answer:args.p_answer,version:3,attorney_response:'PRIVATE'}}},
  storage:{
   from(bucket){
    calls.push(['bucket',bucket])
    return {
     createSignedUploadUrl:async path=>{calls.push(['upload',path]);return {data:{signedUrl:'https://storage.example/upload'}}},
     info:async()=>({data:{size:100}}),
     createSignedUrl:async(path,ttl)=>{calls.push(['download',path,ttl]);return {data:{signedUrl:'https://storage.example/private'}}},
     createSignedUrls:async(paths,ttl)=>{calls.push(['batch-download',paths,ttl]);return {data:paths.map((path,index)=>({path,signedUrl:'https://storage.example/file-'+index}))}}
    }
   }
  }
 }
 return {db,tables,calls}
}
test('portal projection includes optional requests and excludes attorney drafts and storage paths',async()=>{const f=fixture(),out=await discoveryList(f.db,matter);assert.equal(out.sets[0].requests[0].client_must_respond,false);assert.equal(out.sets[0].answers[0].client_answer,'Original client words');assert.doesNotMatch(JSON.stringify(out),/PRIVATE|source_user_id|attorney_response|"path"/);assert.match(JSON.stringify(out),/Optional guidance/)})
test('production manifests include every completed upload for the staff-selected set, including old storage names',async()=>{
 const f=fixture(),body={action:'staff_discovery_production_export',set_id:'set',include_files:true,include_answers:true}
 const upload=(id,props={})=>({id,set_id:'set',request_id:'r',filename:`${id}.pdf`,path:`matter/set/${id}/document.pdf`,size_bytes:100,status:'ready',...props})
 f.tables.mio_portal_discovery_files.push(
  ...Array.from({length:500},(_,i)=>upload(`f-${i}`)),
  upload('old',{request_id:'removed-request',path:'matter/set/old/Original filename.pdf'}),
  upload('pending',{status:'uploading'}),upload('canceled',{abandoned_at:'yesterday'}),upload('other',{set_id:'other-set'})
 )
 const manifest=await discoveryAction(f.db,matter,body,{staff:true})
 assert.equal(manifest.files.length,502)
 assert.equal(manifest.files.filter(file=>file.url).length,501)
 assert.equal(manifest.files.find(file=>file.id==='old').request_id,'removed-request')
 assert.deepEqual(f.calls.filter(([action])=>action==='batch-download').map(([,paths])=>paths.length),[500,1])
 assert.equal(manifest.files.find(file=>file.id==='pending').url,undefined)
 assert.equal(manifest.answers[0].client_answer,'Original client words')
 assert.doesNotMatch(JSON.stringify(manifest),/PRIVATE|attorney_comments|"path"|canceled|other-set/)
 await assert.rejects(discoveryAction(f.db,matter,body),e=>e.status===404)
 await assert.rejects(discoveryAction(f.db,{...matter,id:'other-matter'},body,{staff:true}),e=>e.status===404)
 const log=await discoveryAction(f.db,matter,{...body,include_files:false,include_answers:false},{staff:true})
 assert.equal(log.files.length,502)
 assert(log.files.every(file=>!file.url))
 assert.deepEqual(log.answers,[])
 f.tables.mio_portal_discovery_files[0].path='other-matter/set/f-0/document.pdf'
 await assert.rejects(discoveryAction(f.db,matter,body,{staff:true}),/invalid storage reference/i)
})
test('another client association cannot see released sets or save their answers',async()=>{const f=fixture();assert.deepEqual(await discoveryList(f.db,{...matter,client_id:'other'}),{sets:[]});await assert.rejects(discoveryAction(f.db,{...matter,client_id:'other'},{action:'discovery_save',set_id:'set',request_id:'r',version:2,answer:{client_answer:'bad'}}),e=>e.status===404);assert.equal(f.calls.length,0)})
test('client answer save whitelists fields and returns no attorney draft',async()=>{const f=fixture(),r=await discoveryAction(f.db,matter,{action:'discovery_save',set_id:'set',request_id:'r',version:2,answer:{client_answer:'Changed',attorney_response:'overwrite',needs_help:true}});assert.equal(r.answer.client_answer,'Changed');assert.equal(r.answer.attorney_response,undefined);assert.equal(f.calls[0][1].p_version,2);assert.equal(f.calls[0][1].p_help,true);assert.equal(f.calls[0][1].attorney_response,undefined)})
test('uploads are scoped to one request in the private bucket, with file limits',async()=>{const f=fixture();for(const props of [{filename:'script.html',size:100},{filename:'a.pdf',size:26214401},{filename:'a.pdf',size:0}])await assert.rejects(discoveryAction(f.db,matter,{action:'discovery_upload_begin',set_id:'set',request_id:'r',...props}));const result=await discoveryAction(f.db,matter,{action:'discovery_upload_begin',set_id:'set',request_id:'r',filename:'sample.pdf',size:100});assert.equal(result.content_type,'application/pdf');assert.equal(f.tables.mio_portal_discovery_files[0].status,'uploading');assert.match(f.tables.mio_portal_discovery_files[0].path,/^matter\/set\/.+\/document.pdf$/);assert(f.calls.some(c=>c[0]==='bucket'&&c[1]==='portal-discovery'))})
test('upload is not shown as ready until actual storage size is verified',async()=>{const f=fixture();f.tables.mio_portal_discovery_files.push({id:'f',set_id:'set',request_id:'r',path:'matter/set/f.pdf',filename:'f.pdf',size_bytes:101,status:'uploading'});await assert.rejects(discoveryAction(f.db,matter,{action:'discovery_upload_complete',set_id:'set',request_id:'r',file_id:'f'}),e=>e.status===409);assert.equal(f.tables.mio_portal_discovery_files[0].status,'uploading');f.tables.mio_portal_discovery_files[0].size_bytes=100;const r=await discoveryAction(f.db,matter,{action:'discovery_upload_complete',set_id:'set',request_id:'r',file_id:'f'});assert.equal(r.file.status,'ready');assert.equal(r.file.path,undefined)})
test('files cannot be downloaded through another request or before upload completion',async()=>{const f=fixture();f.tables.mio_portal_discovery_files.push({id:'f',set_id:'set',request_id:'r',path:'matter/set/f.pdf',status:'uploading'});await assert.rejects(discoveryAction(f.db,matter,{action:'discovery_download',set_id:'set',request_id:'r',file_id:'f'}),e=>e.status===409);f.tables.mio_portal_discovery_files[0].status='ready';f.tables.mio_portal_discovery_files[0].request_id='other';await assert.rejects(discoveryAction(f.db,matter,{action:'discovery_download',set_id:'set',request_id:'r',file_id:'f'}),e=>e.status===404);assert(!f.calls.some(c=>c[0]==='download'))})
test('attorney revision never rewrites the client answer',async()=>{const f=fixture();await discoveryAction(f.db,matter,{action:'staff_discovery_revision',set_id:'set',request_id:'r',attorney_response:'Attorney revision'},{staff:true});const a=f.tables.mio_portal_discovery_answers[0];assert.equal(a.client_answer,'Original client words');assert.equal(a.version,2);assert.equal(a.attorney_response,'Attorney revision')})
test('client view mutations are only enabled for the designated staff-owned test matter',()=>{for(const action of ['discovery_save','discovery_upload_begin','discovery_upload_complete']){assert.throws(()=>requireStaffClientAction(action,matter,{email:'ben@beveridgelawfirm.com'}),e=>e.status===403);assert.doesNotThrow(()=>requireStaffClientAction(action,{...matter,name:'Test - Ben Test Matter',case_type:'Test',notes:'MIO_CLIENT_PORTAL_TEST_V1',clients:{email:'ben@beveridgelawfirm.com'}},{email:'ben@beveridgelawfirm.com'}))}})
test('publication projects only client-facing fields and refuses cross-matter source data',async()=>{const f=fixture(),set={id:'native',matter_id:'other',title:'RFP',discovery_type:'production',requests:[{id:'r',request_text:'Text',private_notes:'secret',client_answer:'do not publish'}]};await assert.rejects(discoveryAction(f.db,matter,{action:'staff_discovery_publish',set},{staff:true,user:{id:'staff'}}));set.matter_id='matter';await discoveryAction(f.db,matter,{action:'staff_discovery_publish',set},{staff:true,user:{id:'staff'}});const saved=f.tables.mio_portal_discovery_sets[0];assert.equal(saved.requests[0].private_notes,undefined);assert.equal(saved.requests[0].client_answer,undefined)})

test('a repeated save with identical content is acknowledged after the first response was lost',async()=>{const f=fixture();Object.assign(f.tables.mio_portal_discovery_answers[0],{client_comments:'',rfp_status:'',needs_help:false});f.db.rpc=async()=>({error:{code:'PT409',message:'Version changed'}});const result=await discoveryAction(f.db,matter,{action:'discovery_save',set_id:'set',request_id:'r',version:1,answer:{client_answer:'Original client words'}});assert.equal(result.answer.version,2);assert.equal(result.answer.client_answer,'Original client words');assert.equal(result.answer.attorney_response,undefined)})
test('a stale different answer still gets a conflict and cannot overwrite another device',async()=>{const f=fixture();Object.assign(f.tables.mio_portal_discovery_answers[0],{client_comments:'',rfp_status:'',needs_help:false});f.db.rpc=async()=>({error:{code:'PT409',message:'Version changed'}});await assert.rejects(discoveryAction(f.db,matter,{action:'discovery_save',set_id:'set',request_id:'r',version:1,answer:{client_answer:'Stale laptop words'}}),e=>e.status===409);assert.equal(f.tables.mio_portal_discovery_answers[0].client_answer,'Original client words')})
test('unfinished uploads are returned for recovery and cancellation retains metadata without changing completed files',async()=>{const f=fixture();f.tables.mio_portal_discovery_files.push({id:'pending',set_id:'set',request_id:'r',filename:'Pending.pdf',status:'uploading',path:'private/pending.pdf'},{id:'ready',set_id:'set',request_id:'r',filename:'Complete.pdf',status:'ready',path:'private/complete.pdf'});const before=await discoveryList(f.db,matter);assert.equal(before.sets[0].files.length,2);await discoveryAction(f.db,matter,{action:'discovery_upload_cancel',set_id:'set',request_id:'r',file_id:'pending'});assert(f.tables.mio_portal_discovery_files[0].abandoned_at);const after=await discoveryList(f.db,matter);assert.equal(after.sets[0].files.length,1);assert.equal(after.sets[0].files[0].id,'ready');await assert.rejects(discoveryAction(f.db,matter,{action:'discovery_upload_cancel',set_id:'set',request_id:'r',file_id:'ready'}),e=>e.status===409)})
test('a concurrent cancellation cannot be falsely acknowledged as a completed upload',async()=>{const f=fixture();f.tables.mio_portal_discovery_files.push({id:'f',set_id:'set',request_id:'r',path:'matter/set/f.pdf',filename:'f.pdf',size_bytes:100,status:'uploading'});f.db.storage.from=()=>({info:async()=>{f.tables.mio_portal_discovery_files[0].abandoned_at='now';return {data:{size:100}}}});await assert.rejects(discoveryAction(f.db,matter,{action:'discovery_upload_complete',set_id:'set',request_id:'r',file_id:'f'}),e=>e.status===409);assert.equal(f.tables.mio_portal_discovery_files[0].status,'uploading')})
test('canceling an unfinished upload is idempotent after its first acknowledgment was lost',async()=>{const f=fixture();f.tables.mio_portal_discovery_files.push({id:'f',set_id:'set',request_id:'r',path:'matter/set/f.pdf',filename:'f.pdf',size_bytes:100,status:'uploading',abandoned_at:'already canceled'});const result=await discoveryAction(f.db,matter,{action:'discovery_upload_cancel',set_id:'set',request_id:'r',file_id:'f'});assert.equal(result.ok,true)})


test('named folder uploads preserve original names and renaming never moves or duplicates the object',async()=>{
 const f=fixture(),begin=await discoveryAction(f.db,matter,{action:'discovery_upload_begin',set_id:'set',request_id:'r',filename:'Tax return – 2025.pdf',original_filename:'scan.pdf',folder_name:'Tax returns',relative_path:'2025/scan.pdf',size:100}),stored=f.tables.mio_portal_discovery_files[0],path=stored.path
 assert.match(path,/\/document\.pdf$/);assert.doesNotMatch(path,/Tax return|–/)
 assert.equal(stored.original_filename,'scan.pdf');assert.equal(stored.folder_name,'Tax returns')
 await discoveryAction(f.db,matter,{action:'discovery_upload_complete',set_id:'set',request_id:'r',file_id:begin.file_id})
 const renamed=await discoveryAction(f.db,matter,{action:'discovery_rename_file',set_id:'set',request_id:'r',file_id:begin.file_id,filename:'Amended tax return – 2025',expected_filename:'Tax return – 2025.pdf'})
 assert.equal(renamed.file.filename,'Amended tax return – 2025.pdf');assert.equal(renamed.file.original_filename,'scan.pdf');assert.equal(renamed.file.path,undefined);assert.equal(stored.path,path);assert.equal(f.tables.mio_portal_discovery_files.length,1)
 const download=await discoveryAction(f.db,matter,{action:'discovery_download',set_id:'set',request_id:'r',file_id:begin.file_id});assert.equal(new URL(download.url).searchParams.get('download'),renamed.file.filename)
 await assert.rejects(discoveryAction(f.db,matter,{action:'discovery_rename_file',set_id:'set',request_id:'r',file_id:begin.file_id,filename:'Stale name',expected_filename:'Tax return – 2025.pdf'}),e=>e.status===409)
 await assert.rejects(discoveryAction(f.db,{...matter,client_id:'other'},{action:'discovery_rename_file',set_id:'set',request_id:'r',file_id:begin.file_id,filename:'Bad',expected_filename:stored.filename}),e=>e.status===404)
})
test('names and folder paths cannot change file types or escape their upload scope',async()=>{
 for(const props of [{filename:'Tax return.pdf',original_filename:'script.html'},{filename:'Tax return.pdf',original_filename:'scan.pdf',folder_name:'../private'},{filename:'Tax return.pdf',original_filename:'scan.pdf',relative_path:'../scan.pdf'}]){const f=fixture();await assert.rejects(discoveryAction(f.db,matter,{action:'discovery_upload_begin',set_id:'set',request_id:'r',size:100,...props}));assert.equal(f.tables.mio_portal_discovery_files.length,0)}
})

test('prior upload IDs round-trip with the answer and must belong to another request in this release',async()=>{
 const {db,tables}=fixture()
 tables.mio_portal_discovery_sets[0].requests.push({id:'original',request_number:'2'})
 const file={id:'file',set_id:'set',request_id:'original',filename:'Test.pdf',status:'ready'}
 tables.mio_portal_discovery_files.push(file)
 db.rpc=async(_,args)=>({data:{request_id:'r',rfp_status:args.p_status,client_answer:args.p_answer,version:3}})
 const answer={rfp_status:'The requested items were attached to a prior response',prior_file_ids:['file'],client_answer:'Notes'}
 const save=()=>discoveryAction(db,matter,{action:'discovery_save',set_id:'set',request_id:'r',version:2,answer})
 const saved=await save()
 assert.deepEqual(saved.answer.prior_file_ids,['file'])
 assert.equal(saved.answer.rfp_status,answer.rfp_status)
 assert.equal(saved.answer.client_answer,'Notes')
 for(const patch of [{set_id:'other'},{status:'uploading'},{abandoned_at:'yesterday'},{request_id:'r'},{request_id:'removed'}]){
  tables.mio_portal_discovery_files=[{...file,...patch}]
  await assert.rejects(save(),/Choose confirmed/)
 }
})
