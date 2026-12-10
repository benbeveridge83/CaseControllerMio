import {cleanReplyHtml} from '../../lib/email/replyModel.js'
import {inlineMailImages,SIGNATURE_ACCOUNTS} from '../../lib/email/signatureModel.js'
export async function loadSignatures(db) {
 const {data,error}=await db.from('mio_email_signatures').select('*')
 if(error)throw new Error('Could not load shared email signatures. Try again before sending.')
 return Object.fromEntries((data||[]).filter(r=>SIGNATURE_ACCOUNTS.includes(r.account_email)).map(r=>[r.account_email,{...r,html:cleanReplyHtml(r.html)}]))
}
export async function saveSignature(db,userId,account,values) {
 if(!SIGNATURE_ACCOUNTS.includes(account))throw new Error('Choose a supported sending account.')
 const html=cleanReplyHtml(values.html);await inlineMailImages(html)
 const row={account_email:account,html,auto_new:values.auto_new!==false,auto_reply:values.auto_reply!==false,updated_by:userId,updated_at:new Date().toISOString()}
 const {data,error}=await db.from('mio_email_signatures').upsert(row,{onConflict:'account_email'}).select('*').single()
 if(error||!data)throw new Error('Could not confirm the saved signature. Keep this editor open and retry.')
 window.dispatchEvent(new Event('mio-email-signatures-changed'));return data
}
