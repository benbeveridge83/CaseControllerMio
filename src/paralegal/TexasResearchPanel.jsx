import React, { useState } from 'react'
import { supabase } from '../supabaseClient'
import { askTexasResearch } from './paralegal-client.js'
import TexasResearchHistory from './TexasResearchHistory.jsx'
import TexasResearchResult from './TexasResearchResult.jsx'
import RulingClassifierPanel from './RulingClassifierPanel.jsx'

export default function TexasResearchPanel({ matters = [] }) {
  const [message, setMessage] = useState('')
  const [keywords, setKeywords] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const [matterId, setMatterId] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyRevision, setHistoryRevision] = useState(0)
  const [linking, setLinking] = useState(false)
  const [notice, setNotice] = useState('')

  function openSaved(row) {
    setMessage(row.question)
    setKeywords(row.keywords)
    setMatterId(row.matter_id || '')
    setResult({...row.result,historyId:row.id,matterId:row.matter_id})
    setNotice('')
    setError('')
  }

  async function linkResult() {
    if (!result?.historyId || linking) return
    setLinking(true)
    setNotice('')
    setError('')
    try {
      const {data,error:linkError} = await supabase.from('mio_research_history')
        .update({matter_id:matterId || null}).eq('id',result.historyId).select('matter_id').single()
      if (linkError) throw linkError
      setResult(current=>({...current,matterId:data.matter_id}))
      setHistoryRevision(value=>value+1)
      setNotice(data.matter_id ? 'Saved to the matter’s Research tab.' : 'Matter link removed.')
    } catch {
      setError('Could not update the matter link.')
    } finally {
      setLinking(false)
    }
  }


  async function submit(event) {
    event.preventDefault()
    if (busy || linking || !message.trim()) return
    const draft = event.nativeEvent.submitter?.value === 'draft'
    setBusy(true)
    setError('')
    setResult(null)
    setNotice('')
    try {
      const response = await askTexasResearch({auth:supabase.auth, message, keywords, draft, matterId})
      setResult(response)
      if (response.historyId) setHistoryRevision(value=>value+1)
      else setNotice('This result could not be saved to your history.')

    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return <section aria-label="Texas Case Research">
    <button type="button" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(!historyOpen)}>
      {historyOpen ? 'Hide search history' : 'Search history'}
    </button>
    {historyOpen && <TexasResearchHistory revision={historyRevision} onOpen={openSaved} disabled={busy || linking} />}
    <form onSubmit={submit} style={{display:'grid',gap:8}}>
      <label htmlFor="texas-research-question">Question or relief requested</label>
      <textarea id="texas-research-question" rows={4} maxLength={5000} value={message}
        onChange={event=>setMessage(event.target.value)} placeholder="What must I show to modify a possession order?" />
      <label htmlFor="texas-research-keywords">Search terms or case citation (optional)</label>
      <input id="texas-research-keywords" maxLength={320} value={keywords}
        onChange={event=>setKeywords(event.target.value)} placeholder={'"material and substantial change" possession'} />
      <label htmlFor="texas-research-matter">Matter (optional)</label>
      <select id="texas-research-matter" disabled={busy || linking}
        value={matterId} onChange={event=>{setMatterId(event.target.value);setNotice('')}}>
        <option value="">No matter</option>
        {matters.map(matter=><option key={matter.id} value={matter.id}>
          {[matter.name,matter.cause_number].filter(Boolean).join(' · ')}
        </option>)}
      </select>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="submit" value="research" disabled={busy || linking || !message.trim()}>Research</button>
        <button type="submit" value="draft" disabled={busy || linking || !message.trim()}>Draft argument</button>
      </div>
    </form>
    {busy && <p role="status">Reviewing the opinion index…</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {result && <div>
      {result.matterId && <p>Linked matter: {matters.find(matter=>matter.id===result.matterId)?.name || 'Matter dashboard'}</p>}
      {!!result.historyId && matterId !== (result.matterId || '') && <button type="button" disabled={linking}
        onClick={()=>void linkResult()}>{matterId ? 'Attach this result to matter' : 'Remove matter link'}</button>}
      <TexasResearchResult key={result.historyId || 'unsaved'} result={result} />
    </div>}
    <RulingClassifierPanel />
  </section>
}
