import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { archiveSearch } from './archiveModel.js'
import { clientNameFor } from './presentation.js'
import { matterDisplayName } from '../../lib/email/matching.js'
export default function EmailArchive({messages,matters,service,defaultsFor,onSaved,onClose}) {
  const [rows,setRows]=useState(()=>messages.map(message=>{const id=message.matches?.length===1 ? String(message.matches[0].matterId) : '';return {message,matterId:id,path:defaultsFor(id),checked:true,status:'',error:''}}))
  const [busy,setBusy]=useState(false), [saved,setSaved]=useState([]), [query,setQuery]=useState(''), [listError,setListError]=useState('')
  const lock=useRef(false),panel=useRef(null)
  const browsing=!messages.length
  useEffect(()=>{const previous=document.activeElement,overflow=document.body.style.overflow;document.body.style.overflow='hidden';panel.current?.focus();return()=>{document.body.style.overflow=overflow;previous?.focus?.()}},[])
  useEffect(()=>{if(browsing) service.list().then(setSaved).catch(error=>setListError(error.message))},[])
  const change=(index,patch)=>setRows(current=>current.map((row,i)=>i===index?{...row,...patch}:row))
  async function save(indices) {
    if(lock.current)return;lock.current=true;setBusy(true)
    try {for(const i of indices) {
      const row=rows[i],matter=matters.find(m=>String(m.id)===row.matterId)
      change(i,{status:'Saving…',error:''})
      try {
        if(!matter) throw new Error('Choose an open matter and client.')
        const result=await service.saveConversation({...row.message,archiveClientName:clientNameFor(matter)},matter,row.path)
        for (const saved of result.results) onSaved(row.message,matter,saved)
        change(i,{status:`${result.count} conversation message(s) saved in Mio and OneDrive (${result.saved} new)`,savedPath:result.results.at(-1)?.record.payload?.oneDrivePath || '',checked:false})
      } catch(error) {change(i,{status:'',error:error.message})}
    }} finally {lock.current=false;setBusy(false)}
  }
  return createPortal(<div className="mio-email-archive-overlay"><section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={browsing?'Saved email PDFs':'Save email PDFs'} onKeyDown={e=>{
    if(e.key==='Escape'&&!busy)onClose()
    if(e.key==='Tab'){const nodes=[...panel.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]')];if(e.shiftKey&&(document.activeElement===nodes[0]||document.activeElement===panel.current)){e.preventDefault();nodes.at(-1)?.focus()}else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0]?.focus()}}
  }}>
    <header><h2>{browsing?'Saved email PDFs':'Save email PDFs to client files'}</h2><button disabled={busy} onClick={onClose}>Close</button></header>
    <p>OneDrive: existing matter folder / Emails / email conversation / dated PDFs for each message. Mio tracks the messages together by conversation. Attachments are listed, not embedded. Images and original email styling are not preserved.</p>
    {browsing ? <><label>Search client, matter, chain, sender, To/CC or date<input value={query} onChange={e=>setQuery(e.target.value)} /></label>{listError&&<p role="alert">{listError}</p>}<ArchivedThreads saved={archiveSearch(saved,query)} service={service} onError={setListError} /></> : <>
      <p>Confirm the open matter and its existing OneDrive folder. Saving files every available message in the Outlook conversation; existing PDFs are reused and new replies are added. Saving does not move or send email.</p>
      <div className="mio-email-archive-scroll"><table><thead><tr><th>Save</th><th>Email</th><th>Open client / matter</th><th>Existing OneDrive matter folder</th><th>Result</th></tr></thead><tbody>{rows.map((row,i)=><tr key={`${row.message.accountEmail}:${row.message.id}`}><td><input aria-label={`Save ${row.message.subject}`} type="checkbox" disabled={busy} checked={row.checked} onChange={e=>change(i,{checked:e.target.checked})}/></td><td>{row.message.subject}<br/><small>{row.message.accountEmail}</small></td><td><select aria-label={`Matter for ${row.message.subject}`} disabled={busy} value={row.matterId} onChange={e=>change(i,{matterId:e.target.value,path:defaultsFor(e.target.value)})}><option value="">Choose open matter…</option>{matters.map(m=><option key={m.id} value={m.id}>{clientNameFor(m)} — {matterDisplayName(m)}</option>)}</select></td><td><input aria-label={`OneDrive folder for ${row.message.subject}`} disabled={busy} value={row.path} placeholder="All Matters/Open Cases/Client" onChange={e=>change(i,{path:e.target.value})}/><small>Emails / conversation / dated PDFs are added here.</small></td><td><span role="status">{row.status}</span>{row.savedPath && <small>{row.savedPath}</small>}{row.error&&<p role="alert">{row.error}</p>}<button disabled={busy||!row.matterId||!row.path} onClick={()=>save([i])}>Save conversation</button></td></tr>)}</tbody></table></div>
      <footer><button disabled={busy||!rows.some(r=>r.checked)} onClick={()=>save(rows.map((r,i)=>r.checked?i:-1).filter(i=>i>=0))}>{busy?'Saving and verifying copies…':'Save selected PDFs'}</button><p>Successful saves add “save to client file” to a pending six-minute billing review. Review and approve time separately. Keep this window open until saving finishes.</p></footer>
    </>}
  </section></div>,document.body)
}

function ArchivedThreads({saved,service,onError}) {
  const groups = new Map()
  for (const row of saved) {
    const key = `${row.matter_id}:${row.payload.conversationId || row.payload.threadKey || row.id}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return <div className="mio-email-archive-scroll"><p>{groups.size} conversation(s) · {saved.length} saved messages</p>
    {[...groups.entries()].map(([key,rows]) => <details key={key}><summary><strong>{rows[0].payload.chainSubject || rows[0].payload.subject}</strong> — {rows[0].payload.clientName} / {rows[0].payload.matterName} · {rows.length} message(s)</summary>
      <ol>{rows.sort((a,b) => String(a.payload.date).localeCompare(String(b.payload.date))).map(row => <li key={row.id}>{row.payload.date} · {row.payload.from.name || row.payload.from.address} → {(row.payload.to || []).map(p => p.name || p.address).join(', ')} · {row.payload.subject} <button onClick={() => service.open(row).catch(error => onError(error.message))}>Download PDF</button> {/^https:\/\//.test(row.payload.oneDriveUrl || '') && <a href={row.payload.oneDriveUrl} target="_blank" rel="noreferrer">Open in OneDrive</a>}</li>)}</ol>
    </details>)}
  </div>
}
