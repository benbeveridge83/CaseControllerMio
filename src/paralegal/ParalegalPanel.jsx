import React, { useState } from 'react'
import { supabase } from '../supabaseClient'
import { askParalegal } from './paralegal-client.js'
import TexasResearchPanel from './TexasResearchPanel.jsx'
import OutlookConnect from './OutlookConnect.jsx'
import ParalegalStatus from './ParalegalStatus.jsx'
import ActionHistory from './ActionHistory.jsx'
import EmailReview from './EmailReview.jsx'
import CourtPortals from './CourtPortals.jsx'
import { courtClient } from './court-client.js'
import { paralegalActions } from './paralegal-actions-client.js'

const QUICK_PROMPTS = [
  'What needs my attention first?',
  'Which matters are waiting on someone else?',
  'Summarize where we are on each Need to Set matter.'
]

const TOOL_BUTTONS = [
  { label: 'List tasks', tool: 'need_to_set_list', args: {} },
  { label: 'Read replies', tool: 'incoming_read', args: {} },
  { label: 'New event', tool: 'calendar_create', args: { title: 'Tentative hold', start_date: new Date().toISOString().slice(0, 10), end_date: new Date().toISOString().slice(0, 10) } }
]

export default function ParalegalPanel({getSnapshot, matters}) {
  const [mode,setMode]=useState('workflow')
  const [open,setOpen]=useState(true)
  const [message,setMessage]=useState('')
  const [messages,setMessages]=useState([])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [reviews,setReviews]=useState([])
  const [refreshKey,setRefreshKey]=useState(0)

  async function submit(text = message) {
    const question=String(text||'').trim()
    if(!question||busy)return
    setBusy(true);setError('')
    const prior=messages
    setMessages((current)=>[...current,{role:'user',content:question}])
    setMessage('')
    try {
      const result=await askParalegal({auth:supabase.auth,message:question,history:prior,snapshot:getSnapshot()})
      setMessages((current)=>[...current,{role:'assistant',content:result.text}])
    } catch(error) {
      setError(error.message||String(error))
    } finally { setBusy(false) }
  }

  async function runTool(tool,args) {
    if(busy)return
    setBusy(true);setError('')
    try {
      const result=await paralegalActions.call(tool,args,getSnapshot())
      if(tool==='need_to_set_list'){
        const tasks=result?.tasks||[]
        const text=tasks.length?('Need to Set tasks:\n'+tasks.map((t)=>`- ${t.matterName||t.id}${t.step?` (${t.step})`:''}`).join('\n')):'No Need to Set tasks.'
        setMessages((current)=>[...current,{role:'assistant',content:text}])
      } else if(tool==='incoming_read'){
        const replies=result||[]
        const text=replies.length?replies.map((r)=>`- ${r.message?.subject||'(no subject)'}${r.matterName?` → ${r.matterName}`:''}: ${r.suggestedNextStep}`).join('\n'):'No recent replies.'
        setMessages((current)=>[...current,{role:'assistant',content:text}])
      } else {
        setMessages((current)=>[...current,{role:'assistant',content:typeof result==='string'?result:JSON.stringify(result)}])
      }
      setRefreshKey((k)=>k+1)
    } catch(e){
      setError(e.message||String(e))
    } finally { setBusy(false) }
  }

  async function runCourtTool(tool, args) {
    if (busy) return
    setBusy(true); setError('')
    try {
      const result = await courtClient.dispatch(tool, args)
      const text = tool === 'court_portal_list'
        ? (result || []).map((p) => `- ${p.county} (${p.clerk || 'District Clerk'})`).join('\n') || 'No portals.'
        : (typeof result === 'string' ? result : JSON.stringify(result, null, 2))
      setMessages((current) => [...current, { role: 'assistant', content: text }])
    } catch (e) { setError(e.message || String(e)) } finally { setBusy(false) }
  }

  async function approveReview(reviewId) {
    setBusy(true);setError('')
    try {
      await paralegalActions.call('email_send',{reviewId},getSnapshot())
      setReviews((current)=>current.filter((r)=>r.id!==reviewId))
      setMessages((current)=>[...current,{role:'assistant',content:'Email sent.'}])
      setRefreshKey((k)=>k+1)
    } catch(e){ setError(e.message||String(e)) } finally { setBusy(false) }
  }

  async function rejectReview(reviewId) {
    setBusy(true);setError('')
    try {
      await paralegalActions.call('email_reject',{reviewId},getSnapshot())
      setReviews((current)=>current.filter((r)=>r.id!==reviewId))
      setMessages((current)=>[...current,{role:'assistant',content:'Draft rejected.'}])
      setRefreshKey((k)=>k+1)
    } catch(e){ setError(e.message||String(e)) } finally { setBusy(false) }
  }

  return <section style={{border:'1px solid #93c5fd',borderRadius:12,background:'#f8fbff',margin:'0 0 16px',overflow:'hidden'}}>
    <button type="button" onClick={()=>setOpen((value)=>!value)} style={{width:'100%',display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,padding:'12px 14px',border:0,borderBottom:open?'1px solid #dbeafe':0,background:'#eff6ff',textAlign:'left'}}>
      <span><strong style={{fontSize:16}}>Paralegal</strong><span style={{marginLeft:8,fontSize:11,fontWeight:800,color:'#1d4ed8',border:'1px solid #93c5fd',borderRadius:999,padding:'2px 7px'}}>Need to Set assistant</span></span>
      <span>{open?'▾':'▸'}</span>
    </button>
    {open&&<div style={{padding:14}}>
      <div role="group" aria-label="Paralegal mode" style={{display:'flex',gap:8,marginBottom:12}}>
        <button type="button" aria-pressed={mode==='workflow'} onClick={()=>setMode('workflow')}>Need to Set</button>
        <button type="button" aria-pressed={mode==='research'} onClick={()=>setMode('research')}>Texas Case Research</button>
      </div>
      <div hidden={mode!=='research'}><TexasResearchPanel matters={matters} /></div>
      <div hidden={mode!=='workflow'}>
      <ParalegalStatus />
      <OutlookConnect />
      <CourtPortals />
      <p style={{margin:'8px 0 10px',color:'#475569',fontSize:13}}>Ask about Need to Set, or run an action. Emails are drafted for your review and never sent until you approve them.</p>
      <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:10}}>{TOOL_BUTTONS.map((b)=><button type="button" key={b.tool} disabled={busy} onClick={()=>void runTool(b.tool,b.args)} style={{fontSize:12}}>{b.label}</button>)}</div>
      <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:10}}><button type="button" disabled={busy} onClick={()=>void runCourtTool('court_portal_list',{})} style={{fontSize:12}}>Court portals</button></div>
      {!messages.length&&!reviews.length&&<div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:10}}>{QUICK_PROMPTS.map((prompt)=><button type="button" key={prompt} disabled={busy} onClick={()=>submit(prompt)} style={{fontSize:12}}>{prompt}</button>)}</div>}
      {reviews.map((review)=><EmailReview key={review.id} review={review} onSend={approveReview} onReject={rejectReview} busy={busy} />)}
      {!!messages.length&&<div style={{maxHeight:320,overflowY:'auto',display:'grid',gap:8,marginBottom:10}}>{messages.map((item,index)=><div key={`${item.role}-${index}`} style={{justifySelf:item.role==='user'?'end':'start',maxWidth:'88%',padding:'8px 10px',borderRadius:10,whiteSpace:'pre-wrap',background:item.role==='user'?'#dbeafe':'#fff',border:'1px solid #dbe4ee'}}><strong style={{fontSize:11,color:'#64748b'}}>{item.role==='user'?'You':'Paralegal'}</strong><div>{item.content}</div></div>)}</div>}
      {error&&<p role="alert" style={{color:'#b91c1c',margin:'6px 0'}}>{error}</p>}
      <div style={{display:'flex',gap:8}}><input value={message} onChange={(event)=>setMessage(event.target.value)} onKeyDown={(event)=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();void submit()}}} placeholder="Ask about Need to Set..." disabled={busy} style={{flex:1}}/><button type="button" onClick={()=>void submit()} disabled={busy||!message.trim()} style={{background:'#2563eb',color:'#fff',fontWeight:800}}>{busy?'Working...':'Ask'}</button></div>
      <ActionHistory refreshKey={refreshKey} />
      </div>
    </div>}
  </section>
}
