import {useEffect,useRef,useState} from 'react'
import {supabase} from '../supabaseClient'
import {COURTS, TOPICS, EMPTY_FILTERS, searchArgs} from '../../lib/paralegal/caseSearch.js'
import {createCaseOpinionPdf} from './caseOpinionPdf.js'
import './caseSearch.css'

const PAGE_SIZE=20
const typeName = type => ({'020lead':'Lead opinion','010combined':'Combined opinion','030concurrence':'Concurrence','040dissent':'Dissent','050addendum':'Addendum','060remittitur':'Remittitur','070rehearing':'Rehearing','080onthemerits':'On the merits','090onmotiontostrike':'On motion to strike','100trialcourt':'Trial court'}[type] || type)
function Highlight({value=''}) {
  return value.split(/(\[\[[\s\S]*?\]\])/g).map((part,i)=>part.startsWith('[[')&&part.endsWith(']]')?<mark key={i}>{part.slice(2,-2)}</mark>:part)
}
async function rpc(name,args) {
  const {data,error}=await supabase.rpc(name,args)
  if(error) throw new Error(error.message || 'Case Search is unavailable.')
  return data
}
async function aiRequest(message,filters) {
  const {data:{session}}=await supabase.auth.getSession()
  if(!session?.access_token) throw new Error('Sign in to Mio first.')
  const response=await fetch('/api/paralegal?action=case_search_ai',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({message,filters})})
  const data=await response.json()
  if(!response.ok||!data.ok) throw new Error(data.error||'AI Case Search failed.')
  return data
}
function saveBlob(blob,opinion,extension) {
  const url=URL.createObjectURL(blob)
  const a=document.createElement('a');a.href=url;a.download=(opinion.title||'opinion').replace(/[^\w .-]/g,'_').slice(0,100)+extension;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function downloadOpinion(opinion) {
  const text=[opinion.title,opinion.citation,opinion.court,opinion.decided_on,opinion.source_url,'Imported opinion text (not an official PDF)', '',opinion.body].filter(v=>v!==null).join('\n')
  saveBlob(new Blob([text],{type:'text/plain;charset=utf-8'}),opinion,'.txt')
}
function OpinionReader({opinion,queries,onClose,onOpen}) {
  const [detail,setDetail]=useState(null)
  const [error,setError]=useState('')
  const [relationships,setRelationships]=useState(null)
  const [direction,setDirection]=useState('')
  const [linkBusy,setLinkBusy]=useState(false)
  const [match,setMatch]=useState(0)
  const [pdfBusy,setPdfBusy]=useState(false)
  const bodyRef=useRef(null)
  useEffect(()=>{
    let active=true
    rpc('mio_case_search_opinion',{p_id:opinion.id,p_queries:queries}).then(value=>{
      if(active) {if(value)setDetail(value);else setError('Opinion unavailable.')}
    }).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[opinion.id,queries])
  useEffect(()=>{
    if(detail) bodyRef.current?.querySelector('mark')?.scrollIntoView({block:'center'})
  },[detail])
  function jump(delta) {
    const nodes=bodyRef.current?.querySelectorAll('mark')||[]
    if(!nodes.length)return
    const next=(match+delta+nodes.length)%nodes.length
    setMatch(next);nodes[next].scrollIntoView({block:'center',behavior:'smooth'})
  }
  async function downloadPdf() {
    setPdfBusy(true);setError('')
    try {saveBlob(new Blob([await createCaseOpinionPdf(detail)],{type:'application/pdf'}),detail,'.pdf')}
    catch(e){setError('PDF export failed: '+e.message)}finally{setPdfBusy(false)}
  }
  async function citations(next,offset=0) {
    setDirection(next);setLinkBusy(true);setError('');setRelationships(null)
    try {setRelationships({...await rpc('mio_case_search_citations',{p_id:opinion.id,p_direction:next,p_offset:offset}),offset})}
    catch(e){setError(e.message)}finally{setLinkBusy(false)}
  }
  return <section className="cs-reader" aria-label="Opinion reader">
    <div className="cs-reader-top"><button onClick={onClose}>← Back to results</button><a href={opinion.source_url} target="_blank" rel="noreferrer">Original source ↗</a></div>
    <h2>{opinion.title}</h2><p className="cs-meta">{[opinion.citation,opinion.court,opinion.decided_on,typeName(opinion.opinion_type)].filter(Boolean).join(' · ')}</p>
    <div className="cs-actions">
      <button disabled={!detail} onClick={()=>downloadOpinion(detail)}>Download opinion (.txt)</button>
      <button disabled={!detail||pdfBusy} onClick={downloadPdf}>{pdfBusy?'Preparing PDF…':'Download PDF'}</button>
      <button disabled={!detail} onClick={()=>window.print()}>Print</button>
      <button disabled={linkBusy} aria-pressed={direction==='cited_by'} onClick={()=>citations('cited_by')}>Cited by</button>
      <button disabled={linkBusy} aria-pressed={direction==='cites'} onClick={()=>citations('cites')}>Cases cited</button>
    </div>
    {error&&<p role="alert" className="cs-error">{error}</p>}
    {linkBusy&&<p role="status">Finding reporter citation matches…</p>}
    {relationships&&<div className="cs-relations">
      <h3>{direction==='cited_by'?'Opinions citing this case':'Opinions cited by this case'} ({relationships.total})</h3>
      <p className="cs-meta">Possible reporter-citation matches in the imported collection only; not a verified citator or subsequent-treatment check.</p>
      {relationships.rows.map(row=><div key={row.id}><button className="cs-link" onClick={()=>onOpen(row)}>{row.title}</button><div className="cs-meta">{row.citation} · {row.court} · {row.decided_on}</div></div>)}
      {!relationships.total&&<p>No local citation matches. The opinion may lack an indexed reporter citation.</p>}
      <div className="cs-actions"><button disabled={!relationships.offset} onClick={()=>citations(direction,relationships.offset-25)}>Previous</button><button disabled={relationships.offset+25>=relationships.total} onClick={()=>citations(direction,relationships.offset+25)}>Next</button><button onClick={()=>{setRelationships(null);setDirection('')}}>Close citations</button></div>
    </div>}
    {!detail&&!error&&<p role="status">Loading full opinion…</p>}
    {detail&&<><div className="cs-actions"><button onClick={()=>jump(-1)}>Previous match</button><button onClick={()=>jump(1)}>Next match</button><span className="cs-meta">Highlighted indexed search terms</span></div>
      <article className="cs-opinion-text" ref={bodyRef}><Highlight value={detail.highlighted}/></article></>}
  </section>
}
export default function CaseSearch() {
  const [mode,setMode]=useState('boolean')
  const [filters,setFilters]=useState(EMPTY_FILTERS)
  const [catalog,setCatalog]=useState(null)
  const [catalogError,setCatalogError]=useState('')
  const [query,setQuery]=useState('')
  const [refine,setRefine]=useState('')
  const [question,setQuestion]=useState('')
  const [steps,setSteps]=useState([])
  const [result,setResult]=useState(null)
  const [aiResult,setAiResult]=useState(null)
  const [page,setPage]=useState(0)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [selected,setSelected]=useState(null)
  const [readerQueries,setReaderQueries]=useState([])
  useEffect(()=>{let active=true;rpc('mio_case_search_catalog').then(data=>active&&setCatalog(data)).catch(e=>active&&setCatalogError(e.message));return()=>{active=false}},[])
  function updateFilters(patch) {
    setFilters(current=>({...current,...patch}));setResult(null);setAiResult(null);setSelected(null);setError('');setPage(0)
  }
  function toggle(key,value) {updateFilters({[key]:filters[key].includes(value)?filters[key].filter(x=>x!==value):[...filters[key],value]})}
  function toggleGroup(values) {
    const all=values.every(c=>filters.courts.includes(c))
    updateFilters({courts:all?filters.courts.filter(c=>!values.includes(c)):[...new Set([...filters.courts,...values])]})
  }
  async function run(expressions,nextPage=0, nextFilters=filters) {
    setBusy(true);setError('');setSelected(null)
    try {
      const args=searchArgs(expressions,nextFilters,nextPage,PAGE_SIZE)
      const data=await rpc('mio_case_search',args)
      setResult(data);setSteps(expressions);setPage(nextPage);setRefine('')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function runAI(nextFilters=filters) {
    setBusy(true);setError('');setSelected(null);setAiResult(null)
    try {searchArgs([],nextFilters);setAiResult(await aiRequest(question,nextFilters))}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  function openOpinion(row,expressions) {
    setReaderQueries(searchArgs(expressions,filters).p_queries);setSelected(row)
  }
  const appellate=COURTS.slice(2)
  const active=mode==='boolean'?result:aiResult
  const rows=mode==='boolean'?result?.rows:aiResult?.sources
  return <div className="cs">
    <header className="cs-heading"><div><h1>Case Search</h1><p>Texas opinions {catalog?'· '+Number(catalog.total).toLocaleString()+' indexed opinions':''}</p></div></header>
    {catalogError&&<p className="cs-error" role="alert">Opinion catalog unavailable: {catalogError}</p>}
    <div className="cs-layout">
      <aside className="cs-filters" aria-label="Search filters"><div className="cs-filter-heading"><h2>Filters</h2><button disabled={busy} onClick={()=>updateFilters(EMPTY_FILTERS)}>Clear all</button></div>
      <fieldset disabled={busy}><legend>Courts</legend>
        <label><input type="checkbox" checked={filters.courts.includes(COURTS[0])} onChange={()=>toggle('courts',COURTS[0])}/> Supreme Court of Texas</label>
        <label><input type="checkbox" checked={filters.courts.includes(COURTS[1])} onChange={()=>toggle('courts',COURTS[1])}/> Court of Criminal Appeals</label>
        <label><input type="checkbox" checked={appellate.every(c=>filters.courts.includes(c))} onChange={()=>toggleGroup(appellate)}/> All Courts of Appeals</label>
        <details><summary>Individual appellate districts</summary>{appellate.map((c,i)=><label key={c}><input type="checkbox" checked={filters.courts.includes(c)} onChange={()=>toggle('courts',c)}/> District {i+1}</label>)}</details>
      </fieldset>
      <fieldset disabled={busy}><legend>Decision year</legend><div className="cs-years"><label>From<input type="number" min="1840" max="9999" placeholder={catalog?.firstYear||'1840'} value={filters.fromYear} onChange={e=>updateFilters({fromYear:e.target.value})}/></label><label>To<input type="number" min="1840" max="9999" placeholder={catalog?.lastYear||'Any'} value={filters.toYear} onChange={e=>updateFilters({toYear:e.target.value})}/></label></div></fieldset>
      <fieldset disabled={busy}><legend>Practice area</legend><p className="cs-meta">Keyword-based classification; areas may overlap.</p>{TOPICS.map(([id,name])=><label key={id}><input type="checkbox" checked={filters.topics.includes(id)} onChange={()=>toggle('topics',id)}/> {name}</label>)}</fieldset>
      {!!catalog?.types?.length&&<fieldset disabled={busy}><legend>Opinion type</legend>{catalog.types.map(t=><label key={t}><input type="checkbox" checked={filters.types.includes(t)} onChange={()=>toggle('types',t)}/> {typeName(t)}</label>)}</fieldset>}
      </aside>
      <section className="cs-workspace">
        <div className="cs-tabs" role="group" aria-label="Search mode">{[['boolean','Boolean Search'],['ai','AI Case Search']].map(([id,label])=><button key={id} disabled={busy} aria-pressed={mode===id} onClick={()=>{setMode(id);setSelected(null);setError('')}}>{label}</button>)}</div>
        {mode==='boolean'?<><form onSubmit={e=>{e.preventDefault();run(query.trim()?[query.trim()]:[])}} className="cs-query">
          <label htmlFor="cs-query">Search opinions</label><div className="cs-input-row"><input id="cs-query" value={query} maxLength={600} onChange={e=>setQuery(e.target.value)} placeholder={'"child support" AND (gift OR inheritance)'} disabled={busy}/><button className="cs-primary" disabled={busy}>Search</button></div>
          <p className="cs-meta">AND · OR · NOT · parentheses · quoted phrases · trailing * · implicit AND. Blank search browses the filtered collection.</p>
        </form>
        {!!steps.length&&<div className="cs-chain"><span>Search steps</span>{steps.map((s,i)=><button key={i} disabled={busy} title="Remove this search step" onClick={()=>{const next=steps.filter((_,j)=>j!==i);setQuery(next[0]||'');run(next)}}>{i?'AND ':''}{s} ×</button>)}</div>}
        {!!steps.length&&!result&&<button disabled={busy} onClick={()=>run(steps)}>Apply filters to current search steps</button>}
        {result&&<form className="cs-input-row cs-refine" onSubmit={e=>{e.preventDefault();if(refine.trim())run([...steps,refine.trim()])}}><input aria-label="Search within results" placeholder="Search within these results…" value={refine} onChange={e=>setRefine(e.target.value)} maxLength={600} disabled={busy}/><button disabled={busy||!refine.trim()||steps.length>=12}>Refine results</button></form>}
        </>:<form className="cs-query" onSubmit={e=>{e.preventDefault();runAI()}}><label htmlFor="cs-ai">Ask a legal research question</label><textarea id="cs-ai" rows={4} value={question} maxLength={5000} onChange={e=>setQuestion(e.target.value)} disabled={busy} placeholder="What Texas cases address a parent’s failure to follow a possession order?"/><p className="cs-meta">AI uses the selected filters and indexed opinions. Do not include confidential client facts.</p><button className="cs-primary" disabled={busy||!question.trim()}>Search with AI</button></form>}
        {busy&&<p role="status">Searching the opinion index…</p>}{error&&<p role="alert" className="cs-error">{error}</p>}
        {selected?<OpinionReader key={selected.id} opinion={selected} queries={readerQueries} onClose={()=>setSelected(null)} onOpen={setSelected}/>:<>
        {aiResult&&mode==='ai'&&<div className="cs-ai-answer"><h2>AI research summary</h2><p className="cs-meta">Generated search: {aiResult.expression}</p><p style={{whiteSpace:'pre-wrap'}}>{aiResult.text}</p><button disabled={busy} onClick={()=>{setMode('boolean');setQuery(aiResult.expression);run([aiResult.expression])}}>View all matching cases in Boolean Search</button></div>}
        <div className="cs-result-heading"><div><h2>{active?Number(active.total).toLocaleString()+' matching opinions':'Search results'}</h2>{mode==='ai'&&aiResult&&<p className="cs-meta">AI reviewed up to 12 of these opinions.</p>}</div>
          <label>Sort <select disabled={busy} value={filters.sort} onChange={e=>{const next={...filters,sort:e.target.value};setFilters(next);if(mode==='boolean'){setAiResult(null);if(result)run(steps,0,next)}else{setResult(null);if(aiResult)runAI(next)}}}><option value="relevance">Relevance</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label></div>
        <p className="cs-meta">Imported collection, not a complete or verified citator. Verify opinions and subsequent treatment before relying on them.</p>
        {active&&!rows?.length&&<p>No matching opinions. Try broader terms or remove a filter.</p>}
        {!active&&!busy&&<p className="cs-empty">Enter a search or browse by selecting filters.</p>}
        {rows?.map(row=><article className="cs-result" key={row.id}><button className="cs-link cs-case-title" onClick={()=>openOpinion(row,mode==='boolean'?steps:[aiResult.expression])}>{row.sourceNumber?'['+row.sourceNumber+'] ':''}{row.title}</button><div className="cs-meta">{[row.citation,row.court,row.decided_on,typeName(row.opinion_type)].filter(Boolean).join(' · ')}</div><p><Highlight value={row.excerpt}/></p><button className="cs-link" onClick={()=>openOpinion(row,mode==='boolean'?steps:[aiResult.expression])}>Read opinion and citation links →</button></article>)}
        {mode==='boolean'&&result?.total>0&&<div className="cs-pagination"><button disabled={busy||page===0} onClick={()=>run(steps,page-1)}>Previous</button><span>{page*PAGE_SIZE+1}–{Math.min((page+1)*PAGE_SIZE,result.total)} of {result.total}</span><button disabled={busy||(page+1)*PAGE_SIZE>=result.total} onClick={()=>run(steps,page+1)}>Next</button></div>}
        </>}
      </section>
    </div>
  </div>
}
