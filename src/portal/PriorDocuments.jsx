import React,{useRef,useState} from 'react'
import {PRIOR_STATUS,priorOptions} from './priorProduction.js'
import './priorDocuments.css'

export default function PriorDocuments({set,request,value,readOnly,change,options}){
 const dialog=useRef(null)
 const [draft,setDraft]=useState([]),[search,setSearch]=useState('')
 const files=priorOptions(set,request.id)
 const selected=files.filter(f=>value.prior_file_ids?.includes(f.id))
 const matching=files.filter(f=>description(f).toLowerCase().includes(search.trim().toLowerCase()))
 function description(f){
  return 'RFP '+f.sourceNumber+' — '+[f.relative_path||f.folder_name,f.filename].filter(Boolean).join(' / ')
 }
 function open(){
  setSearch('')
  setDraft(selected.map(f=>f.id))
  dialog.current.showModal()
 }
 function apply(){
  change({rfp_status:PRIOR_STATUS,prior_file_ids:draft})
  dialog.current.close()
 }
 return <>
  <label>Which best describes your response?
   <select disabled={readOnly} value={value.rfp_status||''} onChange={e=>e.target.value===PRIOR_STATUS?open():change({rfp_status:e.target.value,prior_file_ids:[]})}>
    <option value="">Choose a response</option>{options.map(v=><option key={v}>{v}</option>)}
   </select>
  </label>
  {value.rfp_status===PRIOR_STATUS&&<section className="discovery-guidance">
   <strong>Documents from other requests</strong>
   {selected.map(f=><p key={f.id}>{description(f)}</p>)}
   {selected.length!==(value.prior_file_ids?.length||0)&&<p role="alert">A linked file is unavailable. Review your selections.</p>}
   {!readOnly&&<button type="button" onClick={open}>{selected.length?'Change selected documents':'Choose prior documents'}</button>}
  </section>}
  <dialog className="prior-documents" ref={dialog} aria-label="Choose prior documents">
   <h3>Which documents also answer request {request.request_number}?</h3>
   <p>Select files already uploaded for other requests in this set. You can also upload new files after saving your choices.</p>
   {files.length?<><label>Find a file or request<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
    <div className="prior-choices">
     {matching.map(f=><label key={f.id}><input type="checkbox" checked={draft.includes(f.id)} onChange={e=>setDraft(e.target.checked?[...draft,f.id]:draft.filter(id=>id!==f.id))}/>
      <span>{description(f)} <small>({Math.ceil(f.size_bytes/1024)} KB)</small></span></label>)}
     {!matching.length&&<p>No matching files.</p>}
    </div></>:<p>No confirmed uploads for other requests yet. Finish an upload first, then return here.</p>}
   <footer><button type="button" onClick={()=>dialog.current.close()}>Cancel</button>
    <button type="button" disabled={readOnly||!draft.length||draft.some(id=>!files.some(f=>f.id===id))} onClick={apply}>Use selected files ({draft.length})</button></footer>
  </dialog>
 </>
}
