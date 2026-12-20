import React, { useRef, useState } from 'react'
import { formatTexasResearchCopy } from './texas-research-result.js'

export default function TexasResearchResult({ result }) {
  const sourceList = useRef(null)
  const [withSources, setWithSources] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  const [allExpanded, setAllExpanded] = useState(false)
  const sources = result.sources || []

  function syncExpanded() {
    const details = sourceList.current?.querySelectorAll('details') || []
    setAllExpanded(details.length > 0 && Array.from(details).every(item => item.open))
  }

  function toggleExcerpts() {
    for (const details of sourceList.current?.querySelectorAll('details') || []) details.open = !allExpanded
    syncExpanded()
  }

  async function copyResult() {
    try {
      await navigator.clipboard.writeText(formatTexasResearchCopy(result, withSources))
      setCopyStatus(withSources && sources.length ? 'Copied with source opinions.' : 'Copied result.')
    } catch {
      setCopyStatus('Clipboard unavailable. Select the text to copy it manually.')
    }
  }

  return <div>
    <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
      <button type="button" onClick={copyResult}>Copy result</button>
      {!!sources.length && <label>
        <input type="checkbox" checked={withSources}
          onChange={event=>{setWithSources(event.target.checked);setCopyStatus('')}} /> Include source opinions
      </label>}
      {copyStatus && <span role="status">{copyStatus}</span>}
    </div>
    <p style={{whiteSpace:'pre-wrap'}}>{result.text}</p>
    {!!sources.length && <>
      <h3>Source opinions to review</h3>
      <button type="button" onClick={toggleExcerpts}>
        {allExpanded ? 'Collapse all excerpts' : 'Expand all excerpts'}
      </button>
      <p>The collection is partial. Check the cited passages and subsequent treatment before filing.</p>
      <ol ref={sourceList}>{sources.map(source=><li key={source.id}>
        <a href={source.source_url} target="_blank" rel="noreferrer">{source.title}</a>
        {' · '}{source.court}{' · '}{source.decided_on}{source.citation ? ' · ' + source.citation : ''}
        {source.excerpt && <details onToggle={syncExpanded}>
          <summary>Excerpt</summary><p style={{whiteSpace:'pre-wrap'}}>{source.excerpt}</p>
        </details>}
      </li>)}</ol>
    </>}
  </div>
}
