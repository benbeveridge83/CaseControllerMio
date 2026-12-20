import React, { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import TexasResearchResult from './TexasResearchResult.jsx'

export default function TexasResearchHistory({ matterId, revision = 0, onOpen, disabled }) {
  const [page, setPage] = useState(0)
  const pageSize = 20
  const [rows, setRows] = useState([])
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')

  useEffect(()=>{
    let active = true
    setLoading(true)
    setError('')
    let query = supabase.from('mio_research_history').select('id,matter_id,question,draft,created_at')
      .order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*pageSize,(page+1)*pageSize)
    if (matterId) query = query.eq('matter_id',matterId)
    void (async()=>{
      try {
        const {data,error:loadError} = await query
        if (loadError) throw loadError
        if (active) setRows(data || [])
      } catch {
        if (active) setError('Could not load saved research.')
      } finally {
        if (active) setLoading(false)
      }
    })()
    return ()=>{ active = false }
  },[matterId,revision,page])

  async function open(id) {
    setOpening(true)
    setError('')
    try {
      let query = supabase.from('mio_research_history')
        .select('id,matter_id,question,keywords,draft,created_at,result').eq('id',id)
      if (matterId) query = query.eq('matter_id',matterId)
      const {data,error:openError} = await query.single()
      if (openError) throw openError
      if (onOpen) onOpen(data)
      else setSelected(data)
    } catch {
      setError('Could not open that saved search.')
    } finally {
      setOpening(false)
    }
  }

  return <div>
    {loading && <p role="status">Loading saved research…</p>}
    {error && <p role="alert">{error}</p>}
    {!rows.length && !error && !loading && <p>{matterId ? 'No searches are attached to this matter yet.' : 'No completed searches yet.'}</p>}
    {!!rows.length && <ul>{rows.slice(0,pageSize).map(row=><li key={row.id}>
      <button type="button" disabled={disabled || opening} onClick={()=>void open(row.id)}>{row.question}</button>
      {' · '}{new Date(row.created_at).toLocaleString()}{row.draft ? ' · Draft argument' : ''}
    </li>)}</ul>}
    {page > 0 && <button type="button" disabled={loading} onClick={()=>setPage(page-1)}>Newer searches</button>}
    {rows.length > pageSize && <button type="button" disabled={loading} onClick={()=>setPage(page+1)}>Older searches</button>}
    {selected && <section aria-label="Saved research result">
      <h3>{selected.question}</h3>
      {selected.keywords && <p>Search terms: {selected.keywords}</p>}
      <TexasResearchResult key={selected.id} result={selected.result} />
    </section>}
  </div>
}
