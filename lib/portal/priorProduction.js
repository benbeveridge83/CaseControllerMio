import {PRIOR_STATUS,priorFiles} from '../../src/portal/priorProduction.js'
import {fail} from './security.js'

// Use the versioned answer RPC's text status as a tagged union. This commits
// the selection and explanation together and keeps old plain statuses valid.
const prefix='mio:prior-files:v1:'
export function unpackAnswer(row){
 if(!row?.rfp_status?.startsWith(prefix))return row
 return {...row,rfp_status:PRIOR_STATUS,prior_file_ids:JSON.parse(row.rfp_status.slice(prefix.length))}
}
export async function storedStatus(db,set,request,answer){
 const ids=answer.prior_file_ids??[]
 if(!Array.isArray(ids)||answer.rfp_status?.startsWith(prefix))fail('Invalid prior document selection.')
 if(!ids.length)return answer.rfp_status||''
 const status=prefix+JSON.stringify(ids)
 if(set.discovery_type!=='production'||answer.rfp_status!==PRIOR_STATUS||status.length>50000||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!id))
  fail('Invalid prior document selection.')
 const files=[]
 for(let i=0;i<ids.length;i+=100){
  const result=await db.from('mio_portal_discovery_files').select('id,request_id,filename,status').eq('set_id',set.id).eq('status','ready').is('abandoned_at',null).in('id',ids.slice(i,i+100))
  if(result.error)throw result.error
  files.push(...result.data)
 }
 try{priorFiles({...set,files},{...answer,request_id:request.id})}
 catch{fail('Choose confirmed uploads from other requests in this set.')}
 return status
}
