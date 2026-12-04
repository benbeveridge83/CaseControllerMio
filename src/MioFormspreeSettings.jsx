import {lazy,Suspense,useCallback,useEffect,useMemo,useState} from 'react'
import {supabase} from './supabaseClient.js'
import {normalizeRecipientList} from '../lib/formspreeNotifications.js'

const OutlookConnect=lazy(()=>import('./paralegal/OutlookConnect.jsx'))

const EMPTY={family_law_form_ids:[],personal_injury_form_ids:[],family_law_recipients:[],personal_injury_recipients:[]}

export function RecipientListEditor({label,description,values=[],draft='',onDraft,onAdd,onRemove,disabled=false}){
 return <fieldset className="mio-formspree-recipient-editor" disabled={disabled}><legend>{label}</legend>{description&&<p>{description}</p>}<div className="mio-formspree-recipient-list">{values.map(email=><div key={email}><span>{email}</span><button type="button" aria-label={`Remove ${email}`} onClick={()=>onRemove(email)}>Remove</button></div>)}</div><div className="mio-formspree-recipient-add"><input type="email" placeholder="name@example.com" aria-label={`Add ${label.toLowerCase()}`} value={draft} onChange={event=>onDraft(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();onAdd()}}}/><button type="button" onClick={onAdd}>Add recipient</button></div></fieldset>
}

export function MioFormspreeSettings({userId,onClose}){
 const [settings,setSettings]=useState(EMPTY),[formIds,setFormIds]=useState([]),[drafts,setDrafts]=useState({family_law:'',personal_injury:''}),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const load=useCallback(async()=>{
  setLoading(true);setError('')
  const [configResult,leadResult]=await Promise.all([
   supabase.from('mio_formspree_notification_settings').select('*').eq('id',true).maybeSingle(),
   supabase.from('mio_formspree_leads').select('form_id').order('submitted_at',{ascending:false}).limit(500)
  ])
  if(configResult.error){setError(configResult.error.message);setLoading(false);return}
  if(leadResult.error){setError(leadResult.error.message);setLoading(false);return}
  const saved=configResult.data||EMPTY
  setSettings({...EMPTY,...saved})
  setFormIds([...new Set([...(leadResult.data||[]).map(row=>row.form_id),...(saved.family_law_form_ids||[]),...(saved.personal_injury_form_ids||[])].filter(Boolean))])
  setLoading(false)
 },[])
 useEffect(()=>{void Promise.resolve().then(load)},[load])
 const assignment=useMemo(()=>Object.fromEntries(formIds.map(id=>[id,settings.family_law_form_ids.includes(id)?'family_law':settings.personal_injury_form_ids.includes(id)?'personal_injury':'ignore'])),[formIds,settings])
 function assign(formId,practice){setNotice('');setSettings(current=>({...current,family_law_form_ids:current.family_law_form_ids.filter(id=>id!==formId),personal_injury_form_ids:current.personal_injury_form_ids.filter(id=>id!==formId),...(practice==='ignore'?{}:{[`${practice}_form_ids`]:[...current[`${practice}_form_ids`].filter(id=>id!==formId),formId]})}))}
 function removeRecipient(practice,email){setNotice('');setSettings(current=>({...current,[`${practice}_recipients`]:current[`${practice}_recipients`].filter(value=>value!==email)}))}
 function addRecipient(practice){try{const email=normalizeRecipientList([drafts[practice]])[0];if(!email)return;setSettings(current=>({...current,[`${practice}_recipients`]:normalizeRecipientList([...current[`${practice}_recipients`],email])}));setDrafts(current=>({...current,[practice]:''}));setError('');setNotice('')}catch(reason){setError(reason.message)}}
 async function save(){
  setSaving(true);setError('');setNotice('')
  try{
   let owner=userId
   if(!owner){const {data,error}=await supabase.auth.getUser();if(error)throw error;owner=data?.user?.id}
   if(!owner)throw new Error('Sign in again before saving notification recipients.')
   const row={id:true,sender_user_id:owner,family_law_form_ids:settings.family_law_form_ids,personal_injury_form_ids:settings.personal_injury_form_ids,family_law_recipients:normalizeRecipientList(settings.family_law_recipients),personal_injury_recipients:normalizeRecipientList(settings.personal_injury_recipients),updated_at:new Date().toISOString()}
   const {data,error}=await supabase.from('mio_formspree_notification_settings').upsert(row,{onConflict:'id'}).select('*').single()
   if(error)throw error
   setSettings({...EMPTY,...data});setNotice('Formspree notification recipients saved.')
  }catch(reason){setError(reason.message)}finally{setSaving(false)}
 }
 if(loading)return <section className="mio-formspree-settings"><p>Loading Formspree notification settings…</p></section>
 return <section className="mio-formspree-settings"><header><div><h2>Formspree notification emails</h2><p>Choose which form is Family Law or Personal Injury, then choose everyone who should receive that intake’s email notification.</p></div>{onClose&&<button type="button" onClick={onClose}>Close settings</button>}</header>{error&&<p role="alert" className="mio-pnc-error">{error}</p>}{notice&&<p role="status" className="mio-formspree-notice">{notice}</p>}<div className="mio-formspree-settings-grid"><section><h3>Form assignments</h3><p>Mio found these Formspree endpoint IDs in prior submissions.</p>{formIds.length?formIds.map(id=><label className="mio-formspree-form-assignment" key={id}><code>{id}</code><select value={assignment[id]} onChange={event=>assign(id,event.target.value)}><option value="ignore">Do not notify</option><option value="family_law">Family Law</option><option value="personal_injury">Personal Injury</option></select></label>):<p>No Formspree submissions have arrived yet. After each form receives a submission, its endpoint ID will appear here.</p>}</section><section><RecipientListEditor label="Family law recipients" description="These people receive only Family Law intake notifications." values={settings.family_law_recipients} draft={drafts.family_law} onDraft={value=>setDrafts(current=>({...current,family_law:value}))} onAdd={()=>addRecipient('family_law')} onRemove={email=>removeRecipient('family_law',email)} disabled={saving}/><RecipientListEditor label="Personal injury recipients" description="These people receive only Personal Injury intake notifications." values={settings.personal_injury_recipients} draft={drafts.personal_injury} onDraft={value=>setDrafts(current=>({...current,personal_injury:value}))} onAdd={()=>addRecipient('personal_injury')} onRemove={email=>removeRecipient('personal_injury',email)} disabled={saving}/></section></div><div className="mio-formspree-sender-note"><strong>Sending Outlook account</strong><Suspense fallback={<span>Checking Outlook connection…</span>}><OutlookConnect/></Suspense><p>Notifications are sent from the Outlook account connected to the Mio user who last saves these settings.</p></div><button type="button" className="primary" disabled={saving} onClick={save}>{saving?'Saving…':'Save notification settings'}</button></section>
}
