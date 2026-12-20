import {createClient} from '@supabase/supabase-js'
import {PUBLIC_SUPABASE_URL} from '../../src/mioSupabasePublic.js'
import {SIGNATURE_ACCOUNTS,messageWithSignature} from './signatureModel.js'
export async function loadServerSignature(account,{env=process.env,db}={}) {
 account=String(account||'').toLowerCase()
 if(!SIGNATURE_ACCOUNTS.includes(account))return null
 if(!db){if(!env.SUPABASE_SERVICE_ROLE_KEY)return null;db=createClient(env.SUPABASE_URL||PUBLIC_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})}
 const {data,error}=await db.from('mio_email_signatures').select('*').eq('account_email',account).maybeSingle()
 if(error)throw new Error('Could not load the saved signature. The email was not submitted; retry after signature settings are available.')
 return data
}
export async function signGraphMail({path,body,accessToken,fetchImpl=fetch,env=process.env,signatureFor=account=>loadServerSignature(account,{env})}) {
 if(!body?.message || !/\/sendMail(?:\?|$)/i.test(path))return body
 let account=body.message.from?.emailAddress?.address || decodeURIComponent(path.match(/\/users\/([^/?]+)/i)?.[1]||'')
 if(!account || !account.includes('@')){
  try{const token=JSON.parse(Buffer.from(String(accessToken).split('.')[1],'base64url').toString());account=token.preferred_username||token.upn||token.unique_name||''}catch{}
  if(!account){const result=await fetchImpl('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName',{headers:{Authorization:`Bearer ${accessToken}`},signal:AbortSignal.timeout(15000)});if(!result.ok)throw new Error('Could not identify the sending mailbox. Email was not submitted.');const user=await result.json();account=user.mail||user.userPrincipalName}
 }
 return {...body,message:await messageWithSignature(body.message,await signatureFor(account))}
}
