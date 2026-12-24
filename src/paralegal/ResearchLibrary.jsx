import {useState} from 'react'
import {supabase} from '../supabaseClient'
import {RESEARCH_BUCKET,RESEARCH_CATEGORIES,uploadResearchPdf} from './privateResearch'
export default function ResearchLibrary({documents=[],onRefresh,onOnly,disabled}){
 const [file,setFile]=useState(null),[title,setTitle]=useState(''),[category,setCategory]=useState('CLE / seminar')
 const [relatedCase,setRelatedCase]=useState(''),[issues,setIssues]=useState(''),[relief,setRelief]=useState('')
 const [status,setStatus]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 async function upload(e){
  e.preventDefault();setBusy(true);setError('');setStatus('Extracting searchable PDF text…')
  try{await uploadResearchPdf(supabase,{file,title,category,relatedCase,issues,relief},(n,total)=>setStatus('Reading page '+n+' of '+total))
    setStatus('PDF indexed and ready to search.');setFile(null);setTitle('');setRelatedCase('');setIssues('');setRelief('');e.target.reset();await onRefresh()
  }catch(e){setError(e.message);setStatus('')}finally{setBusy(false)}
 }
 async function remove(doc){
  if(!window.confirm('Remove this PDF and its searchable text from your library?'))return
  setBusy(true);setError('')
  try{const {data:{user}}=await supabase.auth.getUser();if(!user)throw new Error('Sign in first.')
    const {error:e}=await supabase.storage.from(RESEARCH_BUCKET).remove([user.id+'/'+doc.id+'.pdf']);if(e)throw e
    const {error:d}=await supabase.from('mio_research_documents').delete().eq('id',doc.id);if(d)throw d
    await onRefresh()
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <details className="cs-library"><summary>My Research Library ({documents.length} PDFs)</summary>
  <p className="cs-meta">Private to your account. Upload materials you are permitted to retain. Searchable-text PDFs up to 20 MB and 500 pages; scans require OCR. AI search sends selected excerpts to Mio's configured model.</p>
  <form className="cs-query" onSubmit={upload}>
   <label>PDF <input type="file" accept=".pdf,application/pdf" required disabled={busy||disabled} onChange={e=>{const f=e.target.files?.[0];setFile(f||null);setTitle(f?.name.replace(/\.pdf$/i,'').slice(0,240)||'')}}/></label>
   <label>Document title <input value={title} onChange={e=>setTitle(e.target.value)} required maxLength={240}/></label>
   <label>Collection <select value={category} onChange={e=>setCategory(e.target.value)}>{RESEARCH_CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></label>
   <details><summary>Case, issues and requested relief (optional)</summary>
    <label>Related case / docket <input value={relatedCase} maxLength={300} onChange={e=>setRelatedCase(e.target.value)}/></label>
    <label>Issues presented <textarea value={issues} maxLength={3000} rows={2} onChange={e=>setIssues(e.target.value)}/></label>
    <label>Requested relief <textarea value={relief} maxLength={3000} rows={2} onChange={e=>setRelief(e.target.value)}/></label>
   </details>
   <button className="cs-primary" disabled={busy||disabled||!file||!title.trim()}>{busy?'Working…':'Upload and index PDF'}</button>
  </form>
  {status&&<p role="status">{status}</p>}{error&&<p className="cs-error" role="alert">{error}</p>}
  <div className="cs-actions"><button disabled={disabled||busy||!documents.length} onClick={onOnly}>Search only my PDFs</button></div>
  {documents.map(d=><div className="cs-library-row" key={d.id}><div><strong>{d.title}</strong><div className="cs-meta">{d.category} · {d.page_count} pages {d.related_case?' · '+d.related_case:''}</div>{d.issues&&<p>Issues: {d.issues}</p>}{d.requested_relief&&<p>Requested relief: {d.requested_relief}</p>}</div><button disabled={busy||disabled} onClick={()=>remove(d)}>Remove</button></div>)}
 </details>
}
