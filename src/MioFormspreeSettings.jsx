import {lazy,Suspense,useEffect,useState} from 'react'
import {supabase} from './supabaseClient.js'
import {normalizeRecipientList,practiceForLead} from '../lib/formspreeNotifications.js'

const OutlookConnect=lazy(()=>import('./paralegal/OutlookConnect.jsx'))
const PRACTICES={family_law:'Family law',personal_injury:'Personal injury'}
const EMPTY={family_law_form_ids:[],personal_injury_form_ids:[],family_law_recipients:[],personal_injury_recipients:[]}
const EMPTY_DRAFTS={family_law:'',personal_injury:''}

export function RecipientListEditor({label,values=[],savedValues=values,draft='',onDraft,onAdd,onRemove,disabled=false}){
 return <fieldset className="mio-formspree-recipient-editor" disabled={disabled}>
  <legend>{label}</legend>
  {values.length===0&&<p>{savedValues.length?'Recipient removals pending save.':'No Mio recipients saved.'}</p>}
  <div className="mio-formspree-recipient-list">
   {values.map(email=><div key={email}>
    <span>{email} <small>{savedValues.includes(email)?'Saved':'Pending save'}</small></span>
    <button type="button" aria-label={`Remove ${email}`} onClick={()=>onRemove(email)}>Remove</button>
   </div>)}
  </div>
  <div className="mio-formspree-recipient-add">
   <input type="email" placeholder="name@example.com" aria-label={`Add ${label.toLowerCase()}`} value={draft} onChange={event=>onDraft(event.target.value)} onKeyDown={event=>{
    if(event.key==='Enter'){event.preventDefault();onAdd()}
   }}/>
   <button type="button" onClick={onAdd}>Add recipient</button>
  </div>
 </fieldset>
}

export function FormRouting({forms,settings,onAssign,disabled=false}){
 const hasSharedForm=forms.some(({practices})=>practices.size===2)
 return <section>
  <h3>Website form routing</h3>
  <p>{hasSharedForm?'The same website form receives Family Law and Personal Injury inquiries. Mio routes each submission using the practice area selected on the form.':'Mio uses the practice area selected on each submission unless a form has an override.'}</p>
  {forms.length>0&&<details>
   <summary>Formspree IDs and routing overrides</summary>
   {forms.map(({id,practices})=>{
    const assignment=Object.keys(PRACTICES).find(practice=>settings[`${practice}_form_ids`].includes(id))||'automatic'
    const shared=practices.size===2
    const label=shared?'Shared website intake form':practices.size===1?`${PRACTICES[[...practices][0]]} intake form`:'Website intake form'
    return <div key={id}>
     <label className="mio-formspree-form-assignment">
      <span>{label} <small>({id})</small></span>
      <select value={assignment} onChange={event=>onAssign(id,event.target.value)} disabled={disabled||(shared&&assignment==='automatic')}>
       <option value="automatic">Use submission’s practice area</option>
       {Object.entries(PRACTICES).filter(([practice])=>!shared||practice===assignment).map(([practice,name])=><option key={practice} value={practice}>Always use {name}</option>)}
      </select>
     </label>
     {shared&&assignment!=='automatic'&&<p role="alert">This override sends both practice areas to the same recipient list. Choose “Use submission’s practice area” to route them separately.</p>}
    </div>
   })}
  </details>}
 </section>
}

export function MioFormspreeSettings({userId,onClose}){
 const [settings,setSettings]=useState(null)
 const [saved,setSaved]=useState(null)
 const [forms,setForms]=useState([])
 const [drafts,setDrafts]=useState(EMPTY_DRAFTS)
 const [loading,setLoading]=useState(true)
 const [saving,setSaving]=useState(false)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')

 useEffect(()=>{
  let active=true
  async function load(){
   try{
    const [configResult,leadResult]=await Promise.all([
     supabase.from('mio_formspree_notification_settings').select('*').eq('id',true).maybeSingle(),
     supabase.from('mio_formspree_leads').select('form_id,matter_kind,family_type').neq('status','spam').order('submitted_at',{ascending:false}).limit(500)
    ])
    if(configResult.error)throw configResult.error
    if(!active)return
    const current={...EMPTY,...configResult.data}
    setSettings(current)
    setSaved(current)
    if(leadResult.error){
     setError('Could not load the form routing history. Saved recipients are shown below.')
     return
    }
    const knownForms=new Map([...current.family_law_form_ids,...current.personal_injury_form_ids].map(id=>[id,new Set()]))
    for(const lead of leadResult.data||[]){
     if(!lead.form_id||lead.form_id==='unknown')continue
     if(!knownForms.has(lead.form_id))knownForms.set(lead.form_id,new Set())
     const practice=practiceForLead(lead)
     if(practice!=='unknown')knownForms.get(lead.form_id).add(practice)
    }
    setForms(Array.from(knownForms,([id,practices])=>({id,practices})))
   }catch(reason){
    if(active)setError(reason.message)
   }finally{
    if(active)setLoading(false)
   }
  }
  void load()
  return()=>{active=false}
 },[])

 function assign(formId,practice){
  setNotice('')
  setSettings(current=>{
   const next={...current}
   for(const name of Object.keys(PRACTICES)){
    const key=`${name}_form_ids`
    next[key]=current[key].filter(id=>id!==formId)
    if(name===practice)next[key].push(formId)
   }
   return next
  })
 }

 function removeRecipient(practice,email){
  setNotice('')
  const key=`${practice}_recipients`
  setSettings(current=>({...current,[key]:current[key].filter(value=>value!==email)}))
 }

 function addRecipient(practice){
  const key=`${practice}_recipients`
  try{
   const values=normalizeRecipientList([...settings[key],drafts[practice]])
   setSettings(current=>({...current,[key]:values}))
   setDrafts(current=>({...current,[practice]:''}))
   setError('')
   setNotice('')
  }catch(reason){setError(reason.message)}
 }

 async function save(){
  if(saving||!settings)return
  setSaving(true)
  setError('')
  setNotice('')
  try{
   const row={
    id:true,
    family_law_form_ids:settings.family_law_form_ids,
    personal_injury_form_ids:settings.personal_injury_form_ids,
    family_law_recipients:normalizeRecipientList([...settings.family_law_recipients,drafts.family_law]),
    personal_injury_recipients:normalizeRecipientList([...settings.personal_injury_recipients,drafts.personal_injury]),
    updated_at:new Date().toISOString()
   }
   let owner=userId
   if(!owner){
    const {data,error}=await supabase.auth.getUser()
    if(error)throw error
    owner=data?.user?.id
   }
   if(!owner)throw new Error('Sign in again before saving notification recipients.')
   row.sender_user_id=owner
   const table=supabase.from('mio_formspree_notification_settings')
   const write=saved.updated_at?table.update(row).eq('id',true).eq('updated_at',saved.updated_at):table.insert(row)
   const {data,error}=await write.select('*').maybeSingle()
   if(error&&error.code!=='23505')throw error
   if(!data)throw new Error('Notification settings changed in another session. Reopen Settings to load the current recipients before saving.')
   const current={...EMPTY,...data}
   setSettings(current)
   setSaved(current)
   setDrafts(EMPTY_DRAFTS)
   setNotice('Mio notification recipients saved.')
  }catch(reason){setError(reason.message)}finally{setSaving(false)}
 }

 const dirty=settings!==saved||Object.values(drafts).some(value=>value.trim())
 return <section className="mio-formspree-settings">
  <header>
   <div><h2>Formspree notification emails</h2><p>Manage the emails Mio sends through Outlook. Formspree’s own notification emails are managed in Formspree.</p></div>
   {onClose&&<button type="button" onClick={onClose} disabled={saving}>Close settings</button>}
  </header>
  {loading&&<p role="status">Loading saved notification settings…</p>}
  {error&&<p role="alert" className="mio-pnc-error">{settings?error:`Could not load saved notification settings. ${error}`}</p>}
  {notice&&<p role="status" className="mio-formspree-notice">{notice}</p>}
  {settings&&<>
   <div className="mio-formspree-settings-grid">
    <FormRouting forms={forms} settings={settings} onAssign={assign} disabled={saving}/>
    <section>
     {Object.entries(PRACTICES).map(([practice,name])=><RecipientListEditor key={practice}
      label={`${name} recipients`}
      values={settings[`${practice}_recipients`]}
      savedValues={saved[`${practice}_recipients`]}
      draft={drafts[practice]}
      onDraft={value=>{setDrafts(current=>({...current,[practice]:value}));setNotice('')}}
      onAdd={()=>addRecipient(practice)}
      onRemove={email=>removeRecipient(practice,email)}
      disabled={saving}
     />)}
    </section>
   </div>
   <div className="mio-formspree-sender-note">
    <strong>Sending Outlook account</strong>
    <Suspense fallback={<span>Checking Outlook connection…</span>}><OutlookConnect/></Suspense>
    <p>Mio uses the Outlook connection of the person who last saves these settings.</p>
   </div>
   {dirty&&<p role="status">Unsaved notification changes.</p>}
   <button type="button" className="primary" disabled={saving||!dirty} onClick={save}>{saving?'Saving…':'Save notification settings'}</button>
  </>}
 </section>
}
