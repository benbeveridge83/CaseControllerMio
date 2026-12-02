import React,{useEffect,useRef,useState} from 'react'
import {mioCloudStore,mioStorage} from './mioCloudRuntime.js'
import {PNC_DEFAULTS,DEFAULT_INTAKES,pncStage,readyToClient,retainerAmountLocked,templateText,emailOK,zonedDateTime,feeAgreementCustomFields,humanizeFieldName,emailHistory} from './mioPncModel.js'
import './mioPnc.css'
import {FeeAgreementPdfMapper} from './FeeAgreementPdfMapper.jsx'
import {FeeAgreementPdfPreview} from './FeeAgreementPdfPreview.jsx'
const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(n||0))
const label=s=>String(s||'not_sent').replaceAll('_',' ')
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const settingKey='caseMioPncSettingsV313'
const settings=()=>{try{const saved=JSON.parse(mioStorage.getItem(settingKey)||'{}')||{};if(typeof saved.consultation_body==='string'&&saved.consultation_body.includes('{{location}}')&&!saved.consultation_body.includes('{{meeting_line}}'))saved.consultation_body=PNC_DEFAULTS.consultation_body;return {...PNC_DEFAULTS,intakes:DEFAULT_INTAKES,...saved}}catch{return {...PNC_DEFAULTS,intakes:DEFAULT_INTAKES}}}
export function useMioPnc({session,enabled,matters,clients,refreshMatters,refreshClients,graphFetch,ensureEmailAccess,emailAccount,supabase,onCalendarSaved,onFinanceRefresh,intakeTemplates=[]}){
 const [rows,setRows]=useState({}),[modal,setModal]=useState(null),[error,setError]=useState(''),[defaults,setDefaults]=useState(settings),[loading,setLoading]=useState(false)
 const [emailConnection,setEmailConnection]=useState({status:'idle',error:''})
 const emailPreflight=useRef(null)
 const latest=useRef();latest.current={session,matters,clients,refreshMatters,refreshClients,graphFetch,ensureEmailAccess,emailAccount,supabase,onCalendarSaved,onFinanceRefresh,rows,modal}
 async function ensureEmailReady({interactive=false,matterId=latest.current.modal?.id,mode=latest.current.modal?.mode||'agreement'}={}){
  if(emailPreflight.current)return emailPreflight.current
  if(interactive&&matterId){try{sessionStorage.setItem('mio-pnc-email-return',JSON.stringify({owner:latest.current.session?.user?.id,id:matterId,mode,at:Date.now()}))}catch{}}
  setEmailConnection({status:'connecting',error:''})
  const task=(async()=>{
   try{
    if(!latest.current.ensureEmailAccess)throw Error('Microsoft email connection is unavailable. Reload Mio.')
    await latest.current.ensureEmailAccess({allowInteractive:interactive})
    try{sessionStorage.removeItem('mio-pnc-email-return')}catch{}
    setEmailConnection({status:'ready',error:''})
   }catch(e){setEmailConnection({status:'error',error:e.message});throw e}
  })()
  emailPreflight.current=task
  try{return await task}finally{if(emailPreflight.current===task)emailPreflight.current=null}
 }
 function open(m,mode='agreement'){
  setModal({id:m.id,mode})
  if(pncStage(m)==='consult')void ensureEmailReady({interactive:true,matterId:m.id,mode}).catch(()=>{})
 }
 async function api(action,body={}){const token=latest.current.session?.access_token;if(!token)throw Error('Sign in to Mio first.');const response=await fetch('/api/pnc',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,...body})});const data=await response.json().catch(()=>({error:'The PNC service did not return JSON. Check the deployment.'}));if(!response.ok||data.error)throw Error(data.error||'PNC request failed.');return data}
 function remember(data){if(data.workflow)setRows(old=>({...old,[data.workflow.matter_id]:data.workflow}));return data}
 async function load(){setLoading(true);try{const data=await api('list');setRows(Object.fromEntries((data.rows||[]).map(w=>[w.matter_id,w])));setError('')}catch(e){setError(e.message)}finally{setLoading(false)}}
 useEffect(()=>{setDefaults(settings());setRows({});setModal(null);setError('');setEmailConnection({status:'idle',error:''})},[session?.user?.id])
 useEffect(()=>{if(session?.user?.id&&enabled)void load()},[session?.user?.id,enabled])
 useEffect(()=>{
  if(!session?.user?.id)return
  let pending;try{pending=JSON.parse(sessionStorage.getItem('mio-pnc-email-return')||'null');sessionStorage.removeItem('mio-pnc-email-return')}catch{}
  if(pending?.owner===session.user.id&&pending.id&&Date.now()-pending.at<15*60*1000){
   setModal({id:pending.id,mode:pending.mode||'agreement'})
   void ensureEmailReady({interactive:false,matterId:pending.id}).catch(()=>{})
  }
 },[session?.user?.id])
 useEffect(()=>{if(!session?.user?.id)return;const changed=()=>{void latest.current.refreshClients();void latest.current.refreshMatters();void load()};window.addEventListener('mio-lead-converted',changed);return()=>window.removeEventListener('mio-lead-converted',changed)},[session?.user?.id])
 useEffect(()=>{if(!enabled||!session?.user?.id)return;const timer=setInterval(async()=>{if(document.hidden||latest.current.modal)return;for(const w of Object.values(latest.current.rows)){if(!pncStage(latest.current.matters.find(m=>m.id===w.matter_id)))continue;try{remember(await api('refresh',{matter_id:w.matter_id,sync:true}))}catch{}}},120000);return()=>clearInterval(timer)},[enabled,session?.user?.id])
 async function run(action,body){const data=remember(await api(action,body));if(data.matter)await latest.current.refreshMatters();if((action==='refresh'||action==='advance'&&data.matter?.matter_status==='Client-Need to Draft')&&latest.current.onFinanceRefresh)await latest.current.onFinanceRefresh();return data}
 async function create(form){const data=remember(await api('create',form));await Promise.all([latest.current.refreshClients(),latest.current.refreshMatters()]);setModal({id:data.workflow.matter_id});void ensureEmailReady({interactive:true,matterId:data.workflow.matter_id}).catch(()=>{});return data}
 async function saveSettings(value){await mioCloudStore.saveNow(settingKey,JSON.stringify(value),{throwOnError:true});setDefaults(value)}
 async function sendMessage(w,kind,{resend=false}={}){
  const c=w.config,m=latest.current.matters.find(x=>x.id===w.matter_id);if(!m||!emailOK(m.clients?.email))throw Error('A valid client email is required.')
  const previous=w.state[kind+'_delivery']
  if(previous?.status==='sent'&&!resend)throw Error('This email was already sent. Use Send again to send another copy.')
  if(previous?.status==='sending')throw Error('The prior email outcome is uncertain. Check Sent Items before retrying.')
  // Authentication must finish before claiming a delivery, so redirects never strand a send.
  await ensureEmailReady({interactive:kind!=='consult'})
  if(c.include_date&&kind==='consult'&&w.state.calendar_delivery?.status!=='sent'){
   const duration=Number(c.duration||60);if(duration<5||duration>480)throw Error('Consultation duration must be 5 to 480 minutes.')
   if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(c.consultation_start||'')))throw Error('Set the consultation date and time first.')
   const start=c.consultation_start,endLocal=new Date(new Date(start+'Z').getTime()+duration*60000).toISOString()
   const id=w.state.calendar_delivery?.local_id||crypto.randomUUID()
   const event={id,matter_id:m.id,title:'Consultation - '+m.name,event_category:'Consultation',start_date:start.slice(0,10),start_time:start.slice(11,16),end_date:endLocal.slice(0,10),end_time:endLocal.slice(11,16),description:(meetingInfo(c,w.state.zoom_meeting?.join_url).where||'')+' ('+(c.time_zone||'America/Chicago')+')',is_active:true}
   const {error}=await latest.current.supabase.from('calendar_events').upsert(event,{onConflict:'id'});if(error)throw Error('Could not save the consultation to the Mio calendar: '+error.message)
   latest.current.onCalendarSaved(event)
   w=(await run('record_delivery',{matter_id:w.matter_id,kind:'calendar',status:'sent',reference:id,local_id:id,local_saved:true})).workflow
  }
  const v=values(w,m),subject=templateText(c[kind+'_subject'],v),text=templateText(c[kind+'_body'],v).replace(/\n{3,}/g,'\n\n'),sender=String(c.sender_email||'billing@beveridgelawfirm.com').trim(),signedIn=String(latest.current.emailAccount||latest.current.session?.user?.email||'').toLowerCase(),base=(!sender.toLowerCase()||sender.toLowerCase()===signedIn)?'/me':'/users/'+encodeURIComponent(sender)
  w=(await run('claim_delivery',{matter_id:w.matter_id,kind,resend,previous_reference:previous?.reference||'',recipient:m.clients.email,subject,body:text})).workflow
  const claimed=w.state[kind+'_delivery']
  if(claimed?.status!=='sending')throw Error('The email was not reserved for sending. Reload its history.')
  try{await latest.current.graphFetch(base+'/sendMail',{method:'POST',allowInteractive:false,maxRetries:0,body:JSON.stringify({message:{subject,body:{contentType:'HTML',content:emailHtml(text)},toRecipients:[{emailAddress:{address:claimed.recipient||m.clients.email}}]},saveToSentItems:true})})}catch(e){throw Error('Email delivery is uncertain. Check Sent Items before using the retry control; the payment and signature requests have been preserved. '+e.message)}
  let done;try{done=await run('record_delivery',{matter_id:w.matter_id,kind,status:'sent',reference:claimed.reference})}
  catch(e){throw Error('Microsoft accepted the email, but Mio could not save its final status. Check Sent Items before retrying. '+e.message)}
  return done
 }

 async function sendSigningEmail(matterId,{recipient,reminder=false}={}){
  const link=await api('signature_link',{matter_id:matterId})
  if(recipient&&link.recipient.toLowerCase()!==recipient.trim().toLowerCase())throw Error('The agreement was prepared for '+link.recipient+'. To change the signer, void the pending agreement and prepare it again.')
  await ensureEmailReady({interactive:true,matterId})
  const text=link.message+'\n\nReview and sign your fee agreement:\n'+link.url
  try{
   await latest.current.graphFetch('/me/sendMail',{method:'POST',allowInteractive:false,maxRetries:0,body:JSON.stringify({
    message:{subject:reminder?'Reminder: '+link.subject:link.subject,body:{contentType:'HTML',content:emailHtml(text)},
      toRecipients:[{emailAddress:{address:link.recipient}}]},saveToSentItems:true
   })})
  }catch(e){throw Error('Microsoft did not confirm delivery. Check Sent Items before retrying. The signing link is ready to copy. '+e.message)}
  try{return await run('signature_email_sent',{matter_id:matterId,id:link.id})}
  catch(e){throw Error('Microsoft accepted the signing email, but Mio could not record delivery. Check Sent Items before retrying. '+e.message)}
 }

 async function copySigningLink(matterId){
  const link=await api('signature_link',{matter_id:matterId})
  try{await navigator.clipboard.writeText(link.url)}catch{window.prompt('Copy the signing link for '+link.recipient,link.url)}
  return link.recipient
 }

 return {rows,modal,setModal,error,loading,defaults,run,load,create,saveSettings,sendMessage,sendSigningEmail,copySigningLink,clients,matters,intakeTemplates,openNew:()=>setModal({new:true,key:crypto.randomUUID()}),open,supabase,emailConnection,ensureEmailReady,emailAccount}
}
function meetingInfo(c,zoomUrl){const type=c.meeting_type||'in_person',firmPhone=c.firm_phone||'281-407-0961',firmAddress=c.firm_address||'Beveridge Law Firm PLLC, 1600 East Highway 6, Suite 225, Alvin, Texas 77511',link=(zoomUrl||c.location||'').trim();if(type==='phone')return {line:'I will be calling from '+firmPhone+'.',where:firmPhone};if(type==='zoom')return {line:link?'Join via Zoom: '+link:'Join via Zoom.',where:link};return {line:'In person at '+firmAddress+'.',where:firmAddress}}
function values(w,m){const c=w.config||{},s=w.state||{},v={client_name:[m?.clients?.first_name,m?.clients?.last_name].filter(Boolean).join(' ')||m?.name,consult_fee:money(c.consult_fee),retainer:money(c.retainer),payment_link:s[pncStage(m)==='consult'?'consult_request':'retainer_request']?.url||'',signature_link:s.signature?.url||'',intake_link:s.intake?.url||'',consultation_date:c.consultation_start?c.consultation_start.replace('T',' ')+' ('+(c.time_zone||'America/Chicago')+')':'',location:c.location||'',meeting_type:c.meeting_type||'in_person',meeting_line:meetingInfo(c,s.zoom_meeting?.join_url).line};v.intake_section=c.include_intake?templateText(c.intake_body,v):'';v.consultation_section=c.include_date?templateText(c.consultation_body,v):'';return v}
function emailParts(text){return String(text||'').replace(/\n{3,}/g,'\n\n').split(/(https:\/\/[^\s<>]+)/g)}
function linkTitle(url){return /secure\.(lawpay|affinipay)\.com/.test(url)?'Pay securely':url.includes('/#client-intake/')?'Complete intake form':url.includes('/?sign-agreement=')?'Review and sign fee agreement':url}
function emailHtml(text){return '<div style="white-space:pre-wrap;text-align:left">'+emailParts(text).map(part=>part.startsWith('https://')?'<a href="'+esc(part)+'">'+esc(linkTitle(part))+'</a>':esc(part)).join('')+'</div>'}
function EmailPreview({text}){return <div className="mio-pnc-preview">{emailParts(text).map((part,index)=>part.startsWith('https://')?<a key={index} href={part} target="_blank" rel="noreferrer">{linkTitle(part)}</a>:part)}</div>}
function EmailHistory({state}){
 const history=emailHistory(state).slice().reverse()
 return <section className="pnc-email-history" aria-label="Email history"><h3>Sent history</h3>
  <p>Sent means Microsoft accepted the email for sending; it does not confirm delivery to the recipient's inbox.</p>
  {!history.length?<p>No emails have been recorded for this matter.</p>:<div className="pnc-scroll"><table><thead><tr><th>Time (Central)</th><th>To / From</th><th>Subject</th><th>Outcome</th></tr></thead><tbody>{history.map(row=><tr key={row.reference}>
   <td>{row.at?new Date(row.at).toLocaleString('en-US',{timeZone:'America/Chicago'}):'Time not recorded'}</td>
   <td><strong>{row.recipient||'Recipient not recorded'}</strong><br/><small>{row.sender?'From: '+row.sender:'Sender not recorded'}</small></td>
   <td>{row.subject||'Subject not recorded'}{row.body&&<details><summary>View message</summary><EmailPreview text={row.body}/></details>}{row.legacy&&<small className="pnc-legacy-note">Earlier send — only previously recorded details are available.</small>}</td>
   <td>{row.status==='sent'?'Sent':row.status==='sending'?'Unconfirmed — check Sent Items':row.status==='unknown'?'Unconfirmed — retry approved':label(row.status)}</td>
  </tr>)}</tbody></table></div>}
 </section>
}
function Field({name,children}){return <label className="mio-pnc-field"><span>{name}</span>{React.isValidElement(children)?React.cloneElement(children,{'aria-label':name}):children}</label>}
function Dialog({title,children,onClose,busy}){return <div className="mio-pnc-overlay"><section role="dialog" aria-modal="true" aria-label={title} className="mio-pnc-dialog"><header><h2>{title}</h2><button type="button" onClick={onClose} disabled={busy}>Close</button></header>{children}</section></div>}
function Status({title,value}){return <span className="mio-pnc-badge" data-state={value||'not_sent'}>{title}: <b>{label(value)}</b></span>}
export function MioPncRow({matter,workflow,control,colSpan,onEdit}){const stage=pncStage(matter),s=workflow?.state||{};
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 async function rowAction(action){if(busy)return;setBusy(true);setError('');try{
  if(action==='close'){if(!window.confirm('Close this matter and remove it from the PNC queue? The client and matter records will be retained.'))return;await control.run('close',{matter_id:matter.id,confirmed:true})}
  else {if(!window.confirm('Move this matter to Consult- Need to Client and open the fee agreement / retainer options?'))return;if(!workflow)await control.run('initialize',{matter_id:matter.id});await control.run('advance',{matter_id:matter.id,confirmed:true});control.open(matter)}
 }catch(e){setError(e.message)}finally{setBusy(false)}}
 async function downloadSigned(){if(busy)return;setBusy(true);setError('');try{const r=await control.run('download_signature',{matter_id:matter.id});if(r?.download_url)window.open(r.download_url,'_blank');else setError('The signed PDF is not ready yet.')}catch(e){setError(e.message)}finally{setBusy(false)}}
 return <tr className="mio-pnc-row"><td colSpan={colSpan}>
  <div className="mio-pnc-row-head"><div><strong>{matter.name}</strong><div>{matter.matter_type} / {matter.matter_status}</div><small>{matter.clients?.email} {matter.clients?.phone}</small></div></div>
  <div className="mio-pnc-actions"><button disabled={busy} onClick={()=>onEdit?.(matter)}>Edit</button><button disabled={busy} onClick={()=>rowAction('close')}>Close / remove from queue</button>{stage==='consult'&&<button disabled={busy} onClick={()=>rowAction('advance')}>Move to Consult- Need to Client</button>}{stage==='consult'?<button disabled={busy} onClick={()=>control.open(matter)}>Send consult fee / intake</button>:<><button disabled={busy} onClick={()=>control.open(matter,'agreement')}>Fee agreement</button><button disabled={busy} onClick={()=>control.open(matter,'retainer')}>Retainer request</button></>}</div>
  {error&&<p role="alert" className="mio-pnc-error">{error}</p>}
  <div className="mio-pnc-actions">{stage==='consult'?<><Status title="Consult email" value={s.consult_delivery?.status}/><Status title="Consult fee" value={s.consult?.status}/><Status title="Intake" value={s.intake?.status||'not_requested'}/><Status title="Calendar invite" value={s.calendar_delivery?.status}/></>:<><Status title="Agreement" value={s.signature?.status}/><Status title="Retainer" value={s.retainer?.status}/><Status title="Intake" value={s.intake?.status||'not_requested'}/>{readyToClient(s)&&<b>Ready for your approval to become a client</b>}</>}</div>
  <div className="mio-pnc-row-meta">{s.checked_at&&<small>Payment/signature checked {new Date(s.checked_at).toLocaleString()}</small>}<details><summary>Details: emails · agreement · retainer</summary><div style={{marginTop:8,display:'flex',flexDirection:'column',gap:8}}><div className="mio-pnc-actions">{s.signature?.sent_at&&<small>Agreement sent {new Date(s.signature.sent_at).toLocaleString('en-US',{timeZone:'America/Chicago'})}</small>}{(s.signature?.audit||[]).map((e,i)=><small key={i} style={{display:'block',color:'#526479'}}>{String(e.action).toLowerCase()} {e.at?new Date(e.at).toLocaleString('en-US',{timeZone:'America/Chicago'}):''}{e.by?' · '+e.by:''}</small>)}{s.signature?.status==='signed'&&<button type="button" disabled={busy} onClick={downloadSigned}>Download signed PDF</button>}{s.retainer&&<><Status title="Retainer" value={s.retainer.status}/><small>Paid {money((s.retainer.paid_cents||0)/100)} of {money((s.retainer.required_cents||0)/100)}{s.retainer.processing_cents>0?' (+ '+money(s.retainer.processing_cents/100)+' processing)':''}</small></>}</div><EmailHistory state={s}/></div></details></div>
 </td></tr>}
export function MioPncModal({control:ctrl,caseTypes}){
 const modal=ctrl.modal;if(!modal)return null
 if(modal.new)return <NewPnc key={modal.key} ctrl={ctrl} caseTypes={caseTypes}/>
 const m=ctrl.matters.find(x=>x.id===modal.id),w=ctrl.rows[modal.id]
 if(!m||!w)return <PncModalInner ctrl={ctrl} matter={m} workflow={w} mode={modal.mode||'agreement'}/>
 if(!pncStage(m))return <Dialog title="Client ready to draft" onClose={()=>ctrl.setModal(null)}><p>The matter is now {m.matter_status} and appears as a regular matter row.</p></Dialog>
 return pncStage(m)==='consult'?<Editor key={m.id+':'+m.matter_status} ctrl={ctrl} matter={m} initial={w}/>:modal.mode==='retainer'?<RetainerEditor ctrl={ctrl} matter={m} initial={w}/>:<AgreementEditor ctrl={ctrl} matter={m} initial={w}/>
}
function NewPnc({ctrl,caseTypes}){
 const [form,setForm]=useState({first_name:'',last_name:'',email:'',phone:'',case_type:caseTypes?.[0]?.name||'SAPCR/Modification',existing_client_id:''}),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const duplicates=ctrl.clients.filter(c=>c.email&&c.email.trim().toLowerCase()===form.email.trim().toLowerCase())
 async function submit(e){e.preventDefault();setBusy(true);setError('');try{await ctrl.create({...form,key:ctrl.modal.key})}catch(e){setError(e.message)}finally{setBusy(false)}}
 return <Dialog title="Add potential new client" busy={busy} onClose={()=>ctrl.setModal(null)}><form onSubmit={submit}><div className="mio-pnc-grid">{[['first_name','First name','text'],['last_name','Last name','text'],['email','Email address','email'],['phone','Phone number','tel']].map(([key,name,type])=><Field key={key} name={name}><input required={key!=='phone'} type={type} value={form[key]} onChange={e=>setForm({...form,[key]:e.target.value,existing_client_id:key==='email'?'':form.existing_client_id})}/></Field>)}<Field name="Case type"><select value={form.case_type} onChange={e=>setForm({...form,case_type:e.target.value})}>{caseTypes.map(t=><option key={t.name}>{t.name}</option>)}</select></Field></div>{!!duplicates.length&&<Field name="This email already exists. Select the client to reuse"><select required value={form.existing_client_id} onChange={e=>setForm({...form,existing_client_id:e.target.value})}><option value="">Choose existing client</option>{duplicates.map(c=><option key={c.id} value={c.id}>{c.first_name} {c.last_name}</option>)}</select></Field>}<p>Creates a client and an open matter with status PNC- Need to Consult. It does not send anything yet.</p>{error&&<p role="alert" className="mio-pnc-error">{error}</p>}<button disabled={busy}>{busy?'Saving...':'Create PNC'}</button></form></Dialog>
}
function Editor({ctrl,matter:m,initial}){
 const configBaseline=useRef(initial.config)
 const [tab,setTab]=useState('compose')
 const [c,setC]=useState(()=>({...ctrl.defaults,...initial.config})),[revision,setRevision]=useState(initial.revision),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const w=ctrl.rows[m.id]||initial,s=w.state||{},stage=pncStage(m),templates=[...(ctrl.defaults.intakes||DEFAULT_INTAKES),...ctrl.intakeTemplates.filter(t=>t.is_active!==false)],kind=stage==='consult'?'consult':'engage'
 const set=(k,v)=>setC(x=>({...x,[k]:v}));const input=(key,name,type='text',disabled=false)=><Field name={name}><input type={type} value={c[key]??''} disabled={disabled} onChange={e=>set(key,e.target.value)}/></Field>
 async function action(fn){if(busy)return;setBusy(true);setError('');setNotice('');try{const r=await fn();if(r?.workflow)setRevision(r.workflow.revision);return r}catch(e){setError(e.message);await ctrl.load()}finally{setBusy(false)}}
 async function save(){if(w.revision!==revision&&JSON.stringify(w.config)!==JSON.stringify(configBaseline.current))throw Error('This draft changed in another window. Close and reopen it before saving.');const r=await ctrl.run('save',{matter_id:m.id,revision:w.revision,config:c});configBaseline.current=r.workflow.config;setRevision(r.workflow.revision);return r.workflow}
 async function prepare(){await save();const r=await ctrl.run(stage==='consult'?'prepare_consult':'prepare_engagement',{matter_id:m.id});setRevision(r.workflow.revision);setNotice('Links prepared. Review the message below before sending.');return r}
 async function genZoom(){const r=await ctrl.run('create_zoom_meeting',{matter_id:m.id});const url=r?.workflow?.state?.zoom_meeting?.join_url;if(url){set('location',url);setNotice('Zoom link generated.')}return r}
 async function send(){const resend=s[kind+'_delivery']?.status==='sent';const r=await prepare();if(!window.confirm((resend?'Send another copy of ':'Send ')+(stage==='consult'?'this consultation email'+(c.include_date&&s.calendar_delivery?.status!=='sent'?' and calendar invitation':''):'the fee agreement and this retainer email')+' to '+m.clients.email+'?'))return r
  let sendW=r.workflow
  if(stage==='engage'){
   if(!sendW.state.signature?.id)sendW=(await ctrl.run('send_signature',{matter_id:m.id,confirmed:true})).workflow
   if(sendW.state.signature?.provider==='mio'&&!sendW.state.signature.sent_at)sendW=(await ctrl.sendSigningEmail(m.id,{recipient:m.clients.email})).workflow
   setRevision(sendW.revision)
  }
  const sent=await ctrl.sendMessage(sendW,kind,{resend});setNotice('Sent to '+m.clients.email+'. The attempt is recorded in Sent history.');return sent
 }
 async function sendAgreement(){
  if(!window.confirm('Send the fee agreement for e-signature to '+m.clients.email+'?'))return
  if(!s.signature?.id){
   await save()
   await ctrl.run('send_signature',{matter_id:m.id,confirmed:true})
  }
  const r=await ctrl.sendSigningEmail(m.id,{recipient:m.clients.email,reminder:!!s.signature?.sent_at})
  setNotice('Fee agreement sent for e-signature.')
  return r
 }
 async function sendRetainer(){const r=await prepare();if(!window.confirm('Send the retainer payment email shown below to '+m.clients.email+'?'))return;const sent=await ctrl.sendMessage(r.workflow,'retainer_email');setNotice('Retainer payment email sent.');return sent}
 const reset=async kind=>{if(!window.confirm('Check Sent Items first. Confirm no '+kind+' email was sent and allow another attempt?'))return;return ctrl.run('reset_delivery',{matter_id:m.id,kind,confirmed:true})}
 return <Dialog title={stage==='consult'?'Consultation - '+m.name:'Fee agreement and retainer - '+m.name} busy={busy} onClose={()=>ctrl.setModal(null)}>
  {stage==='consult'?<>
   <div className="pnc-recipient-bar"><div><small>TO</small><strong>{m.clients?.email||'Email address required'}</strong><span>{[m.clients?.first_name,m.clients?.last_name].filter(Boolean).join(' ')}</span></div><div><small>FROM</small><span>{c.sender_email||'billing@beveridgelawfirm.com'}</span></div></div>
   <div className="pnc-email-connection" data-state={ctrl.emailConnection?.status} role="status">
    {ctrl.emailConnection?.status==='ready'?'Outlook ready'+(ctrl.emailAccount?' · '+ctrl.emailAccount:''):ctrl.emailConnection?.status==='connecting'?'Connecting to Outlook…':'Outlook sign-in required'}
    {ctrl.emailConnection?.status!=='ready'&&ctrl.emailConnection?.status!=='connecting'&&<button type="button" disabled={busy} onClick={()=>ctrl.ensureEmailReady({interactive:true,matterId:m.id}).catch(()=>{})}>Connect Outlook</button>}
   </div>
   {ctrl.emailConnection?.error&&<p role="alert" className="mio-pnc-error">{ctrl.emailConnection.error}</p>}
   <div className="pnc-compose-tabs" role="tablist" aria-label="Consultation email"><button role="tab" aria-selected={tab==='compose'} onClick={()=>setTab('compose')}>Compose email</button><button role="tab" aria-selected={tab==='history'} onClick={()=>setTab('history')}>Sent history ({emailHistory(s).length})</button></div>
   {s.consult_delivery?.status==='sent'&&<p className="pnc-send-note">A consultation email was previously sent{ s.consult_delivery.recipient?' to '+s.consult_delivery.recipient:''}. You can send another copy to the address shown above.</p>}
   {s.calendar_delivery?.status==='sent'&&<p className="pnc-send-note">The calendar invitation already exists. Sending another email will not resend or change that invitation; update its attendee in Outlook if the email address changed.</p>}
  </>:<p><b>{m.matter_status}</b> / {m.clients?.email}</p>}
  {stage==='consult'&&tab==='history'&&<EmailHistory state={s}/>}
  <div hidden={stage==='consult'&&tab!=='compose'} className={stage==='consult'?'pnc-consult-compose':''}>
  <fieldset disabled={busy}><div className="mio-pnc-grid">
  {stage==='consult'?<>{input('consult_fee','Consultation fee (operating account)','number',!!s.consult_request)}<Field name="Include intake form"><input type="checkbox" checked={!!c.include_intake} onChange={e=>set('include_intake',e.target.checked)}/></Field>{c.include_intake&&<Field name="Intake form"><select disabled={!!s.intake} value={c.intake_template?.id||''} onChange={e=>set('intake_template',templates.find(t=>t.id===e.target.value))}><option value="">Select form</option>{templates.map((t,i)=><option key={t.id+':'+i} value={t.id}>{t.name}</option>)}</select></Field>}<Field name="Add consultation to calendar and invite client"><input type="checkbox" checked={!!c.include_date} disabled={!!s.calendar_delivery} onChange={e=>set('include_date',e.target.checked)}/></Field>{c.include_date&&<>{input('consultation_start','Consultation date and time','datetime-local',!!s.calendar_delivery)}{input('duration','Duration (minutes)','number',!!s.calendar_delivery)}{input('time_zone','Time zone (IANA, e.g. America/Chicago)','text',!!s.calendar_delivery)}<Field name="Meeting type"><select value={c.meeting_type||'in_person'} disabled={!!s.calendar_delivery} onChange={e=>set('meeting_type',e.target.value)}><option value="phone">Phone call</option><option value="zoom">Zoom video call</option><option value="in_person">In person</option></select></Field>{(c.meeting_type||'in_person')==='zoom'&&<>{input('location','Zoom meeting link','text',!!s.calendar_delivery)}<button type="button" disabled={busy||!!s.calendar_delivery||!c.consultation_start} onClick={()=>action(genZoom)}>Generate Zoom link</button></>}</>}</>:<>{input('retainer','Retainer amount (trust account)','number',retainerAmountLocked(s))}</>}
  </div><div className="pnc-email-writing">{input(kind+'_subject','Email subject')}<Field name="Email message"><textarea rows={8} value={c[kind+'_body']||''} onChange={e=>set(kind+'_body',e.target.value)}/></Field>{stage==='consult'&&c.include_date&&<Field name="Consultation wording"><textarea rows={3} value={c.consultation_body||''} onChange={e=>set('consultation_body',e.target.value)}/></Field>}{stage==='consult'&&c.include_intake&&<Field name="Intake wording"><textarea rows={3} value={c.intake_body||''} onChange={e=>set('intake_body',e.target.value)}/></Field>}
  </div></fieldset>
  <div className="mio-pnc-actions"><button disabled={busy} onClick={()=>action(async()=>({workflow:await save()}))}>Save draft</button><button disabled={busy} onClick={()=>action(prepare)}>Prepare links and preview</button><button className="pnc-primary" disabled={busy||s[kind+'_delivery']?.status==='sending'||(stage==='consult'&&ctrl.emailConnection?.status!=='ready')} onClick={()=>action(send)}>{stage==='consult'?(s.consult_delivery?.status==='sent'?'Send again':'Send consultation email'):'Send fee agreement and retainer email'}</button><button disabled={busy} onClick={()=>action(()=>ctrl.run('refresh',{matter_id:m.id,sync:true}))}>Refresh status</button></div>
  {stage==='engage'&&<><div className="mio-pnc-actions"><button disabled={busy||!!s.signature_sending||(!!s.signature?.id&&(s.signature.provider!=='mio'||s.signature.status!=='awaiting_signature'||!!s.signature.sent_at))} onClick={()=>action(sendAgreement)}>Send fee agreement for e-signature</button><button disabled={busy||['sent','sending'].includes(s.retainer_email_delivery?.status)} onClick={()=>action(sendRetainer)}>Send retainer payment link</button><Status title="Retainer email" value={s.retainer_email_delivery?.status}/></div><details><summary>Retainer-only email preview</summary>{input('retainer_email_subject','Retainer email subject')}<Field name="Retainer email template"><textarea rows={5} value={c.retainer_email_body||''} onChange={e=>set('retainer_email_body',e.target.value)}/></Field><EmailPreview text={templateText(c.retainer_email_body,values({...w,config:c},m))}/></details>{s.retainer_email_delivery?.status==='sending'&&<p role="alert">Check Sent Items before retrying. <button disabled={busy} onClick={()=>action(()=>reset('retainer_email'))}>Verified not sent: allow retry</button></p>}</>}
  {s[kind+'_delivery']?.status==='sending'&&<p className="mio-pnc-error">A prior email attempt has an uncertain outcome. Check Sent Items. <button disabled={busy} onClick={()=>action(()=>reset(kind))}>Verified not sent: allow retry</button></p>}
  {(s.consult_preparing||s.retainer_preparing)&&<p className="mio-pnc-error">A payment-link preparation did not finish. No card charge was initiated by Mio. <button disabled={busy} onClick={()=>action(async()=>{if(window.confirm('Allow payment-link preparation to be retried? Existing matching links are reused.'))return ctrl.run('reset_preparation',{matter_id:m.id,kind:s.consult_preparing?'consult':'retainer',confirmed:true})})}>Recover link preparation</button></p>}
  {s.signature_sending&&<p className="mio-pnc-error">A previous signing request is pending. <button disabled={busy} onClick={()=>action(async()=>{if(window.confirm('Clear the previous pending send in Mio? Any link already issued by the previous provider is managed there.'))return ctrl.run('reset_signature',{matter_id:m.id,confirmed:true})})}>Clear previous pending send</button></p>}
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="mio-pnc-error">{error}</p>}{s.warnings?.map(x=><p key={x} className="mio-pnc-error">{x}</p>)}
  <details open><summary>Email preview</summary><p><b>{templateText(c[kind+'_subject'],values({...w,config:c},m))}</b></p><EmailPreview text={templateText(c[kind+'_body'],values({...w,config:c},m))}/></details>
  <div className="mio-pnc-actions"><Status title="Consult fee" value={s.consult?.status}/><Status title="Intake" value={s.intake?.status||'not_requested'}/><Status title="Agreement" value={s.signature?.status}/><Status title="Retainer" value={s.retainer?.status}/></div>
  {s.retainer&&<p>Retainer: paid {money(s.retainer.paid_cents/100)}, processing {money(s.retainer.processing_cents/100)} of {money(s.retainer.required_cents/100)}.</p>}
  {s.intake?.id&&<button disabled={busy} onClick={()=>action(async()=>{const data=await ctrl.run('intake_answers',{matter_id:m.id});window.alert(Object.entries(data.answers||{}).map(([k,v])=>k+': '+(typeof v==='object'?JSON.stringify(v):v)).join('\n\n')||'No intake submitted yet.')})}>View intake answers</button>}
  <hr/><button disabled={busy||(stage==='engage'&&!readyToClient(s))} onClick={()=>action(async()=>{if(!window.confirm(stage==='consult'?'The client has told you to move forward. Change status to Consult- Need to Client?':'Verify the signed agreement and full paid/processing retainer, then change status to Client-Need to Draft?'))return;return ctrl.run('advance',{matter_id:m.id,confirmed:true})})}>{stage==='consult'?'Client wants to move forward':'Move to Client-Need to Draft'}</button><p>{stage==='engage'?'Both the signed agreement and full retainer paid or processing are required. The server rechecks them before advancing.':'Consultation payment and intake are tracked independently. Advancing is your explicit decision.'}</p>
  </div>
 </Dialog>
}
function PncModalInner({ctrl,matter:m,workflow:w,mode}){
  const [initializing,setInitializing]=useState(false)
  useEffect(()=>{if(m&&!w&&!initializing){setInitializing(true);ctrl.run('initialize',{matter_id:m.id}).catch(()=>{}).finally(()=>setInitializing(false))}},[m?.id,w?.matter_id,initializing])
  if(!m)return <Dialog title="PNC workflow" onClose={()=>ctrl.setModal(null)}><p role="alert">{ctrl.error||'The PNC record is not loaded.'}</p><button onClick={()=>ctrl.load()}>Reload PNC records</button></Dialog>
  return <Dialog title="PNC workflow" onClose={()=>ctrl.setModal(null)}><p role="status">{initializing?'Setting up the fee agreement and retainer workflow...':'Loading PNC record...'}</p></Dialog>
}
function AgreementEditor({ctrl,matter:m,initial}){
  const configBaseline=useRef(initial.config)
  const [c,setC]=useState(()=>({...ctrl.defaults,...initial.config,signature_pdf_path:ctrl.defaults.signature_pdf_path||initial.config.signature_pdf_path||'',signature_pdf_fields:ctrl.defaults.signature_pdf_fields||initial.config.signature_pdf_fields||'[]'})),[revision,setRevision]=useState(initial.revision),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [clientName,setClientName]=useState([m.clients?.first_name,m.clients?.last_name].filter(Boolean).join(' ')),[clientEmail,setClientEmail]=useState(m.clients?.email||''),[agreementDate,setAgreementDate]=useState(()=>{const signed=initial.state?.intake?.submitted_at;const d=signed?new Date(signed):null;return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago'}).format(d&&!isNaN(d)?d:new Date())}),[previewing,setPreviewing]=useState(false)
  useEffect(()=>{let cancelled=false;(async()=>{try{const r=await ctrl.run('minimum_balance',{matter_id:m.id});if(!cancelled&&r.minimum_balance!=null)setC(x=>x.evergreen_minimum_balance?x:{...x,evergreen_minimum_balance:String(r.minimum_balance)})}catch{}})();return()=>{cancelled=true}},[m.id])
  useEffect(()=>{let cancelled=false;(async()=>{try{const id=initial.state?.intake?.id;if(!id)return;const {data,error}=await ctrl.supabase.from('mio_client_intake_requests').select('submitted_at').eq('id',id).maybeSingle();if(!cancelled&&!error&&data?.submitted_at){const d=new Date(data.submitted_at);if(!isNaN(d))setAgreementDate(new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago'}).format(d))}}catch{}})();return()=>{cancelled=true}},[initial.state?.intake?.id,ctrl.supabase])
  const customValues=(()=>{try{return JSON.parse(c.agreement_custom_fields||'{}')||{}}catch{return {}}})();const setCustomValue=(k,v)=>setC(x=>{let cur={};try{cur=JSON.parse(x.agreement_custom_fields||'{}')||{}}catch{};return {...x,agreement_custom_fields:JSON.stringify({...cur,[k]:v})}})
  const sigValues={client_name:clientName,client_email:clientEmail,first_name:m.clients?.first_name,last_name:m.clients?.last_name,date:agreementDate,retainer:money(c.retainer),hourly_rate:money(c.hourly_rate),evergreen_minimum_balance:money(c.evergreen_minimum_balance),matter_name:m.name,case_type:m.matter_type}
  const w=ctrl.rows[m.id]||initial,s=w.state||{}
  const set=(k,v)=>setC(x=>({...x,[k]:v}));const input=(key,name,type='text',disabled=false)=><Field name={name}><input type={type} value={c[key]??''} disabled={disabled} onChange={e=>set(key,e.target.value)}/></Field>
  async function action(fn){if(busy)return;setBusy(true);setError('');setNotice('');try{const r=await fn();if(r?.workflow)setRevision(r.workflow.revision);return r}catch(e){setError(e.message);await ctrl.load()}finally{setBusy(false)}}
  async function save(){if(w.revision!==revision&&JSON.stringify(w.config)!==JSON.stringify(configBaseline.current))throw Error('This draft changed in another window. Close and reopen it before saving.');const r=await ctrl.run('save',{matter_id:m.id,revision:w.revision,config:c});configBaseline.current=r.workflow.config;setRevision(r.workflow.revision);void ctrl.saveSettings({...ctrl.defaults,retainer:c.retainer,hourly_rate:c.hourly_rate,evergreen_minimum_balance:c.evergreen_minimum_balance}).catch(()=>{});return r.workflow}
  async function send(){
    if(!window.confirm('Send the fee agreement for e-signature to '+clientEmail+'?'))return
    if(!s.signature?.id){
      await save()
      await ctrl.run('send_signature',{matter_id:m.id,confirmed:true,client_name:clientName,client_email:clientEmail,date:agreementDate,evergreen_minimum_balance:c.evergreen_minimum_balance})
    }
    const r=await ctrl.sendSigningEmail(m.id,{recipient:clientEmail})
    setNotice('Fee agreement sent for e-signature.')
    return r
  }
  async function copyLink(){
    const recipient=await ctrl.copySigningLink(m.id)
    setNotice('Signing link ready to share with '+recipient+'.')
  }
  async function download(){const r=await ctrl.run('download_signature',{matter_id:m.id});if(r?.download_url)window.open(r.download_url,'_blank','noopener,noreferrer');return r}
  async function resend(){
    if(!window.confirm('Send a reminder to the email address on the prepared agreement?'))return
    const r=await ctrl.sendSigningEmail(m.id,{reminder:true})
    setNotice('Signing reminder sent.')
    return r
  }
  async function printPdf(){
    if(s.signature?.provider==='mio'||s.signature?.signed_pdf_path){
      const r=await ctrl.run('preview_signature',{matter_id:m.id})
      if(r.download_url)window.open(r.download_url,'_blank','noopener,noreferrer')
      return r
    }
    if(!c.signature_pdf_path)throw Error('No fee agreement PDF is available yet.')
    const {data,error:uerr}=await ctrl.supabase.storage.from('fee-agreement-templates').createSignedUrl(c.signature_pdf_path,3600)
    if(uerr||!data?.signedUrl)throw Error('Could not open the PDF: '+(uerr?.message||'missing URL'))
    window.open(data.signedUrl,'_blank','noopener,noreferrer')
  }
  async function voidAgreement(){
    const message=s.signature?.provider==='mio'
      ?'Void this pending Mio agreement? Its link will stop working.'
      :'Replace the previous signing request in Mio? If it was already sent, cancel its link with the previous provider.'
    if(!window.confirm(message))return
    const r=await ctrl.run('revoke_signature',{matter_id:m.id,confirmed:true})
    setNotice('You can now send a new agreement.')
    return r
  }
  const pendingMio=s.signature?.provider==='mio'&&s.signature.status==='awaiting_signature'
  const canSend=!s.signature_sending&&(!s.signature?.id||(pendingMio&&!s.signature.sent_at))
  return <Dialog title={'Fee agreement - '+m.name} busy={busy} onClose={()=>ctrl.setModal(null)}>
  <p><b>{m.matter_status}</b></p><fieldset disabled={busy}><div className="mio-pnc-grid">
  {input('retainer','Retainer amount','number',retainerAmountLocked(s))}{input('hourly_rate','Hourly rate','number')}{input('evergreen_minimum_balance','Evergreen minimum balance','number')}
  <Field name="Client name"><input value={clientName} onChange={e=>setClientName(e.target.value)}/></Field>
  <Field name="Client email"><input type="email" value={clientEmail} onChange={e=>setClientEmail(e.target.value)}/></Field>
  <Field name="Date"><input type="date" value={agreementDate} onChange={e=>setAgreementDate(e.target.value)}/></Field>
  <Field name="Email subject"><input value={c.signature_email_subject||''} onChange={e=>set('signature_email_subject',e.target.value)}/></Field>
  <Field name="Email message"><textarea rows={3} value={c.signature_email_message||''} onChange={e=>set('signature_email_message',e.target.value)}/></Field>
  <p style={{color:'#526479'}}>Merge fields: {'{{client_name}}, {{client_email}}, {{first_name}}, {{last_name}}, {{date}}, {{retainer}}, {{hourly_rate}}, {{evergreen_minimum_balance}}, {{matter_name}}, {{case_type}}'}.</p>
  {feeAgreementCustomFields(c.signature_pdf_fields).map(f=><Field key={f.semantic} name={humanizeFieldName(f.semantic)}><textarea rows={3} value={customValues[f.semantic]||''} onChange={e=>setCustomValue(f.semantic,e.target.value)}/></Field>)}
  </div></fieldset>
  <div className="mio-pnc-actions"><Status title="Agreement" value={s.signature?.status}/>{s.signature?.sent_at&&<small>Sent {new Date(s.signature.sent_at).toLocaleString('en-US',{timeZone:'America/Chicago'})}</small>}</div>
  <p>Client name, email, and date pre-fill from Mio and remain editable. The signing email comes from your connected Microsoft mailbox.</p>
  <details><summary>Preview signing email</summary><div className="mio-pnc-preview"><p><b>To:</b> {clientEmail}</p><p><b>From:</b> Your connected Microsoft mailbox</p><p><b>Subject:</b> {templateText(c.signature_email_subject||'Fee agreement - Beveridge Law Firm',sigValues)}</p><p>{templateText(c.signature_email_message||'Please review and sign your fee agreement.',sigValues)}</p><p style={{color:'#526479'}}>The email includes a private link to review and sign the agreement in Mio.</p></div></details>
  {s.signature_sending&&<p className="mio-pnc-error">A previous signing request is pending. <button disabled={busy} onClick={()=>action(async()=>{if(window.confirm('Clear the previous pending send in Mio? Any link already issued by the previous provider is managed there.'))return ctrl.run('reset_signature',{matter_id:m.id,confirmed:true})})}>Clear previous pending send</button></p>}
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="mio-pnc-error">{error}</p>}
  {previewing&&<div className="mio-pnc-actions"><button disabled={busy} onClick={()=>action(save)}>Save draft</button><button disabled={busy} onClick={()=>setPreviewing(v=>!v)}>{previewing?'Hide preview':'Preview Agreement'}</button><button disabled={busy||!canSend} onClick={()=>action(send)}>Send for Signature</button><button disabled={busy} onClick={()=>action(()=>ctrl.run('refresh',{matter_id:m.id}))}>Refresh status</button></div>}
  {previewing&&<FeeAgreementPdfPreview supabase={ctrl.supabase} path={c.signature_pdf_path||''} fieldsJson={c.signature_pdf_fields||'[]'} values={{client_name:clientName,client_email:clientEmail,date:agreementDate,retainer_amount:money(c.retainer),hourly_rate:money(c.hourly_rate),evergreen_minimum_balance:money(c.evergreen_minimum_balance),...customValues}}/>}
  <div className="mio-pnc-actions"><button disabled={busy} onClick={()=>action(save)}>Save draft</button><button disabled={busy} onClick={()=>setPreviewing(v=>!v)}>{previewing?'Hide preview':'Preview Agreement'}</button><button disabled={busy||!canSend} onClick={()=>action(send)}>Send for Signature</button>{!!s.signature?.id&&s.signature.status!=='signed'&&<button disabled={busy} onClick={()=>action(voidAgreement)}>{s.signature.provider==='mio'?'Void pending agreement':'Replace previous request'}</button>}{pendingMio&&<button disabled={busy} onClick={()=>action(copyLink)}>Copy signing link</button>}{pendingMio&&s.signature.sent_at&&<button disabled={busy} onClick={()=>action(resend)}>Resend reminder</button>}{s.signature?.status==='signed'&&<button disabled={busy} onClick={()=>action(download)}>Download signed PDF</button>}<button disabled={busy} onClick={()=>action(printPdf)}>Print agreement</button><button disabled={busy} onClick={()=>action(()=>ctrl.run('refresh',{matter_id:m.id}))}>Refresh status</button></div>
  </Dialog>
}
function RetainerEditor({ctrl,matter:m,initial}){
  const configBaseline=useRef(initial.config)
  const [c,setC]=useState(()=>({...ctrl.defaults,...initial.config})),[revision,setRevision]=useState(initial.revision),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const w=ctrl.rows[m.id]||initial,s=w.state||{}
  const set=(k,v)=>setC(x=>({...x,[k]:v}));const input=(key,name,type='text',disabled=false)=><Field name={name}><input type={type} value={c[key]??''} disabled={disabled} onChange={e=>set(key,e.target.value)}/></Field>
  async function action(fn){if(busy)return;setBusy(true);setError('');setNotice('');try{const r=await fn();if(r?.workflow)setRevision(r.workflow.revision);return r}catch(e){setError(e.message);await ctrl.load()}finally{setBusy(false)}}
  async function save(){if(w.revision!==revision&&JSON.stringify(w.config)!==JSON.stringify(configBaseline.current))throw Error('This draft changed in another window. Close and reopen it before saving.');const r=await ctrl.run('save',{matter_id:m.id,revision:w.revision,config:c});configBaseline.current=r.workflow.config;setRevision(r.workflow.revision);return r.workflow}
  const [preparing,setPreparing]=useState(false)
  useEffect(()=>{if(!s.retainer_request&&!s.retainer_preparing&&!preparing){setPreparing(true);(async()=>{try{await save();const r=await ctrl.run('prepare_engagement',{matter_id:m.id});setRevision(r.workflow.revision);setNotice('Payment email ready. Review and send.')}catch(e){setError(e.message)}finally{setPreparing(false)}})()}},[m.id])
  async function send(){if(!window.confirm('Send the retainer payment email to '+m.clients.email+'?'))return;await save();const prepared=await ctrl.run('prepare_engagement',{matter_id:m.id});setRevision(prepared.workflow.revision);const sent=await ctrl.sendMessage(prepared.workflow,'retainer_email');setNotice('Retainer payment email sent.');return sent}
  const reset=async()=>{if(!window.confirm('Check Sent Items first. Confirm no retainer email was sent and allow another attempt?'))return;return ctrl.run('reset_delivery',{matter_id:m.id,kind:'retainer_email',confirmed:true})}
  const v=values({...w,config:c},m)
  return <Dialog title={'Retainer request - '+m.name} busy={busy} onClose={()=>ctrl.setModal(null)}>
  <p><b>{m.matter_status}</b> / {m.clients?.email}</p><fieldset disabled={busy}><div className="mio-pnc-grid">{input('retainer','Retainer amount','number')}</div><Field name="Email subject"><input value={c.retainer_email_subject||''} onChange={e=>set('retainer_email_subject',e.target.value)}/></Field><Field name="Email body"><textarea rows={6} value={c.retainer_email_body||''} onChange={e=>set('retainer_email_body',e.target.value)}/></Field></fieldset>
  <div className="mio-pnc-actions"><Status title="Retainer" value={s.retainer?.status}/><Status title="Retainer email" value={s.retainer_email_delivery?.status}/></div>
  {preparing&&!s.retainer_request&&<p role="status">Preparing payment email...</p>}{s.retainer_request&&<details open><summary>Email preview</summary><p><b>{templateText(c.retainer_email_subject,v)}</b></p><EmailPreview text={templateText(c.retainer_email_body,v)}/></details>}
  {s.retainer_preparing&&<p className="mio-pnc-error">A payment-link preparation did not finish. No card charge was initiated by Mio. <button disabled={busy} onClick={()=>action(async()=>{if(window.confirm('Allow payment-link preparation to be retried? Existing matching links are reused.'))return ctrl.run('reset_preparation',{matter_id:m.id,kind:'retainer',confirmed:true})})}>Recover link preparation</button></p>}
  {s.retainer_email_delivery?.status==='sending'&&<p className="mio-pnc-error">A prior email attempt has an uncertain outcome. Check Sent Items. <button disabled={busy} onClick={()=>action(reset)}>Verified not sent: allow retry</button></p>}
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="mio-pnc-error">{error}</p>}
  <div className="mio-pnc-actions"><button disabled={busy||preparing||s.retainer_email_delivery?.status==='sent'||s.retainer_email_delivery?.status==='sending'} onClick={()=>action(send)}>Send</button><button disabled={busy} onClick={()=>action(()=>ctrl.run('refresh',{matter_id:m.id}))}>Refresh status</button></div>
  </Dialog>
}
export function MioPncSettings({control:ctrl}){
 const [c,setC]=useState(ctrl.defaults),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[idx,setIdx]=useState(0),[saved,setSaved]=useState(false)
 const cRef=useRef(c);cRef.current=c
 const set=(k,v)=>setC(x=>({...x,[k]:v})),intakes=c.intakes||DEFAULT_INTAKES,t=intakes[idx]||intakes[0]
 const editIntake=patch=>set('intakes',intakes.map(x=>x.id===t.id?{...x,...patch}:x))
 async function act(fn){setBusy(true);setMessage('');try{await fn()}catch(e){setMessage(e.message)}finally{setBusy(false)}}
 return <section className="mio-pnc-settings"><h2>PNC workflow settings</h2><p>New PNC drafts copy these defaults. Existing requests keep their saved settings and amounts.</p><fieldset disabled={busy}><div className="mio-pnc-grid">{[['retainer','Default retainer (trust)','number'],['hourly_rate','Default hourly rate','number'],['evergreen_minimum_balance','Default evergreen minimum balance','number'],['consult_fee','Default consultation fee (operating; may be blank)','number'],['duration','Default consultation duration (minutes)','number'],['time_zone','Time zone','text'],['sender_email','Sender email (billing)','text']].map(([key,name,type])=><Field key={key} name={name}><input type={type} value={c[key]??''} onChange={e=>set(key,e.target.value)}/></Field>)}</div>
 <details open><summary>Fee agreement PDF template (map fields)</summary><FeeAgreementPdfMapper supabase={ctrl.supabase} path={c.signature_pdf_path||''} fieldsJson={c.signature_pdf_fields||'[]'} onChange={(p,f)=>{const next={...cRef.current,signature_pdf_path:p,signature_pdf_fields:f};setC(next);setSaved(false);void ctrl.saveSettings(next).catch(e=>setMessage(e.message))}}/><div className="mio-pnc-actions"><button type="button" disabled={busy} onClick={()=>act(async()=>{await ctrl.saveSettings(cRef.current);setSaved(true)})}>{saved?'Template saved':'Save template'}</button>{saved&&<span role="status">Saved - new PNC drafts will use this PDF.</span>}</div></details>
 <details><summary>Email templates</summary><p>Fields: {'{{client_name}}, {{payment_link}}, {{consult_fee}}, {{retainer}}, {{signature_link}}, {{intake_section}}, {{consultation_section}}, {{consultation_date}}, {{meeting_line}}, {{location}}, {{intake_link}}'}.</p>{[['consult_subject','Consultation subject'],['consult_body','Consultation email'],['consultation_body','Consultation date wording'],['intake_body','Intake wording']].map(([k,name])=><Field key={k} name={name}><textarea rows={k.endsWith('subject')?1:5} value={c[k]||''} onChange={e=>set(k,e.target.value)}/></Field>)}</details>
 <h3>Intake forms</h3><select aria-label="Intake template to edit" value={idx} onChange={e=>setIdx(Number(e.target.value))}>{intakes.map((x,i)=><option value={i} key={x.id}>{x.name}</option>)}</select><Field name="Form title"><input value={t.name} onChange={e=>editIntake({name:e.target.value})}/></Field><Field name="Introduction"><textarea value={t.description||''} onChange={e=>editIntake({description:e.target.value})}/></Field>
 {t.questions.map((q,i)=><div className="mio-pnc-question" key={q.id||q.key}><Field name={'Question '+(i+1)}><input value={q.label} onChange={e=>editIntake({questions:t.questions.map((r,j)=>i===j?{...r,label:e.target.value}:r)})}/></Field><select aria-label={'Question '+(i+1)+' type'} value={q.type} onChange={e=>editIntake({questions:t.questions.map((r,j)=>i===j?{...r,type:e.target.value}:r)})}>{['text','textarea','email','tel','date','children'].map(type=><option key={type}>{type}</option>)}</select><label><input type="checkbox" checked={!!q.required} onChange={e=>editIntake({questions:t.questions.map((r,j)=>i===j?{...r,required:e.target.checked}:r)})}/> Required</label><button onClick={()=>editIntake({questions:t.questions.filter((_,j)=>j!==i)})}>Remove question</button></div>)}<button onClick={()=>{const id='q_'+crypto.randomUUID().replaceAll('-','');editIntake({questions:[...t.questions,{id,key:id,label:'New question',type:'textarea',required:false,group:'Case information'}]})}}>Add question</button>
 </fieldset><button disabled={busy} onClick={()=>act(async()=>{if(!(Number(c.retainer)>0))throw Error('Default retainer must be positive.');await ctrl.saveSettings(c);setMessage('PNC settings saved to Supabase.')})}>Save PNC settings</button>{message&&<p role="status">{message}</p>}</section>
}
