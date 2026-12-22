import React, { useEffect, useMemo, useState } from 'react'
import { recordingsClient } from './recordingsClient.js'
import './recordings.css'

function fmtSec(sec) { const n = Math.max(0, Number(sec) || 0); return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}` }
function fmtDate(iso) { if (!iso) return ''; try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) } catch { return iso } }

const DEPT_LABEL = { personal_injury: 'Personal Injury', family_law: 'Family Law' }

export default function DepartmentDashboard({ department = 'personal_injury', userId }) {
  const [summary, setSummary] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(null)

  const load = async () => {
    setBusy(true); setError('')
    try { const r = await recordingsClient.departmentSummary(department); setSummary(r.summary) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  useEffect(() => { load() }, [department])

  const sections = useMemo(() => {
    if (!summary) return []
    return [
      { key: 'incomingCalls', label: 'Incoming calls', rows: summary.incomingCalls },
      { key: 'outgoingCalls', label: 'Outgoing calls', rows: summary.outgoingCalls },
      { key: 'missedCalls', label: 'Missed calls', rows: summary.missedCalls },
      { key: 'voicemails', label: 'Voicemails', rows: summary.voicemails },
      { key: 'recordings', label: 'Call recordings', rows: summary.recordings },
      { key: 'leads', label: 'Leads & intake', rows: summary.leads },
    ]
  }, [summary])

  return (
    <div className="mio-rec-shell" style={{ padding: 12 }}>
      <div className="mio-rec-header">
        <h2 style={{ fontSize: 16 }}>{DEPT_LABEL[department] || department} Communications</h2>
        <button className="mio-rec-btn" onClick={load} disabled={busy}>Refresh</button>
      </div>
      {error && <div className="mio-rec-conflict">{error}</div>}

      {summary && (
        <div className="mio-rec-meta">
          {Object.entries(summary.counts).map(([k, v]) => (
            <span key={k} className="mio-rec-badge">{k}: {v}</span>
          ))}
        </div>
      )}

      {sections.map((section) => (
        <div key={section.key}>
          <div className="mio-rec-title" style={{ fontSize: 13, marginTop: 10, color: '#475569' }}>
            {section.label} <span className="mio-rec-badge">{section.rows.length}</span>
          </div>
          {section.rows.length === 0 && <div className="mio-rec-hint">None.</div>}
          <div className="mio-rec-list" style={{ marginTop: 6 }}>
            {section.rows.map((rec) => (
              <div key={rec.id} className="mio-rec-card" style={{ padding: 10 }}>
                <div className="mio-rec-title" style={{ fontSize: 14 }}>
                  {rec.title} <span className={`mio-rec-badge ${rec.provider}`}>{rec.provider}</span>
                  {rec.missed && <span className="mio-rec-badge" style={{ background: '#fee2e2', color: '#991b1b' }}>missed</span>}
                </div>
                <div className="mio-rec-meta">
                  <span>{fmtDate(rec.startedAt)}</span>
                  {rec.direction && <span>{rec.direction}</span>}
                  {rec.durationSec != null && <span>{fmtSec(rec.durationSec)}</span>}
                  {(rec.metadata?.phones || []).map((p) => <span key={p.number}>{p.number} ({p.provenance})</span>)}
                  {rec.matterId && <span>matter: {rec.matterId.slice(0, 8)}…</span>}
                </div>
                <button className="mio-rec-btn" style={{ marginTop: 6 }} onClick={() => setExpanded(expanded === rec.id ? null : rec.id)}>
                  {expanded === rec.id ? 'Hide' : 'Transcript'}
                </button>
                {expanded === rec.id && <RecordingDetail id={rec.id} />}
              </div>
            ))}
          </div>
        </div>
      ))}

      {!summary && !busy && <div className="mio-rec-empty">No data. Run Sync now from the Recordings Inbox first.</div>}
    </div>
  )
}

function RecordingDetail({ id }) {
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { let live = true; recordingsClient.get(id).then((r) => { if (live) setDetail(r.recording) }).catch((e) => { if (live) setError(e.message) }); return () => { live = false } }, [id])

  if (error) return <div className="mio-rec-conflict" style={{ marginTop: 6 }}>{error}</div>
  if (!detail) return <div className="mio-rec-hint" style={{ marginTop: 6 }}>Loading…</div>

  return (
    <div style={{ marginTop: 8 }}>
      {detail.audioStorageRef && <audio controls src={detail.audioStorageRef} style={{ width: '100%' }} />}
      {detail.summary && <div className="mio-rec-hint" style={{ marginTop: 6 }}><strong>Summary:</strong> {detail.summary}</div>}
      {(detail.segments || []).map((seg, i) => (
        <div key={i} className="mio-rec-seg" style={{ cursor: 'default' }}>
          <span className="mio-rec-seg-time">{fmtSec(seg.startSec)}</span>
          {seg.speaker && <span className="mio-rec-seg-speaker">{seg.speaker}</span>}
          <span className="mio-rec-seg-text">{seg.text}</span>
        </div>
      ))}
      {(detail.candidates || []).length > 0 && (
        <div className="mio-rec-candidates" style={{ marginTop: 8 }}>
          <div className="mio-rec-field" style={{ marginTop: 0 }}><label>AI-suggested matter assignment</label></div>
          {(detail.candidates || []).map((c) => (
            <div key={c.id} className={`mio-rec-cand tier-${c.confidenceTier}`}>
              <strong>{c.matterId || 'unknown'}</strong> <span className="mio-rec-badge">{c.confidenceTier}</span>
              {(c.evidence || []).map((e, i) => <div key={i} className="mio-rec-reason">• {e.reason}</div>)}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
