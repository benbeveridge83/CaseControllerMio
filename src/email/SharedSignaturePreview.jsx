import {useEffect,useState} from 'react'
import {supabase} from '../supabaseClient.js'
import {loadSignatures} from './signatureClient.js'
import {signaturePreview} from '../../lib/email/signatureModel.js'
export default function SharedSignaturePreview({accountEmail,bodyHtml,onReady}) {
 const [record,setRecord]=useState(null),[error,setError]=useState(''),[loaded,setLoaded]=useState(false)
 useEffect(()=>{let active=true;const reload=()=>{setLoaded(false);onReady?.(false);loadSignatures(supabase).then(all=>{if(active){setRecord(all[String(accountEmail||'').toLowerCase()]||null);setLoaded(true);setError('');onReady?.(true)}}).catch(e=>{if(active){setError(e.message);onReady?.(false)}})};reload();window.addEventListener('mio-email-signatures-changed',reload);return()=>{active=false;window.removeEventListener('mio-email-signatures-changed',reload)}},[accountEmail])
 return <section className="mio-shared-signature-preview"><h3>Full email preview</h3>{error&&<p role="alert">{error}</p>}{!loaded&&!error&&<p role="status">Loading the saved sender signature…</p>}{loaded&&<><iframe title="Signing invitation with saved email signature" sandbox="" srcDoc={signaturePreview(bodyHtml,record?.auto_new===false?null:record)}/>{!record?.html&&<p>No signature has been saved for {accountEmail}. Configure it in Settings → Email signatures.</p>}</>}</section>
}
