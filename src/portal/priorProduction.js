export const PRIOR_STATUS='The requested items were attached to a prior response'

// Resolve by upload ID, never filename. Clients may answer requests out of order.
export function priorOptions(set,requestId){
 const sources=new Map(set.requests.map((r,i)=>[r.id,r.request_number||String(i+1)]))
 return set.files.filter(f=>f.status==='ready'&&!f.abandoned_at&&f.request_id!==requestId&&sources.has(f.request_id))
  .map(f=>({...f,sourceNumber:sources.get(f.request_id)}))
  .sort((a,b)=>String(a.sourceNumber).localeCompare(String(b.sourceNumber),undefined,{numeric:true})||a.filename.localeCompare(b.filename))
}

export function priorFiles(set,answer){
 if(answer?.rfp_status!==PRIOR_STATUS||!answer.prior_file_ids?.length)return []
 const selected=new Set(answer.prior_file_ids)
 const files=priorOptions(set,answer.request_id).filter(f=>selected.has(f.id))
 if(files.length!==selected.size)throw new Error('A referenced upload is unavailable. Review the prior documents for this request before exporting.')
 return files
}

export function priorText(files){
 return files.map(f=>'Previously provided in response to Request No. '+f.sourceNumber+' — '+f.filename+
  (f.bates?' (Bates '+(f.bates.start===f.bates.end?f.bates.start:f.bates.start+' through '+f.bates.end)+')':'')+'.').join('\n')
}
