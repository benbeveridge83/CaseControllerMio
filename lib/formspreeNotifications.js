const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/
const text=value=>String(value??'').trim()

export function normalizeRecipientList(values=[]){
 const list=(Array.isArray(values)?values:String(values).split(/[;,\n]/)).map(value=>text(value).toLowerCase()).filter(Boolean)
 const invalid=list.find(value=>!EMAIL.test(value))
 if(invalid)throw new Error(`${invalid} is not a valid email address.`)
 return [...new Set(list)]
}

function formIds(settings,key){return (Array.isArray(settings?.[key])?settings[key]:[]).map(text).filter(Boolean)}

export function practiceForLead(lead={},settings={}){
 const formId=text(lead.form_id)
 if(formIds(settings,'family_law_form_ids').includes(formId))return 'family_law'
 if(formIds(settings,'personal_injury_form_ids').includes(formId))return 'personal_injury'
 const signal=`${text(lead.matter_kind)} ${text(lead.family_type)}`.toLowerCase()
 if(/personal\s*injury|auto\s*(?:accident|collision)|car\s*(?:accident|wreck)|accident|collision|injur|wrongful\s*death|\bpi\b/.test(signal))return 'personal_injury'
 if(/family|divorce|custody|sapcr|modif|enforcement|child|protective\s*order|grandparent|adoption/.test(signal))return 'family_law'
 return 'unknown'
}

function line(label,value){return text(value)?`${label}: ${text(value)}`:''}

export function notificationForLead(lead={},settings={}){
 if(text(lead.status).toLowerCase()==='spam')return null
 const practice=practiceForLead(lead,settings)
 if(practice==='unknown')return null
 const recipients=normalizeRecipientList(settings[`${practice}_recipients`]||[])
 if(!recipients.length)return null
 const label=practice==='personal_injury'?'personal injury':'family law'
 const name=text(lead.full_name)||text(lead.email)||'Website inquiry'
 const body=[
  `A new ${label} website intake was submitted.`,
  '',line('Name',lead.full_name),line('Email',lead.email),line('Phone',lead.phone),line('County',lead.county),
  line('Matter',lead.matter_kind||lead.family_type),line('Message',lead.message),'','Open Mio: https://case-controller-mio.vercel.app/#formspree'
 ].filter((value,index,array)=>value!==''||array[index-1]!==''||index===1).join('\n').trim()
 return {practice,recipients,subject:`New ${label} intake — ${name}`,body}
}

export async function deliverFormspreeNotification({lead={},settings={},loadToken,refreshToken,saveToken,send,update=async()=>{}}={}){
 if(text(lead.notification_state)==='sent')return {status:'already_sent'}
 const notice=notificationForLead(lead,settings)
 if(!notice)return {status:'skipped'}
 try{
  if(!settings.sender_user_id)throw new Error('Choose the Outlook sender in Formspree notification settings.')
  let token=await loadToken?.(settings.sender_user_id)
  if(!token)throw new Error('Connect Outlook in Mio before sending Formspree notification emails.')
  if(!token.accessToken||!token.expiresAt||Date.parse(token.expiresAt)<=Date.now()+120000){
   if(!token.refreshToken||!refreshToken)throw new Error('Reconnect Outlook in Mio before sending Formspree notification emails.')
   token=await refreshToken(token)
   await saveToken?.(settings.sender_user_id,token)
  }
  const message={
   subject:notice.subject,
   body:{contentType:'Text',content:notice.body},
   toRecipients:notice.recipients.map(address=>({emailAddress:{address}}))
  }
  if(EMAIL.test(text(lead.email)))message.replyTo=[{emailAddress:{address:text(lead.email),name:text(lead.full_name)||undefined}}]
  await send({accessToken:token.accessToken,message})
  const patch={notification_state:'sent',notification_error:null,notification_recipients:notice.recipients,notification_practice:notice.practice,notified_at:new Date().toISOString()}
  await update(patch)
  return {status:'sent',...notice}
 }catch(error){
  const message=text(error?.message)||'Formspree notification email failed.'
  await update({notification_state:'failed',notification_error:message,notification_recipients:notice.recipients,notification_practice:notice.practice})
  throw error
 }
}
