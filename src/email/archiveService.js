import { ARCHIVE_BUCKET, archiveIdentity, digest, validatedRoot } from './archiveModel.js'
import { makeArchivePdf } from './archivePdf.js'
const enc = encodeURIComponent
const pathEncode = path => path.split('/').map(enc).join('/')
function must(result) { if(result.error) throw result.error; return result.data }
async function optionalGraph(graph,path) { try {return await graph(path)} catch(error) {if(/^Graph 404:/.test(error.message)) return null; throw error} }
async function childFolder(graph,driveId,parentId,name) {
  const base=`/drives/${enc(driveId)}/items/${enc(parentId)}`
  const existing=await optionalGraph(graph,`${base}:/${enc(name)}`)
  if(existing) {if(!existing.folder) throw new Error(`A file already uses the folder name ${name}.`);return existing}
  try {return await graph(`${base}/children`,{method:'POST',body:JSON.stringify({name,folder:{},'@microsoft.graph.conflictBehavior':'fail'})})}
  catch(error) {if(!/^Graph 409:/.test(error.message)) throw error;const found=await graph(`${base}:/${enc(name)}`);if(!found.folder) throw error;return found}
}
export function createArchiveService({db,userId,graph,readGraphFile,registerDocument,fontBytes}) {
  const table=()=>db.from('mio_email_archives')
  async function update(id,token,values) {
    const rows=must(await table().update(values).eq('id',id).eq('user_id',userId).eq('lease_token',token).select('*'))
    if(!rows?.length) throw new Error('The archive save lock expired. Retry to verify the saved copies.'); return rows[0]
  }
  async function save(message,matter,rootPath) {
    // Read authoritative full content, never a dashboard preview or an unsent draft.
    const base=`/users/${enc(message.accountEmail)}/messages/${enc(message.id)}`
    const raw=await graph(`${base}?$select=id,subject,from,toRecipients,ccRecipients,body,sentDateTime,receivedDateTime,internetMessageId,internetMessageHeaders,conversationId,isDraft,hasAttachments`)
    const identity=await archiveIdentity(raw,message.accountEmail), token=crypto.randomUUID()
    if (message.archiveThreadFolder) identity.threadFolder = message.archiveThreadFolder
    const root=validatedRoot(rootPath)
    const initial={...identity,rootPath:root,matterName:matter.name,clientName:message.archiveClientName || '',matterId:String(matter.id)}
    let record=must(await db.rpc('claim_email_archive',{p_matter_id:String(matter.id),p_snapshot_key:identity.snapshotKey,p_payload:initial,p_token:token}))
    if(Array.isArray(record)) record=record[0]
    if(record.status==='ready') {
      const p=record.payload
      const cloud=await readGraphFile(`/drives/${enc(p.driveId)}/items/${enc(p.oneDriveId)}/content`)
      const local=must(await db.storage.from(ARCHIVE_BUCKET).download(p.storagePath))
      if(await digest(cloud)!==p.pdfHash || await digest(await local.arrayBuffer())!==p.pdfHash) throw new Error('A saved PDF has changed or is unavailable. The existing copies were preserved for review.')
      await registerDocument(record);return {record,alreadySaved:true}
    }
    try {
      // Once reserved, destination remains stable on retry even if the dialog changes.
      let payload={...record.payload}
      let attachments=[],next=raw.hasAttachments ? `${base}/attachments?$select=name,size,isInline&$top=100` : ''
      while(next) {
        if(attachments.length>=1000) throw new Error('Too many attachments to list completely.')
        const page=await graph(next);attachments.push(...(page.value || []).map(a=>`${a.name} (${a.size || 0} bytes)`));next=page['@odata.nextLink'] || ''
        if(next && !next.startsWith('https://graph.microsoft.com/v1.0/')) throw new Error('Invalid attachment continuation page.')
      }
      const {bytes,hash}=await makeArchivePdf(raw,payload,attachments,await fontBytes())
      if(payload.pdfHash && payload.pdfHash!==hash) throw new Error('The regenerated PDF differs from this save attempt. The saved copy was preserved for review.')
      payload={...payload,pdfHash:hash,attachmentNames:attachments}
      record=await update(record.id,token,{payload})
      const folder=await graph(`/me/drive/root:/${pathEncode(payload.rootPath)}`)
      if(!folder.folder || !folder.id || !folder.parentReference?.driveId) throw new Error('Choose an existing OneDrive matter folder. It will not be created automatically.')
      const driveId=folder.parentReference.driveId
      const emails=await childFolder(graph,driveId,folder.id,'Emails')
      const chain=await childFolder(graph,driveId,emails.id,payload.threadFolder)
      if(`${payload.rootPath}/Emails/${payload.threadFolder}/${payload.fileName}`.length>390) throw new Error('This OneDrive path is too long. Choose a shorter existing matter folder path.')
      const fileBase=`/drives/${enc(driveId)}/items/${enc(chain.id)}:/${enc(payload.fileName)}`
      let item=await optionalGraph(graph,fileBase)
      if(!item) {
        try {item=await graph(`${fileBase}:/content?@microsoft.graph.conflictBehavior=fail`,{method:'PUT',headers:{'Content-Type':'application/pdf'},body:new Blob([bytes],{type:'application/pdf'})})}
        catch(error) {if(!/^Graph 409:/.test(error.message)) throw error; item=await graph(fileBase)}
      }
      if(item.size!==bytes.length || item.parentReference?.id!==chain.id) throw new Error('OneDrive did not confirm the expected PDF. No existing file was overwritten.')
      const remoteBytes=await readGraphFile(`/drives/${enc(driveId)}/items/${enc(item.id)}/content`)
      if(await digest(remoteBytes)!==hash) throw new Error('The OneDrive file content differs. It was preserved; no overwrite was attempted.')
      payload={...payload,oneDriveId:item.id,driveId,oneDriveUrl:item.webUrl,oneDrivePath:`${payload.rootPath}/Emails/${payload.threadFolder}/${payload.fileName}`}
      record=await update(record.id,token,{payload})
      const storagePath=`${userId}/${matter.id}/${record.id}.pdf`
      const bucket=db.storage.from(ARCHIVE_BUCKET)
      const existing=await bucket.download(storagePath)
      if(existing.data) {if(await digest(await existing.data.arrayBuffer())!==hash) throw new Error('The Mio PDF differs from this archive. Its existing copy was preserved.')}
      else {
        const result=await bucket.upload(storagePath,new Blob([bytes],{type:'application/pdf'}),{contentType:'application/pdf',upsert:false})
        if(result.error) {const check=must(await bucket.download(storagePath));if(await digest(await check.arrayBuffer())!==hash) throw result.error}
      }
      const verified=must(await bucket.download(storagePath))
      if(await digest(await verified.arrayBuffer())!==hash) throw new Error('Could not verify the PDF saved in Mio.')
      payload={...payload,storagePath,storageBucket:ARCHIVE_BUCKET,savedAt:new Date().toISOString()}
      // Register in the client's document catalog before marking this save complete.
      const completed={...record,payload,status:'ready'}
      await registerDocument(completed)
      record=await update(record.id,token,{payload,status:'ready',lease_token:null,lease_until:null,updated_at:new Date().toISOString()})
      return {record,alreadySaved:false}
    } catch(error) {
      await table().update({lease_token:null,lease_until:null}).eq('id',record.id).eq('user_id',userId).eq('lease_token',token)
      throw error
    }
  }
  async function saveConversation(message,matter,rootPath) {
    const account = String(message.accountEmail || '').trim().toLowerCase()
    if (!account || !message.id) throw new Error('Choose a source email before saving its conversation.')
    const base = `/users/${enc(account)}/messages`
    let conversationId = message.conversationId
    if (!conversationId) {
      const original = await graph(`${base}/${enc(message.id)}?$select=id,conversationId`)
      conversationId = original.conversationId
    }
    if (!conversationId) throw new Error('Outlook did not provide a conversation ID. Save this email manually.')
    const filter = enc(`conversationId eq '${conversationId.replaceAll("'", "''")}'`)
    let next = `${base}?$filter=${filter}&$select=id,isDraft,conversationId,receivedDateTime,sentDateTime,internetMessageId&$top=50`
    const seenPages = new Set(), found = new Map()
    while (next) {
      if (seenPages.size >= 20 || seenPages.has(next)) throw new Error('Could not retrieve the complete email conversation.')
      if (next.startsWith('http') && !next.startsWith('https://graph.microsoft.com/v1.0/')) throw new Error('Invalid conversation continuation page.')
      seenPages.add(next)
      const page = await graph(next)
      for (const item of page.value || []) if (item.id && !item.isDraft) found.set(item.id, item)
      next = page['@odata.nextLink'] || ''
    }
    if (!found.size) throw new Error('No sent or received messages were found in this conversation.')
    const ordered = [...found.values()].sort((a,b) => String(a.sentDateTime || a.receivedDateTime || '').localeCompare(String(b.sentDateTime || b.receivedDateTime || '')))
    const previous = (await list()).find(row => row.matter_id === String(matter.id) && row.payload.accountEmail === account && row.payload.conversationId === conversationId)
    let threadFolder = previous?.payload.threadFolder || ''
    const results = []
    for (const item of ordered) {
      const result = await save({ ...message, id: item.id, accountEmail: account, conversationId, archiveThreadFolder: threadFolder }, matter,rootPath)
      threadFolder ||= result.record.payload.threadFolder
      results.push(result)
    }
    return { count: results.length, saved: results.filter(result => !result.alreadySaved).length, results }
  }
  async function list() {
    const result=[]
    for(let offset=0;;offset+=500) {
      const page=must(await table().select('*').eq('user_id',userId).eq('status','ready').order('created_at',{ascending:false}).order('id').range(offset,offset+499)) || []
      result.push(...page);if(page.length<500)return result
    }
  }
  async function open(record) {
    const blob=must(await db.storage.from(ARCHIVE_BUCKET).download(record.payload.storagePath))
    const url=URL.createObjectURL(blob), link=document.createElement('a');link.href=url;link.download=record.payload.fileName;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000)
  }
  return {save,saveConversation,list,open}
}
