import {useEffect,useRef,useState} from 'react'
import {supabase} from '../supabaseClient'
import {COURTS, TOPICS, CASE_TAGS, FAMILY_ISSUE_GROUPS, ENFORCED_ORDER_TAGS, MARITAL_HISTORY_TAGS, familyFacetNames, ORIGIN_TYPES, TRIAL_ACTION_TYPES, DISCOVERY_DISPUTE_TAGS, RELIEF_NOTICE_TAGS, PROPERTY_CLAIM_GROUPS, RULE_FAMILIES, EXHIBIT_ISSUE_TYPES, EXHIBIT_TYPES, postureSummary, isCaseFacet, PROCEEDING_TYPES, proceedingName, citationCountLabel, SOURCE_TYPES, EMPTY_FILTERS, legalSearchArgs, legalDocumentHref, readLegalDocumentHash, compactLegalExcerpt} from '../../lib/paralegal/caseSearch.js'
import {createCaseOpinionPdf} from './caseOpinionPdf.js'
import './caseSearch.css'
import ResearchLibrary from './ResearchLibrary.jsx'
import {originalResearchUrl} from './privateResearch.js'

const PAGE_SIZE=20
const sourceName = kind => SOURCE_TYPES.find(([id])=>id===kind)?.[1] || 'Case opinions'
const COLLECTION_LABELS = {AG:'Agriculture Code',AL:'Alcoholic Beverage Code',BC:'Business & Commerce Code',BO:'Business Organizations Code',CP:'Civil Practice & Remedies Code',CR:'Code of Criminal Procedure',ED:'Education Code',EL:'Election Code',ES:'Estates Code',FA:'Family Code',FI:'Finance Code',GV:'Government Code',HS:'Health & Safety Code',HR:'Human Resources Code',IN:'Insurance Code',I1:'Insurance Code (legacy)',LA:'Labor Code',LG:'Local Government Code',NR:'Natural Resources Code',OC:'Occupations Code',PW:'Parks & Wildlife Code',PE:'Penal Code',PR:'Property Code',SD:'Special District Local Laws Code',TX:'Tax Code',TN:'Transportation Code',UT:'Utilities Code',WA:'Water Code',WL:'Water Auxiliary Laws',CN:'Texas Constitution',TRCP:'Texas Rules of Civil Procedure',TRE:'Texas Rules of Evidence',TRAP:'Texas Rules of Appellate Procedure'}
const collectionName = code => COLLECTION_LABELS[code] || code
const isCase = row => !row.source_type || row.source_type==='case'
const rowMeta=row=>[sourceName(row.source_type),row.source_type==='private'?null:collectionName(row.collection),row.citation,row.court,row.decided_on ? (!isCase(row)?'Effective '+row.decided_on:row.decided_on):null,typeName(row.opinion_type),isCase(row)&&postureSummary(row)?postureSummary(row):null,isCase(row)&&proceedingName(row)?'Proceeding: '+proceedingName(row)+(row.proceeding_confidence==='high'?'':' (review suggested)'):null].filter(Boolean).join(' · ')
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
  const text=[opinion.title,opinion.citation,opinion.court,opinion.decided_on,opinion.source_url,'Imported legal text (not an official PDF)', '',opinion.body].filter(v=>v!==null).join('\n')
  saveBlob(new Blob([text],{type:'text/plain;charset=utf-8'}),opinion,'.txt')
}
function TamesBriefs({opinionId}) {
  const [rows,setRows]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[downloading,setDownloading]=useState('')
  async function load(){
    setBusy(true);setError('')
    try{setRows(await rpc('mio_tames_briefs_for_opinion',{p_id:opinionId}))}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function download(b){
    setDownloading(b.media_version_id);setError('')
    try{const d=await rpc('mio_tames_brief_text',{p_media_version_id:b.media_version_id});if(!d?.pages?.length)throw new Error('Indexed text is not available for this brief.')
      const text=[d.docket_no,d.party,d.event,d.filed_on,d.source_url,'Extracted court-filed brief text; check the official PDF.',...d.pages.map(p=>'\n--- PDF page '+p.page_number+' ---\n'+p.body)].join('\n')
      saveBlob(new Blob([text],{type:'text/plain;charset=utf-8'}),{title:b.docket_no+' '+(b.party||'Brief')+' '+b.filed_on},'.txt')
    }catch(e){setError(e.message)}finally{setDownloading('')}
  }
  return <div className="cs-relations">
    <div className="cs-reader-top"><h3>Appellate briefs (TAMES)</h3><button disabled={busy} onClick={load}>{busy?'Loading…':rows?'Refresh briefs':'Find collected briefs'}</button></div>
    {error&&<p role="alert" className="cs-error">{error}</p>}
    {rows&&<><p className="cs-meta">Public court-filed briefs linked by appellate docket. This collection is incomplete; briefs are party arguments, not court holdings.</p>
    {!rows.length&&<p>No collected briefs linked to this opinion yet.</p>}
    {rows.map(b=><div key={b.media_version_id}><strong>{b.party||'Party not specified'} — {b.event||'Brief'}</strong><div className="cs-meta">{b.filed_on||'Date unavailable'} · {b.page_count?b.page_count+' PDF pages · ':''}{b.retrieval_status==='text_extracted'?'Indexed text available':b.retrieval_status==='ocr_needed'?'PDF retrieved; OCR needed':b.sha256?'PDF retrieved; indexing pending':'Public link found; download not verified'}</div><div className="cs-actions">{b.source_url&&<a href={b.source_url} target="_blank" rel="noreferrer">Original TAMES PDF ↗</a>}{b.retrieval_status==='text_extracted'&&<button disabled={!!downloading} onClick={()=>download(b)}>{downloading===b.media_version_id?'Preparing…':'Download indexed text'}</button>}</div></div>)}</>}
  </div>
}
function OpinionReader({opinion,queries,expressions,onClose,onOpen}) {
  const [detail,setDetail]=useState(null)
  const [error,setError]=useState('')
  const [relationships,setRelationships]=useState(null)
  const [graph,setGraph]=useState(null)
  const [direction,setDirection]=useState('')
  const [linkBusy,setLinkBusy]=useState(false)
  const [match,setMatch]=useState(0)
  const [pdfBusy,setPdfBusy]=useState(false)
  const [originalUrl,setOriginalUrl]=useState('')
  const bodyRef=useRef(null)
  useEffect(()=>{
    let active=true
    rpc('mio_legal_search_document',{p_id:opinion.id,p_source_type:opinion.source_type||'case',p_queries:queries}).then(value=>{
      if(active) {if(value){setDetail(value);if(value.storage_path)originalResearchUrl(supabase,value.storage_path,value.page_number).then(url=>active&&setOriginalUrl(url)).catch(e=>active&&setError(e.message))}else setError('Document unavailable.')}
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
    setDirection(next);setLinkBusy(true);setError('');setRelationships(null);setGraph(null)
    try {setRelationships({...await rpc('mio_case_search_citations',{p_id:opinion.id,p_direction:next,p_offset:offset}),offset})}
    catch(e){setError(e.message)}finally{setLinkBusy(false)}
  }
  async function loadGraph(){
    setLinkBusy(true);setError('');setRelationships(null);setGraph(null);setDirection('graph')
    try{const [incoming,outgoing]=await Promise.all(['cited_by','cites'].map(p_direction=>rpc('mio_case_search_citations',{p_id:opinion.id,p_direction,p_offset:0})));setGraph({incoming,outgoing})}
    catch(e){setError(e.message)}finally{setLinkBusy(false)}
  }
  const shown=detail||opinion
  function graphNode(row){return <a key={row.id} className="cs-graph-node" href={legalDocumentHref(row,expressions)} title={row.title} onClick={e=>{if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();onOpen(row,expressions)}}><strong>{row.title}</strong><span>{citationCountLabel(row.cited_by_count)}</span></a>}

  return <section className="cs-reader" aria-label="Legal authority reader">
    <div className="cs-reader-top"><button onClick={onClose}>← Back to results</button>{originalUrl&&<a href={originalUrl} target="_blank" rel="noreferrer">Open original PDF at page {shown.page_number} ↗</a>}{shown.source_url&&<a href={shown.source_url} target="_blank" rel="noreferrer">Original source ↗</a>}</div>
    <h2>{shown.title||'Loading legal authority…'}</h2><p className="cs-meta">{rowMeta(shown)}</p>{isCase(shown)&&shown.proceeding_basis&&<p className="cs-meta">Classification basis: {shown.proceeding_basis}. Automatically suggested; verify procedural posture in opinion.</p>}{isCase(shown)&&<p className="cs-citation-count">{citationCountLabel(shown.cited_by_count)}{shown.citation_snapshot?' · CourtListener '+shown.citation_snapshot:''}{familyFacetNames(shown).length?' · Suggested tags: '+familyFacetNames(shown).join(', '):''}</p>}{shown.source_type==='private'&&<div className="cs-meta">User-uploaded material, not an official legal authority. {shown.related_case&&<p>Related case: {shown.related_case}</p>}{shown.issues&&<p>Issues: {shown.issues}</p>}{shown.requested_relief&&<p>Requested relief: {shown.requested_relief}</p>}</div>}{!isCase(opinion)&&shown.source_type!=='private'&&<p className="cs-meta">{shown.source_version_date?'Source version: '+shown.source_version_date:'Source version and effective date not independently verified. Check the official source before relying on this text.'}</p>}
    <div className="cs-actions">
      <button disabled={!detail} onClick={()=>downloadOpinion(detail)}>Download text (.txt)</button>
      {shown.source_type==='private'?<button disabled={!detail||pdfBusy} onClick={async()=>{setPdfBusy(true);try{const {data,error}=await supabase.storage.from('mio-private-research').download(detail.storage_path);if(error)throw error;saveBlob(data,{title:detail.file_name.replace(/\.pdf$/i,'')},'.pdf')}catch(e){setError(e.message)}finally{setPdfBusy(false)}}}>Download original PDF</button>:<button disabled={!detail||pdfBusy} onClick={downloadPdf}>{pdfBusy?'Preparing PDF…':'Download PDF'}</button>}
      <button disabled={!detail} onClick={()=>window.print()}>Print</button>
      {isCase(opinion)&&<><button disabled={linkBusy} aria-pressed={direction==='cited_by'} onClick={()=>citations('cited_by')}>Cited by</button>
      <button disabled={linkBusy} aria-pressed={direction==='cites'} onClick={()=>citations('cites')}>Cases cited</button><button disabled={linkBusy} aria-pressed={direction==='graph'} onClick={loadGraph}>Citation map</button></>}
    </div>
    {isCase(opinion)&&<TamesBriefs key={opinion.id} opinionId={opinion.id}/>}
    {error&&<p role="alert" className="cs-error">{error}</p>}
    {linkBusy&&<p role="status">Loading citation relationships…</p>}
    {relationships&&<div className="cs-relations">
      <h3>{direction==='cited_by'?'Opinions citing this case':'Opinions cited by this case'} ({relationships.total})</h3>
      <p className="cs-meta">{relationships.global_total==null?'Citation data unavailable for this opinion.':Number(relationships.global_total).toLocaleString()+' opinions nationwide in CourtListener snapshot '+relationships.snapshot+'; '+Number(relationships.total).toLocaleString()+' locally available.'} Citation counts do not verify subsequent treatment.</p>
      {relationships.rows.map(row=><div key={row.id}><a className="cs-link" href={legalDocumentHref(row,expressions)} onClick={e=>{if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();onOpen(row,expressions)}}>{row.title}</a><div className="cs-meta">{row.citation} · {row.court} · {row.decided_on}</div></div>)}
      {!relationships.total&&<p>No locally available citation relationships in this snapshot.</p>}
      <div className="cs-actions"><button disabled={!relationships.offset} onClick={()=>citations(direction,relationships.offset-25)}>Previous</button><button disabled={relationships.offset+25>=relationships.total} onClick={()=>citations(direction,relationships.offset+25)}>Next</button><button onClick={()=>{setRelationships(null);setDirection('')}}>Close citations</button></div>
    </div>}
    {graph&&<div className="cs-relations"><div className="cs-reader-top"><h3>Citation map</h3><button onClick={()=>{setGraph(null);setDirection('')}}>Close map</button></div>
       <p className="cs-meta">Arrows point from citing to cited opinions. Select a node to open that opinion and explore its own map. Showing up to 12 local opinions per direction; counts include nationwide relationships where known. Not a citator.</p>
       <div className="cs-graph">
         <div className="cs-graph-side incoming"><h4>Citing opinions ({graph.incoming.global_total??'unknown'})</h4>{graph.incoming.rows.slice(0,12).map(graphNode)}{!graph.incoming.rows.length&&<p className="cs-meta">No local matches</p>}</div>
         <div className="cs-graph-center"><div className="cs-graph-node focal"><strong>{shown.title}</strong><span>{citationCountLabel(shown.cited_by_count)}</span></div></div>
         <div className="cs-graph-side outgoing"><h4>Cited opinions ({graph.outgoing.global_total??'unknown'})</h4>{graph.outgoing.rows.slice(0,12).map(graphNode)}{!graph.outgoing.rows.length&&<p className="cs-meta">No local matches</p>}</div>
       </div><div className="cs-actions"><button onClick={()=>citations('cited_by')}>All local citing opinions ({graph.incoming.total})</button><button onClick={()=>citations('cites')}>All local cited opinions ({graph.outgoing.total})</button></div>
    </div>}
    {!detail&&!error&&<p role="status">Loading full opinion…</p>}
    {detail&&<><div className="cs-actions"><button onClick={()=>jump(-1)}>Previous match</button><button onClick={()=>jump(1)}>Next match</button><span className="cs-meta">Highlighted indexed search terms</span></div>
      <article className="cs-opinion-text" ref={bodyRef}><Highlight value={detail.highlighted}/></article></>}
  </section>
}
function RuleTagFacetGroup({family,prefix,label,rows,filters,toggle,busy}) {
  const [query,setQuery]=useState('')
  const options=rows.filter(r=>r.family===family&&Number(r.discussion)>0)
  const filtered=options.filter(r=>String(r.number).includes(query.trim().toLowerCase()))
  const selected=filters.collections.some(v=>v.startsWith(prefix+':'))
  return <fieldset disabled={busy}><legend>{label}</legend>
    <details open={selected||undefined}><summary>Filter by rule number ({options.length})</summary>
      <p className="cs-meta">Discussion candidates, not verified holdings. Citation-only matches are labeled separately on opinions.</p>
      <label><input type="checkbox" checked={filters.collections.includes(prefix+':any')} onChange={()=>toggle('collections',prefix+':any')}/>Any rule in this family</label>
      <label>Find rule <input type="search" placeholder={family==='TRE'?'e.g. 803':'e.g. 193.6'} value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <div style={{maxHeight:280,overflowY:'auto'}}>
        {filtered.map(r=><label key={r.number} title={Number(r.citationOnly||0)+' citation-only candidates'}><input type="checkbox" checked={filters.collections.includes(prefix+':'+r.number)} onChange={()=>toggle('collections',prefix+':'+r.number)}/>Rule {r.number}{r.indexed===false?' (historical/unmatched)':''} <span className="cs-meta">({Number(r.discussion).toLocaleString()})</span></label>)}
        {!filtered.length&&<p className="cs-meta">No matching discussion tags.</p>}
      </div>
    </details>
  </fieldset>
}

function ExhibitFacetGroup({catalog,filters,toggle,busy}) {
  const counts=new Map((catalog?.exhibitTypes||[]).map(r=>[r.tag,r.count]))
  const stats=catalog?.exhibitStats||{}
  const selected=filters.collections
  const option=(r,depth=0)=><label key={r.tag} style={depth?{paddingLeft:16}:undefined}><input type="checkbox" checked={selected.includes('exhibit_type:'+r.tag)} onChange={()=>toggle('collections','exhibit_type:'+r.tag)}/>{r.label}{counts.has(r.tag)&&<span className="cs-meta"> ({Number(counts.get(r.tag)).toLocaleString()})</span>}</label>
  return <fieldset disabled={busy}><legend>Exhibit admissibility</legend>
    <p className="cs-meta">Possible exhibit-admission or exclusion disputes from opinion text; not reviewed holdings. Choose any issue and any exhibit type; combined filters match a common candidate event.</p>
    {EXHIBIT_ISSUE_TYPES.map(([id,label])=><label key={id}><input type="checkbox" checked={selected.includes('exhibit_issue:'+id)} onChange={()=>toggle('collections','exhibit_issue:'+id)}/>{label}{stats[id==='any'?'total':id]!==undefined&&<span className="cs-meta"> ({Number(stats[id==='any'?'total':id]).toLocaleString()})</span>}</label>)}
    <p className="cs-meta"><strong>Type of exhibit</strong></p>
    {EXHIBIT_TYPES.filter(r=>!r.parent).map(r=>{const children=EXHIBIT_TYPES.filter(x=>x.parent===r.tag);return children.length?<details key={r.tag} open={selected.includes('exhibit_type:'+r.tag)||children.some(c=>selected.includes('exhibit_type:'+c.tag))||undefined}><summary>{r.label}{counts.has(r.tag)?' ('+Number(counts.get(r.tag)).toLocaleString()+')':''}</summary>{option(r)}{children.map(c=>option(c,1))}</details>:option(r)})}
  </fieldset>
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
  const [initialDocument]=useState(()=>readLegalDocumentHash(typeof window!=='undefined'?window.location.hash:''))
  const [selected,setSelected]=useState(initialDocument?.row||null)
  const [readerQueries,setReaderQueries]=useState(initialDocument?.queries||[])
  const [readerExpressions,setReaderExpressions]=useState(initialDocument?.expressions||[])
  function closeReader() {setSelected(null);if(typeof window!=='undefined')window.history.replaceState(null,'','#case_search')}
  useEffect(()=>{
    const sync=()=>{const target=readLegalDocumentHash(window.location.hash);setSelected(target?.row||null);setReaderQueries(target?.queries||[]);setReaderExpressions(target?.expressions||[])}
    window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync)
  },[])
  useEffect(()=>{let active=true;rpc('mio_legal_search_catalog').then(data=>active&&setCatalog(data)).catch(e=>active&&setCatalogError(e.message));return()=>{active=false}},[])
  async function refreshCatalog(){try{setCatalog(await rpc('mio_legal_search_catalog'));setCatalogError('')}catch(e){setCatalogError(e.message)}}
  function updateFilters(patch) {
    setFilters(current=>({...current,...patch}));setResult(null);setAiResult(null);closeReader();setError('');setPage(0)
  }
  function toggle(key,value) {const next=filters[key].includes(value)?filters[key].filter(x=>x!==value):[...filters[key],value];const patch={[key]:next};if(key==='sources')patch.collections=filters.collections.filter(c=>(next.includes('private')||!c.startsWith('private:'))&&(next.includes('case')||!isCaseFacet(c)));updateFilters(patch)}
  function toggleGroup(values) {
    const all=values.every(c=>filters.courts.includes(c))
    updateFilters({courts:all?filters.courts.filter(c=>!values.includes(c)):[...new Set([...filters.courts,...values])]})
  }
  async function run(expressions,nextPage=0, nextFilters=filters) {
    setBusy(true);setError('');closeReader()
    try {
      const args=legalSearchArgs(expressions,nextFilters,nextPage,PAGE_SIZE)
      const data=await rpc('mio_legal_search',args)
      setResult(data);setSteps(expressions);setPage(nextPage);setRefine('')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function runAI(nextFilters=filters) {
    setBusy(true);setError('');closeReader();setAiResult(null)
    try {legalSearchArgs([],nextFilters);setAiResult(await aiRequest(question,nextFilters))}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  function openOpinion(row,expressions) {
    setReaderQueries(legalSearchArgs(expressions,filters).p_queries);setReaderExpressions(expressions);setSelected(row)
    if(typeof window!=='undefined')window.history.replaceState(null,'',legalDocumentHref(row,expressions))
  }
  const privateDocs=catalog?.privateDocuments||[]
  const appellate=COURTS.slice(2)
  const active=mode==='boolean'?result:aiResult
  const rows=mode==='boolean'?result?.rows:aiResult?.sources
  return <div className="cs">
    <header className="cs-heading"><div><h1>Case Search</h1><p>Texas legal authorities {catalog?'· '+Number(catalog.total).toLocaleString()+' opinions · '+Number(catalog.authorityTotal||0).toLocaleString()+' statutory/rule provisions':''}</p></div></header>
    {catalogError&&<p className="cs-error" role="alert">Opinion catalog unavailable: {catalogError}</p>}
    <div className="cs-layout">
      <aside className="cs-filters" aria-label="Search filters"><div className="cs-filter-heading"><h2>Filters</h2><button disabled={busy} onClick={()=>updateFilters(EMPTY_FILTERS)}>Clear all</button></div>
      <fieldset disabled={busy}><legend>Document type</legend>
        {SOURCE_TYPES.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.sources.includes(id)} onChange={()=>toggle('sources',id)}/> {label} {catalog&&<span className="cs-meta">({Number(id==='case'?catalog.total:id==='private'?privateDocs.length:catalog.sourceCounts?.[id]||0).toLocaleString()})</span>}</label>)}
      </fieldset>
      {filters.sources.some(s=>s!=='case'&&s!=='private')&&<fieldset disabled={busy}><legend>Code / rule collection</legend>
        {catalog?.collections?.length?catalog.collections.map(c=><label key={c}><input type="checkbox" checked={filters.collections.includes(c)} onChange={()=>toggle('collections',c)}/> {collectionName(c)}</label>):<p className="cs-meta">No statutory or rule provisions have been indexed yet.</p>}
      </fieldset>}
      {filters.sources.includes('private')&&<fieldset disabled={busy}><legend>My PDFs (select none for all)</legend>{privateDocs.map(d=><label key={d.id}><input type="checkbox" checked={filters.collections.includes('private:'+d.id)} onChange={()=>toggle('collections','private:'+d.id)}/>{d.title}</label>)}</fieldset>}
      {filters.sources.includes('case')&&<fieldset disabled={busy}><legend>Proceeding Type</legend><p className="cs-meta">Suggested from the opinion opening and docket. Select any type; combine with the other case filters.</p>{PROCEEDING_TYPES.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('proceeding:'+id)} onChange={()=>toggle('collections','proceeding:'+id)}/>{label}{catalog?.proceedingCounts&&<span className="cs-meta"> ({Number(catalog.proceedingCounts[id]||0).toLocaleString()})</span>}</label>)}</fieldset>}
      {filters.sources.includes('case')&&<>
        <fieldset disabled={busy}><legend>Original Suit</legend><p className="cs-meta">The original trial-court suit, independently of the order challenged. Automated suggestions; verify each opinion.</p>{ORIGIN_TYPES.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('origin:'+id)} onChange={()=>toggle('collections','origin:'+id)}/>{label}</label>)}</fieldset>
        <fieldset disabled={busy}><legend>Challenged Trial-Court Action</legend><p className="cs-meta">Select an action and optionally combine it with the original suit and appellate proceeding.</p>{TRIAL_ACTION_TYPES.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('action:'+id)} onChange={()=>toggle('collections','action:'+id)}/>{label}</label>)}</fieldset>
      </>}
      {filters.sources.includes('case')&&<>
        <fieldset disabled={busy}><legend>Discovery request / response disputes</legend><p className="cs-meta">Automated candidate tags; not adjudicated findings. Select any method within this group.</p>{DISCOVERY_DISPUTE_TAGS.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('discovery_dispute:'+id)} onChange={()=>toggle('collections','discovery_dispute:'+id)}/>{label}</label>)}</fieldset>
        <fieldset disabled={busy}><legend>Notice of requested relief</legend><p className="cs-meta">Challenges to whether specific relief was identified in pleadings or discovery. Discovery methods below relate to notice, not merely a discovery dispute. Verify each candidate in the opinion.</p>{RELIEF_NOTICE_TAGS.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('relief_notice:'+id)} onChange={()=>toggle('collections','relief_notice:'+id)}/>{label}</label>)}</fieldset>
      </>}
      {filters.sources.includes('case')&&<fieldset disabled={busy}><legend>Legacy suit keywords</legend><p className="cs-meta">Family filters restrict results to opinions. Match any choice within each category, and all selected categories. Suggested from opinion text; verify in the case.</p>{CASE_TAGS.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('tag:'+id)} onChange={()=>toggle('collections','tag:'+id)}/>{label}</label>)}</fieldset>}
      {filters.sources.includes('case')&&<>
        <ExhibitFacetGroup catalog={catalog} filters={filters} toggle={toggle} busy={busy}/>
        {RULE_FAMILIES.map(([family,prefix,label])=><RuleTagFacetGroup key={family} family={family} prefix={prefix} label={label} rows={catalog?.ruleTags||[]} filters={filters} toggle={toggle} busy={busy}/>)}
        <fieldset disabled={busy}><legend>Divorce property claims</legend><p className="cs-meta">Automated candidates based on marital-property context and indexed opinion terms. Choose any tags within a group; different groups combine. Verify that the opinion actually addresses the selected claim.</p>{PROPERTY_CLAIM_GROUPS.map(([name,items])=><details key={name} open={items.some(([id])=>filters.collections.includes('property_claim:'+id))||undefined}><summary>{name}</summary>{items.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('property_claim:'+id)} onChange={()=>toggle('collections','property_claim:'+id)}/>{label}</label>)}</details>)}</fieldset>
        <fieldset disabled={busy}><legend>Issue</legend>{FAMILY_ISSUE_GROUPS.map(([name,items])=><details key={name} open={items.some(([id])=>filters.collections.includes('issue:'+id))||undefined}><summary>{name}</summary>{items.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('issue:'+id)} onChange={()=>toggle('collections','issue:'+id)}/>{label}</label>)}</details>)}</fieldset>
        <fieldset disabled={busy}><legend>Order being enforced</legend>{ENFORCED_ORDER_TAGS.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('order:'+id)} onChange={()=>toggle('collections','order:'+id)}/>{label}</label>)}</fieldset>
        <fieldset disabled={busy}><legend>Marital history (enforcement)</legend>{MARITAL_HISTORY_TAGS.map(([id,label])=><label key={id}><input type="checkbox" checked={filters.collections.includes('history:'+id)} onChange={()=>toggle('collections','history:'+id)}/>{label}</label>)}<p className="cs-meta">No tag if the opinion does not indicate marital history.</p></fieldset>
      </>}
      {filters.sources.includes('case')&&<><fieldset disabled={busy}><legend>Courts (cases only)</legend>
        <label><input type="checkbox" checked={filters.courts.includes(COURTS[0])} onChange={()=>toggle('courts',COURTS[0])}/> Supreme Court of Texas</label>
        <label><input type="checkbox" checked={filters.courts.includes(COURTS[1])} onChange={()=>toggle('courts',COURTS[1])}/> Court of Criminal Appeals</label>
        <label><input type="checkbox" checked={appellate.every(c=>filters.courts.includes(c))} onChange={()=>toggleGroup(appellate)}/> All Courts of Appeals</label>
        <details><summary>Individual appellate districts</summary>{appellate.map((c,i)=><label key={c}><input type="checkbox" checked={filters.courts.includes(c)} onChange={()=>toggle('courts',c)}/> District {i+1}</label>)}</details>
      </fieldset>
      <fieldset disabled={busy}><legend>Decision year (cases only)</legend><div className="cs-years"><label>From<input type="number" min="1840" max="9999" placeholder={catalog?.firstYear||'1840'} value={filters.fromYear} onChange={e=>updateFilters({fromYear:e.target.value})}/></label><label>To<input type="number" min="1840" max="9999" placeholder={catalog?.lastYear||'Any'} value={filters.toYear} onChange={e=>updateFilters({toYear:e.target.value})}/></label></div></fieldset></>}
      <fieldset disabled={busy}><legend>Practice area</legend><p className="cs-meta">Keyword-based classification; areas may overlap.</p>{TOPICS.map(([id,name])=><label key={id}><input type="checkbox" checked={filters.topics.includes(id)} onChange={()=>toggle('topics',id)}/> {name}</label>)}</fieldset>
      {filters.sources.includes('case')&&!!catalog?.types?.length&&<fieldset disabled={busy}><legend>Opinion type</legend>{catalog.types.map(t=><label key={t}><input type="checkbox" checked={filters.types.includes(t)} onChange={()=>toggle('types',t)}/> {typeName(t)}</label>)}</fieldset>}
      </aside>
      <section className="cs-workspace">
        <ResearchLibrary documents={privateDocs} disabled={busy} onRefresh={refreshCatalog} onOnly={()=>updateFilters({sources:['private'],collections:[],topics:[],courts:[],types:[],fromYear:'',toYear:''})}/>
        <details className="cs-library"><summary>Research coverage &amp; acquisition reminders</summary>
          <p>Obtain missing opinions; reconcile Mio's holdings against official court inventories by court and year. The exact missing-case list is not verified yet.</p>
          <p>Retrieve appellate briefs from TAMES for important cases. Index issues presented, requested relief, arguments and outcomes. Citation counts are not a substitute for legal authority or subsequent treatment.</p>
          <p className="cs-meta">Imported opinion counts below are not proof of coverage. Reporter citations indexed: {(catalog?.courtCoverage||[]).reduce((n,c)=>n+Number(c.with_citations),0).toLocaleString()}. Citation counts available for {Number(catalog?.citationCoverage?.observed||0).toLocaleString()} opinions{catalog?.citationCoverage?.snapshot?' as of '+catalog.citationCoverage.snapshot:''}. Unobserved opinions have unknown counts.</p>
          {catalog?.courtCoverage?.map(c=><div className="cs-library-row" key={c.court}><strong>{c.court}</strong><span>{Number(c.opinions).toLocaleString()} opinions · {c.earliest||'unknown'}–{c.latest||'unknown'}</span></div>)}
          <a href="https://search.txcourts.gov/" target="_blank" rel="noreferrer">Texas appellate case search / TAMES</a>
        </details>
        <div className="cs-tabs" role="group" aria-label="Search mode">{[['boolean','Boolean Search'],['ai','AI Legal Search']].map(([id,label])=><button key={id} disabled={busy} aria-pressed={mode===id} onClick={()=>{setMode(id);closeReader();setError('')}}>{label}</button>)}</div>
        {mode==='boolean'?<><form onSubmit={e=>{e.preventDefault();run(query.trim()?[query.trim()]:[])}} className="cs-query">
          <label htmlFor="cs-query">Search legal authorities</label><div className="cs-input-row"><input id="cs-query" value={query} maxLength={600} onChange={e=>setQuery(e.target.value)} placeholder={'"child support" AND (gift OR inheritance)'} disabled={busy}/><button className="cs-primary" disabled={busy}>Search</button></div>
          <p className="cs-meta">AND · OR · NOT · parentheses · quoted phrases · trailing * · implicit AND. Blank search browses the filtered collection.</p>
        </form>
        {!!steps.length&&<div className="cs-chain"><span>Search steps</span>{steps.map((s,i)=><button key={i} disabled={busy} title="Remove this search step" onClick={()=>{const next=steps.filter((_,j)=>j!==i);setQuery(next[0]||'');run(next)}}>{i?'AND ':''}{s} ×</button>)}</div>}
        {!!steps.length&&!result&&<button disabled={busy} onClick={()=>run(steps)}>Apply filters to current search steps</button>}
        {result&&<form className="cs-input-row cs-refine" onSubmit={e=>{e.preventDefault();if(refine.trim())run([...steps,refine.trim()])}}><input aria-label="Search within results" placeholder="Search within these results…" value={refine} onChange={e=>setRefine(e.target.value)} maxLength={600} disabled={busy}/><button disabled={busy||!refine.trim()||steps.length>=12}>Refine results</button></form>}
        </>:<form className="cs-query" onSubmit={e=>{e.preventDefault();runAI()}}><label htmlFor="cs-ai">Ask a legal research question</label><textarea id="cs-ai" rows={4} value={question} maxLength={5000} onChange={e=>setQuestion(e.target.value)} disabled={busy} placeholder="What Texas cases address a parent’s failure to follow a possession order?"/><p className="cs-meta">AI uses selected filters and indexed materials. Selected uploaded excerpts are sent to Mio’s AI provider. Do not include confidential client facts or select confidential PDFs.</p><button className="cs-primary" disabled={busy||!question.trim()}>Search with AI</button></form>}
        {busy&&<p role="status">Searching the legal authority index…</p>}{error&&<p role="alert" className="cs-error">{error}</p>}
        {selected?<OpinionReader key={(selected.source_type||'case')+selected.id} opinion={selected} queries={readerQueries} expressions={readerExpressions} onClose={closeReader} onOpen={openOpinion}/>:<>
        {aiResult&&mode==='ai'&&<div className="cs-ai-answer"><h2>AI research summary</h2><p className="cs-meta">Generated search: {aiResult.expression}</p><p style={{whiteSpace:'pre-wrap'}}>{aiResult.text}</p><button disabled={busy} onClick={()=>{setMode('boolean');setQuery(aiResult.expression);run([aiResult.expression])}}>View all matching authorities in Boolean Search</button></div>}
        <div className="cs-result-heading"><div><h2>{active?Number(active.total).toLocaleString()+' matching authorities':'Search results'}</h2>{mode==='ai'&&aiResult&&<p className="cs-meta">AI reviewed up to 12 of these authorities.</p>}</div>
          <label>Sort <select disabled={busy} value={filters.sort} onChange={e=>{const next={...filters,sort:e.target.value};setFilters(next);if(mode==='boolean'){setAiResult(null);if(result)run(steps,0,next)}else{setResult(null);if(aiResult)runAI(next)}}}><option value="relevance">Relevance</option><option value="most_cited">Most cited (opinions)</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label></div>
        <p className="cs-meta">Imported collection, not a complete or verified citator. Verify source text, effective dates and subsequent treatment before relying on results.</p>
        {active&&!rows?.length&&<p>No matching authorities. Try broader terms or remove a filter.</p>}
        {!active&&!busy&&<p className="cs-empty">Enter a search or browse by selecting filters.</p>}
        {rows?.map(row=>{const expressions=mode==='boolean'?steps:[aiResult.expression];return <article className="cs-result" key={(row.source_type||'case')+row.id}><a className="cs-link cs-case-title" href={legalDocumentHref(row,expressions)} onClick={e=>{if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();openOpinion(row,expressions)}}>{row.sourceNumber?'['+row.sourceNumber+'] ':''}{row.title}</a><div className="cs-meta" title={isCase(row)?familyFacetNames(row).join(", "):undefined}>{isCase(row)&&<><strong className="cs-citation-count">{citationCountLabel(row.cited_by_count)}</strong>{familyFacetNames(row).length?' · Suggested: '+familyFacetNames(row).join(', '):''} · </>}{rowMeta(row)}</div><p className="cs-excerpt"><Highlight value={compactLegalExcerpt(row.excerpt)}/></p></article>})}
        {mode==='boolean'&&result?.total>0&&<div className="cs-pagination"><button disabled={busy||page===0} onClick={()=>run(steps,page-1)}>Previous</button><span>{page*PAGE_SIZE+1}–{Math.min((page+1)*PAGE_SIZE,result.total)} of {result.total}</span><button disabled={busy||(page+1)*PAGE_SIZE>=result.total} onClick={()=>run(steps,page+1)}>Next</button></div>}
        </>}
      </section>
    </div>
  </div>
}
