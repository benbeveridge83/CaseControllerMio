import {unpackAnswer,storedStatus} from './priorProduction.js'
import {discoverySources,originalDiscoveryDownload,discoveryReviewAction} from './discoveryReview.js'
import {randomUUID} from 'node:crypto'
import {clean,emailKey,fail} from './security.js'
import {descriptiveFilename,descriptiveFolder,safeRelativePath,fileExtension} from '../../src/portal/discoveryFileNames.js'
const data=async q=>{const r=await q;if(r.error){if(r.error.code==='PT409')r.error.status=409;throw r.error}return r.data}
const TYPES=new Set(['production','interrogatories','disclosures','admissions'])
const MIME={pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',heic:'image/heic',heif:'image/heif',txt:'text/plain',csv:'text/csv',zip:'application/zip',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}
const fileForClient=f=>({id:f.id,request_id:f.request_id,filename:f.filename,original_filename:f.original_filename||f.filename,folder_name:f.folder_name||'',relative_path:f.relative_path||'',size_bytes:f.size_bytes,status:f.status})
const answerForClient=a=>a?unpackAnswer({request_id:a.request_id,client_answer:a.client_answer,client_comments:a.client_comments,rfp_status:a.rfp_status,needs_help:a.needs_help,version:a.version,updated_at:a.updated_at}):null
export function requestForPortal(r,i){return {id:clean(r.id),request_number:clean(r.request_number)||String(i+1),request_text:String(r.request_text||''),client_must_respond:r.client_must_respond!==false,attorney_comments:String(r.attorney_comments||'')}}
export async function discoveryList(db,m,{staff=false}={}){
 let query=db.from('mio_portal_discovery_sets').select('*').eq('matter_id',m.id).is('revoked_at',null).order('published_at')
 if(!staff)query=query.eq('client_id',m.client_id).eq('recipient_email',emailKey(m.clients?.email))
 const sets=await data(query),ids=(sets||[]).map(s=>s.id)
 if(!ids.length)return {sets:[]}
 const [answers,files,sources]=await Promise.all([data(db.from('mio_portal_discovery_answers').select('*').in('set_id',ids)),data(db.from('mio_portal_discovery_files').select('id,set_id,request_id,filename,original_filename,folder_name,relative_path,size_bytes,status').in('set_id',ids).is('abandoned_at',null).in('status',['ready','uploading'])),discoverySources(db,ids)])
 return {sets:sets.map(s=>({id:s.id,source_set_id:staff?s.source_set_id:undefined,title:s.title,discovery_type:s.discovery_type,client_instructions:s.client_instructions,client_response_due:s.client_response_due,updated_at:s.updated_at,source_document_id:staff?s.source_document_id:undefined,source_document:(()=>{const doc=sources.find(row=>row.set_id===s.id)?.document;return doc?{id:doc.id,filename:doc.filename||'Original requests',size_bytes:doc.size_bytes}:null})(),requests:(s.requests||[]).map(requestForPortal),answers:(answers||[]).filter(a=>a.set_id===s.id).map(a=>staff?unpackAnswer(a):answerForClient(a)),files:(files||[]).filter(f=>f.set_id===s.id)}))}
}
async function selectedSet(db,m,b,{staff=false}={}){
 const s=await data(db.from('mio_portal_discovery_sets').select('*').eq('id',b.set_id).eq('matter_id',m.id).is('revoked_at',null).maybeSingle())
 if(!s||(!staff&&(s.client_id!==m.client_id||s.recipient_email!==emailKey(m.clients?.email))))fail('Discovery set unavailable for this matter.',404)
 return s
}
export async function discoveryAction(db,m,b,{staff=false,user,analyze}={}){
 const action=b.action
 if(action==='discovery_list'||action==='staff_discovery_list')return discoveryList(db,m,{staff})
 if(action==='staff_discovery_publish'&&staff){
  const source=b.set;if(!source||source.matter_id!==m.id||!clean(source.id)||!TYPES.has(source.discovery_type)||!Array.isArray(source.requests)||!source.requests.length||source.requests.length>300)fail('Select a prepared discovery set for this matter.')
  const requests=source.requests.map(requestForPortal)
  if(requests.some(r=>!r.id||!r.request_text)||new Set(requests.map(r=>r.id)).size!==requests.length)fail('Every request must have unique identification and text.')
  const existing=await data(db.from('mio_portal_discovery_sets').select('id,client_id,recipient_email,source_user_id').eq('matter_id',m.id).eq('source_set_id',source.id).maybeSingle())
  if(existing&&(existing.client_id!==m.client_id||existing.recipient_email!==emailKey(m.clients?.email)))fail('Client association changed. Review the existing assignment before releasing to another client.',409)
  const values={matter_id:m.id,client_id:m.client_id,recipient_email:emailKey(m.clients?.email),source_user_id:existing?.source_user_id||user.id,source_document_id:clean(source.document_id||source.source_document_id)||null,source_set_id:source.id,title:clean(source.title)||'Discovery responses',discovery_type:source.discovery_type,client_instructions:String(source.client_instructions||''),client_response_due:source.client_response_due||null,requests,updated_at:new Date().toISOString(),revoked_at:null}
  await data(db.from('mio_portal_discovery_sets').upsert(values,{onConflict:'matter_id,source_set_id'}));return {ok:true}
 }
 const s=await selectedSet(db,m,b,{staff})
 if(action==='discovery_source_download'||action==='staff_discovery_source_download'&&staff)return originalDiscoveryDownload(db,s)
 if(action==='staff_discovery_production_export'&&staff){
  if(s.discovery_type!=='production')fail('Select a request for production set.',400)
  const files=[],pageSize=500
  for(let offset=0;;offset+=pageSize){
   const page=await data(db.from('mio_portal_discovery_files').select('id,request_id,filename,size_bytes,status,path').eq('set_id',s.id).is('abandoned_at',null).in('status',['ready','uploading']).order('created_at').order('id').range(offset,offset+pageSize-1))
   files.push(...page)
   if(page.length<pageSize)break
  }
  const urls=new Map()
  if(b.include_files===true){
   const ready=files.filter(file=>file.status==='ready')
   for(let offset=0;offset<ready.length;offset+=pageSize){
    const batch=ready.slice(offset,offset+pageSize)
    for(const file of batch){
     const [matterId,setId,fileId,name,...extra]=String(file.path||'').split('/')
     if(matterId!==m.id||setId!==s.id||fileId!==file.id||!name||name==='.'||name==='..'||extra.length)fail('An uploaded file has an invalid storage reference.',409)
    }
    const links=await data(db.storage.from('portal-discovery').createSignedUrls(batch.map(file=>file.path),1800))
    for(const link of links)if(!link.error&&link.signedUrl)urls.set(link.path,link.signedUrl)
    if(batch.some(file=>!urls.has(file.path)))fail('Mio could not open every uploaded file. Retry to create the complete ZIP.',409)
   }
  }
  const answers=b.include_answers===true?(await data(db.from('mio_portal_discovery_answers').select('request_id,client_answer,rfp_status').eq('set_id',s.id))).map(({request_id,client_answer,rfp_status})=>({request_id,client_answer,rfp_status})).map(unpackAnswer):[]
  return {title:s.title,requests:s.requests.map(({id,request_number,request_text})=>({id,request_number,request_text})),answers,files:files.map(({path,id,request_id,filename,size_bytes,status})=>({id,request_id,filename,size_bytes,status,url:urls.get(path)}))}
 }
 if(staff&&['staff_discovery_workspace','staff_discovery_review_save','staff_discovery_analyze','staff_discovery_assemble','staff_discovery_draft_download'].includes(action))return discoveryReviewAction(db,m,s,b,{user,analyze})
 const r=(s.requests||[]).find(r=>r.id===b.request_id)
 if(!r)fail('Discovery request unavailable.',404)
 if(action==='staff_discovery_revision'&&staff){
  if(String(b.attorney_response||'').length>50000)fail('Revision is too long.')
  // Never rewrite the client's answer when saving the attorney's draft.
  const existing=await data(db.from('mio_portal_discovery_answers').select('request_id').eq('set_id',s.id).eq('request_id',r.id).maybeSingle())
  if(!existing){const result=await db.from('mio_portal_discovery_answers').insert({set_id:s.id,request_id:r.id});if(result.error&&result.error.code!=='23505')throw result.error}
  await data(db.from('mio_portal_discovery_answers').update({attorney_response:String(b.attorney_response||'')}).eq('set_id',s.id).eq('request_id',r.id));return {ok:true}
 }
 if(action==='discovery_save'){
  const v=b.answer||{};for(const k of ['client_answer','client_comments','rfp_status'])if(typeof (v[k]??'')!=='string'||String(v[k]||'').length>50000)fail('Answer is too long.')
  if(!Number.isInteger(b.version)||b.version<0)fail('Refresh the saved answer before editing.')
  const status=await storedStatus(db,s,r,v)
  let saved
  try{saved=await data(db.rpc('mio_portal_discovery_save_answer',{p_set:s.id,p_request:r.id,p_version:b.version,p_answer:v.client_answer||'',p_comments:v.client_comments||'',p_status:status,p_help:!!v.needs_help}))}
  catch(error){
   if(error.code!=='PT409'&&error.status!==409)throw error
   // A response can be lost after the transaction commits. Confirm an identical
   // retry instead of trapping a successfully saved answer in a conflict loop.
   const current=await data(db.from('mio_portal_discovery_answers').select('*').eq('set_id',s.id).eq('request_id',r.id).maybeSingle())
   if(!current||current.client_answer!==(v.client_answer||'')||current.client_comments!==(v.client_comments||'')||current.rfp_status!==status||current.needs_help!==!!v.needs_help)throw error
   saved=current
  }
  return {answer:answerForClient(Array.isArray(saved)?saved[0]:saved)}
 }
 if(action==='discovery_upload_begin'){
  if(s.discovery_type!=='production')fail('Upload documents under a production request.')
  const filename=clean(b.filename).replace(/[\x00-\x1f/\\]/g,'_').slice(0,180),extension=filename.split('.').pop().toLowerCase(),contentType=MIME[extension]
  if(!contentType||!Number.isInteger(b.size)||b.size<1||b.size>26214400)fail('Use a supported document or image up to 25 MB.')
  const original=clean(b.original_filename||filename).replace(/[\x00-\x1f/\\]/g,'_').slice(0,180)
  if(fileExtension(original).toLowerCase()!==fileExtension(filename).toLowerCase())fail('Keep the original file extension.')
  const displayName=descriptiveFilename(filename,original),folder=b.folder_name?descriptiveFolder(b.folder_name):'',relative=b.relative_path?safeRelativePath(b.relative_path):''
  const id=randomUUID(),path=m.id+'/'+s.id+'/'+id+'/document.'+extension
  await data(db.from('mio_portal_discovery_files').insert({id,set_id:s.id,request_id:r.id,path,filename:displayName,original_filename:original,folder_name:folder,relative_path:relative,content_type:contentType,size_bytes:b.size,status:'uploading'}))
  const signed=await data(db.storage.from('portal-discovery').createSignedUploadUrl(path))
  return {file_id:id,url:signed.signedUrl,content_type:contentType}
 }
 if(['discovery_upload_complete','discovery_upload_cancel','discovery_download','discovery_rename_file','staff_discovery_file_download'].includes(action)){
  const f=await data(db.from('mio_portal_discovery_files').select('*').eq('id',b.file_id).eq('set_id',s.id).eq('request_id',r.id).maybeSingle());if(!f||f.abandoned_at&&action!=='discovery_upload_cancel')fail('File unavailable.',404)
  if(action==='discovery_upload_cancel'){
   if(f.abandoned_at)return {ok:true}
   if(f.status==='ready')fail('This file is already uploaded. Refresh the portal to see it.',409)
   const canceled=await data(db.from('mio_portal_discovery_files').update({abandoned_at:new Date().toISOString()}).eq('id',f.id).eq('status','uploading').is('abandoned_at',null).select('id').maybeSingle())
   if(!canceled)fail('The upload changed in another window. Refresh before canceling.',409)
   return {ok:true}
  }
  if(action==='discovery_upload_complete'){
   if(f.status!=='ready'){
    const info=await data(db.storage.from('portal-discovery').info(f.path)),size=Number(info.size??info.metadata?.size)
    if(size!==Number(f.size_bytes))fail('Upload did not finish. Try uploading the file again.',409)
    const completed=await data(db.from('mio_portal_discovery_files').update({status:'ready'}).eq('id',f.id).eq('status','uploading').is('abandoned_at',null).select('id').maybeSingle())
    if(!completed)fail('The upload changed in another window. Refresh to confirm its status.',409)
   }
   return {file:fileForClient({...f,status:'ready'})}
  }
  if(f.status!=='ready')fail('File upload is not complete.',409)
  if(action==='discovery_rename_file'){
   const original=f.original_filename||f.filename,filename=descriptiveFilename(b.filename,original)
   if(b.expected_filename!==f.filename&&filename!==f.filename)fail('This file was renamed in another window. Refresh before renaming it.',409)
   const updated=await data(db.from('mio_portal_discovery_files').update({filename,original_filename:original}).eq('id',f.id).eq('filename',f.filename).eq('status','ready').is('abandoned_at',null).select('*').maybeSingle())
   if(!updated)fail('The file changed. Refresh before renaming it.',409)
   return {file:fileForClient(updated)}
  }
  const signed=await data(db.storage.from('portal-discovery').createSignedUrl(f.path,300)),url=new URL(signed.signedUrl);url.searchParams.set('download',f.filename);return {url:url.toString()}
 }
 fail('Unsupported discovery action.')
}
