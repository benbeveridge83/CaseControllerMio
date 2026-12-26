import React, { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

const CONFIDENCE_ORDER = ['red', 'orange', 'unassessed', 'yellow', 'green']
const CONFIDENCE_LABEL = { red: 'Unverified', orange: 'Low', yellow: 'Moderate', green: 'High', unassessed: 'Unassessed' }
const CONFIDENCE_COLOR = { red: '#b91c1c', orange: '#c2410c', yellow: '#a16207', green: '#15803d', unassessed: '#64748b' }
const ALL = ''

export default function RulingClassifierPanel() {
  const [rows, setRows] = useState([])
  const [stats, setStats] = useState([])
  const [run, setRun] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [category, setCategory] = useState(ALL)
  const [trialAction, setTrialAction] = useState(ALL)
  const [appellate, setAppellate] = useState(ALL)
  const [overall, setOverall] = useState(ALL)
  const [needsReview, setNeedsReview] = useState(false)
  const [q, setQ] = useState('')

  useEffect(() => { void load() }, [category, trialAction, appellate, overall, needsReview, q])

  async function load() {
    setLoading(true); setError('')
    try {
      const [issueRes, statRes, runRes] = await Promise.all([
        supabase.rpc('mio_search_brief_issues', { p_category: category || null, p_trial_action: trialAction || null, p_appellate_disposition: appellate || null, p_overall_confidence: overall || null, p_needs_review: needsReview || null, p_q: q.trim() || null, p_limit: 500 }),
        supabase.rpc('mio_brief_confidence_stats_firm'),
        supabase.rpc('mio_brief_run_latest_firm'),
      ])
      if (issueRes.error) throw issueRes.error
      setRows(issueRes.data || [])
      setStats(statRes.data || [])
      setRun(Array.isArray(runRes.data) && runRes.data[0] ? runRes.data[0] : null)
    } catch { setError('Could not load challenged-ruling classifications.') } finally { setLoading(false) }
  }

  const overallCounts = stats.filter((s) => s.dimension === 'overall').reduce((acc, s) => { acc[s.key] = Number(s.cnt); return acc }, {})

  return <section aria-label="Challenged ruling classifications" style={{ marginTop: 24 }}>
    <h3>Challenged rulings &amp; confidence</h3>
    <p style={{ color: '#5b6b7b' }}>Trial-court rulings challenged in appellate briefs, with each appellate disposition and field-level confidence.</p>

    {run && <p role="status" style={{ fontSize: 13 }}>
      Latest run: {run.status} · {run.completed_items}/{run.total_items} done · {run.failed_items} failed · {run.skipped_items} skipped
      {(Number(run.input_tokens) + Number(run.output_tokens)) > 0 ? ` · ${(Number(run.input_tokens) + Number(run.output_tokens)).toLocaleString()} tokens · $${Number(run.est_cost_usd).toFixed(4)}` : ''}
    </p>}

    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0' }}>
      <input aria-label="Search rulings" placeholder="Search ruling, issue, or docket" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 220 }} />
      <select aria-label="Subject matter" value={category} onChange={(e) => setCategory(e.target.value)}>
        <option value={ALL}>All subjects</option>
        {['Conservatorship','Possession and access','Child support','Property','Spousal maintenance','Enforcement','DFPS','Protective orders','Attorney fees and sanctions','Evidence','Discovery','Procedure','Due process','Jurisdiction','Parentage','Divorce'].map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <select aria-label="Trial action" value={trialAction} onChange={(e) => setTrialAction(e.target.value)}>
        <option value={ALL}>Granted or denied</option>
        <option value="granted">Granted</option><option value="denied">Denied</option>
        <option value="partial">Partial</option><option value="other">Other</option><option value="unclear">Unclear</option>
      </select>
      <select aria-label="Appellate disposition" value={appellate} onChange={(e) => setAppellate(e.target.value)}>
        <option value={ALL}>Any disposition</option>
        {['affirmed','reversed','modified','partially_reversed','not_reached','waived','dismissed','unclear'].map((d) => <option key={d} value={d}>{d.replaceAll('_', ' ')}</option>)}
      </select>
      <select aria-label="Confidence" value={overall} onChange={(e) => setOverall(e.target.value)}>
        <option value={ALL}>Any confidence</option>
        {CONFIDENCE_ORDER.map((l) => <option key={l} value={l}>{CONFIDENCE_LABEL[l]}</option>)}
      </select>
      <label><input type="checkbox" checked={needsReview} onChange={(e) => setNeedsReview(e.target.checked)} /> Needs review</label>
      {!!Object.keys(overallCounts).length && <span style={{ fontSize: 12 }}>{CONFIDENCE_ORDER.filter((l) => overallCounts[l]).map((l) => `${CONFIDENCE_LABEL[l]}: ${overallCounts[l]}`).join(' · ')}</span>}
    </div>

    {loading && <p role="status">Loading classifications…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !rows.length && <p>No challenged rulings match these filters.</p>}
    {!!rows.length && <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
      <thead><tr style={{ textAlign: 'left', borderBottom: '2px solid #c8d0d8' }}>
        <th>Docket</th><th>Issue</th><th>Ruling challenged</th><th>Trial</th><th>Appeal</th><th>Confidence</th>
      </tr></thead>
      <tbody>{rows.map((row) => <tr key={`${row.media_version_id}:${row.issue_key}`} style={{ borderBottom: '1px solid #e2e8f0', verticalAlign: 'top' }}>
        <td style={{ padding: 6 }}>{row.docket_no}<br /><span style={{ color: '#5b6b7b' }}>{row.category} · {row.subcategory}</span></td>
        <td style={{ padding: 6 }}>{row.brief_issue_reference || row.issue_key}</td>
        <td style={{ padding: 6 }}>{row.challenged_ruling}<br /><span style={{ color: '#5b6b7b' }}>{row.disposition_detail}</span></td>
        <td style={{ padding: 6 }}>{row.trial_action}</td>
        <td style={{ padding: 6 }}>{row.appellate_disposition.replaceAll('_', ' ')}</td>
        <td style={{ padding: 6 }}><span style={{ fontWeight: 600, color: CONFIDENCE_COLOR[row.overall_confidence] }}>{CONFIDENCE_LABEL[row.overall_confidence]}</span>
          {row.opinion_reference && <div style={{ color: '#5b6b7b', fontSize: 12 }}>{row.opinion_reference}</div>}</td>
      </tr>)}</tbody>
    </table>}
  </section>
}