import { clientFor, isOpenEmailMatter, matterDisplayName, matterContactEmails } from '../../lib/email/matching.js'
export const assignmentKey = message => `${String(message.accountEmail || '').toLowerCase()}::${message.internetMessageId ? `mid:${message.internetMessageId.trim().toLowerCase()}` : `id:${message.id}`}`
export function clientMatterOptions(matters) {
 return matters.filter(isOpenEmailMatter).map(matter=>{
  const client=clientFor(matter),name=[client.last_name,client.first_name].filter(Boolean).join(', ') || matter.client_name || 'Client not linked'
  return {value:String(matter.id),label:`${name} — ${matterDisplayName(matter)}${matter.cause_number?` · ${matter.cause_number}`:''}`,matter}
 }).sort((a,b)=>a.label.localeCompare(b.label,undefined,{sensitivity:'base',numeric:true})||a.value.localeCompare(b.value))
}
export function effectiveMatches(message,detected,assignment,matters,attorneys=[]) {
 if(assignment?.matter_mode!=='manual')return detected
 const matter=matters.find(m=>String(m.id)===String(assignment.matter_id) && isOpenEmailMatter(m))
 if(!matter)return []
 const client=clientFor(matter)
 return [{matterId:String(matter.id),matterName:matterDisplayName(matter),clientName:[client.first_name,client.last_name].filter(Boolean).join(' ')||matter.client_name||'Client not linked',causeNumber:matter.cause_number||'',clientId:String(matter.client_id||client.id||''),contactNames:matterContactEmails(matter,attorneys).map(c=>c.name).filter(Boolean),manual:true}]
}
export function sharedSenderOptions({matter,parties=[],people=[],attorneys=[]}) {
 if(!matter)return []
 const result=[],seen=new Map(),id=String(matter.id),extra=matter.extra_info || {}
 function add(value){if(!value.name&&!value.email)return;const key=value.email?`email:${value.email.toLowerCase()}`:`name:${value.name.toLowerCase()}:${value.kind}`;const prior=seen.get(key);if(prior){prior.aliases.push(value.value);return}const row={...value,aliases:[],label:`${value.name||value.email} — ${value.role||value.kind}${value.email?` · ${value.email}`:''}`};seen.set(key,row);result.push(row)}
 const client=clientFor(matter)
 add({value:`client:${client.id||matter.client_id||id}`,name:[client.first_name,client.last_name].filter(Boolean).join(' '),email:client.email||'',kind:'client',role:'Client'})
 for(const party of parties){
  add({value:`party:${party.id}`,name:party.name||'',email:party.email||'',kind:party.source==='client'?'client':party.source==='opposing'?'opposing_party':'party',role:party.role||'Party'})
  const attorney=attorneys.find(a=>String(a.id)===String(party.attorney_directory_id||party.attorney_id||'')) || {}
  if(party.attorney_name||party.attorney_email||attorney.name||attorney.email)add({value:attorney.id?`attorney:${attorney.id}`:`party-counsel:${party.id}`,name:party.attorney_name||attorney.name||'',email:party.attorney_email||attorney.email||'',kind:party.source==='opposing'?'opposing_counsel':'attorney',role:`Attorney for ${party.name||party.role||'party'}`})
 }
 for(const person of people.filter(p=>String(p.matter_id)===id))add({value:`person:${person.id}`,name:person.name||'',email:person.email||'',kind:'person',role:person.role||person.title||'Person'})
 for(const group of ['court_people','third_parties','prior_counsel','co_counsel'])for(const [index,p] of (extra[group]||[]).entries())add({value:`${group}:${p.id||encodeURIComponent(`${p.name||''}|${p.email||''}`)}`,name:p.name||'',email:p.email||'',kind:group==='court_people'?'court':'person',role:p.title||group.replaceAll('_',' ')})
 return result.sort((a,b)=>a.label.localeCompare(b.label))
}
export function selectedSender(message,options,assignment) {
 if(assignment?.sender_mode==='manual')return options.find(p=>p.value===assignment.sender_ref||p.aliases.includes(assignment.sender_ref)) || null
 const matched=options.filter(p=>p.email && p.email.toLowerCase()===String(message.from||'').toLowerCase())
 return matched.length===1?matched[0]:null
}
