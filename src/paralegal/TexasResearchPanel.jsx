import React, { useState } from 'react'
import { supabase } from '../supabaseClient'
import { askTexasResearch } from './paralegal-client.js'

export default function TexasResearchPanel() {
  const [message, setMessage] = useState('')
  const [keywords, setKeywords] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)

  async function submit(event) {
    event.preventDefault()
    if (busy || !message.trim()) return
    const draft = event.nativeEvent.submitter?.value === 'draft'
    setBusy(true)
    setError('')
    setResult(null)
    try {
      setResult(await askTexasResearch({auth:supabase.auth, message, keywords, draft}))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return <section aria-label="Texas Case Research">
    <form onSubmit={submit} style={{display:'grid',gap:8}}>
      <label htmlFor="texas-research-question">Question or relief requested</label>
      <textarea id="texas-research-question" rows={4} maxLength={5000} value={message}
        onChange={event=>setMessage(event.target.value)} placeholder="What must I show to modify a possession order?" />
      <label htmlFor="texas-research-keywords">Search terms or case citation (optional)</label>
      <input id="texas-research-keywords" maxLength={320} value={keywords}
        onChange={event=>setKeywords(event.target.value)} placeholder={'"material and substantial change" possession'} />
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="submit" value="research" disabled={busy || !message.trim()}>Research</button>
        <button type="submit" value="draft" disabled={busy || !message.trim()}>Draft argument</button>
      </div>
    </form>
    {busy && <p role="status">Reviewing the opinion index…</p>}
    {error && <p role="alert">{error}</p>}
    {result && <div aria-live="polite">
      <p style={{whiteSpace:'pre-wrap'}}>{result.text}</p>
      {!!result.sources.length && <>
        <h3>Source opinions to review</h3>
        <p>The collection is partial. Check the cited passages and subsequent treatment before filing.</p>
        <ol>{result.sources.map(source=><li key={source.id}>
          <a href={source.source_url} target="_blank" rel="noreferrer">{source.title}</a>
          {' · '}{source.court}{' · '}{source.decided_on}{source.citation ? ' · ' + source.citation : ''}
          <details><summary>Excerpt</summary><p style={{whiteSpace:'pre-wrap'}}>{source.excerpt}</p></details>
        </li>)}</ol>
      </>}
    </div>}
  </section>
}
