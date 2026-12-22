import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { recordingsClient } from './recordingsClient.js'
import RecordingsSettings from './RecordingsSettings.jsx'
import RecordButton from './RecordButton.jsx'
import DepartmentDashboard from './DepartmentDashboard.jsx'
import './recordings.css'

function fmtSec(sec) {
  const n = Math.max(0, Number(sec) || 0)
  const m = Math.floor(n / 60)
  const s = Math.floor(n % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}
function fmtDate(iso) {
  if (!iso) return ''
  try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) } catch { return iso }
}
const TIER_LABEL = { high: 'High', medium: 'Medium', low: 'Low', unknown: 'Unknown' }

export default function RecordingsInbox({ userId }) {
  const [view, setView] = useState('inbox')
  const [recordings, setRecordings] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [matters, setMatters] = useState([])
  const [matterFilter, setMatterFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [syncResult, setSyncResult] = useState(null)

  const loadMatters = async () => {
    const { data } = await supabase.from('matters').select('id, name, cause_number').eq('is_active', true).order('name').limit(1000)
    setMatters(data || [])
  }
  const loadInbox = async () => {
    setBusy(true)
    try { const res = await recordingsClient.list({ status: 'pending' }); setRecordings(res.recordings || []) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  useEffect(() => { loadMatters(); loadInbox() }, [])
  useEffect(() => {
    if (!selectedId) { setDetail(null); return }
    let live = true
    recordingsClient.get(selectedId).then((r) => { if (live) setDetail(r.recording) }).catch(() => {})
    return () => { live = false }
  }, [selectedId])

  const sync = async () => {
    setBusy(true); setError('')
    try { const r = await recordingsClient.sync(); setSyncResult(r.summary); await loadInbox() }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const confirm = async (rec, matterId, participants = []) => {
    if (!matterId) { setError('Choose a matter first.'); return }
    setBusy(true); setError('')
    try { await recordingsClient.assign({ id: rec.id, matterId, participants }); await loadInbox(); setSelectedId(null) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const dismiss = async (rec, reason = '') => {
    setBusy(true); setError('')
    try { await recordingsClient.dismiss({ id: rec.id, reason }); await loadInbox(); setSelectedId(null) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const defer = async (rec) => {
    setBusy(true); setError('')
    try { await recordingsClient.defer({ id: rec.id }); await loadInbox(); setSelectedId(null) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const filteredMatters = useMemo(() => {
    const q = matterFilter.trim().toLowerCase()
    if (!q) return matters.slice(0, 50)
    return matters.filter((m) => `${m.name || ''} ${m.cause_number || ''}`.toLowerCase().includes(q)).slice(0, 50)
  }, [matters, matterFilter])

  if (view === 'settings') {
    return <RecordingsSettings onBack={() => setView('inbox')} />
  }
  if (view === 'pi') {
    return (
      <div>
        <div className="mio-rec-header" style={{ maxWidth: 1180, margin: '0 auto', padding: '12px 16px 0' }}>
          <button className="mio-rec-btn" onClick={() => setView('inbox')}>← Back to inbox</button>
        </div>
        <DepartmentDashboard department="personal_injury" userId={userId} />
      </div>
    )
  }

  return (
    <div className="mio-rec-shell">
      <div className="mio-rec-header">
        <h2>Recordings Inbox</h2>
        <div className="mio-rec-actions">
          <button className="mio-rec-btn" onClick={sync} disabled={busy}>Sync now</button>
          <button className="mio-rec-btn" onClick={() => setView('pi')}>Personal Injury</button>
          <button className="mio-rec-btn" onClick={() => setView('settings')}>Connections</button>
          <RecordButton userId={userId} onSaved={loadInbox} />
        </div>
      </div>

      {syncResult && (
        <div className="mio-rec-unknown" style={{ marginTop: 0 }}>
          Sync complete: {syncResult.map((s) => `${s.provider} ${s.created} new / ${s.deduped} duplicate`).join(' · ')}
        </div>
      )}
      {error && <div className="mio-rec-conflict">{error}</div>}

      <div className="mio-rec-meta">
        <span className="mio-rec-badge">{recordings.length} pending</span>
        <span className="mio-rec-hint">Pending recordings are excluded from matter retrieval until confirmed.</span>
      </div>

      <div className="mio-rec-list">
        {recordings.length === 0 && <div className="mio-rec-empty">No pending recordings. Use “Sync now” to pull from connected sources.</div>}
        {recordings.map((rec) => (
          <RecordingCard
            key={rec.id}
            rec={rec}
            detail={selectedId === rec.id ? detail : null}
            onSelect={() => setSelectedId(selectedId === rec.id ? null : rec.id)}
            matters={matters}
            filteredMatters={filteredMatters}
            matterFilter={matterFilter}
            setMatterFilter={setMatterFilter}
            onConfirm={confirm}
            onDismiss={dismiss}
            onDefer={defer}
            busy={busy}
          />
        ))}
      </div>
    </div>
  )
}

function RecordingCard({ rec, detail, onSelect, matters, filteredMatters, matterFilter, setMatterFilter, onConfirm, onDismiss, onDefer, busy }) {
  const [chosenMatter, setChosenMatter] = useState('')
  const [participants, setParticipants] = useState([])
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const audioRef = React.useRef(null)

  const topCandidate = (detail?.candidates || [])[0]
  useEffect(() => { if (topCandidate?.matterId) setChosenMatter(topCandidate.matterId) }, [topCandidate?.matterId])

  const addParticipant = () => {
    if (!newName.trim() && !newPhone.trim()) return
    setParticipants((p) => [...p, { name: newName.trim(), phone: newPhone.trim(), role: 'participant' }])
    setNewName(''); setNewPhone('')
  }
  const seek = (seg) => { if (audioRef.current && seg.startSec != null) { audioRef.current.currentTime = Number(seg.startSec); audioRef.current.play().catch(() => {}) } }

  return (
    <div className={`mio-rec-card ${detail ? 'is-selected' : ''}`}>
      <div className="mio-rec-card-head">
        <div style={{ flex: 1, minWidth: 220 }}>
          <div className="mio-rec-title" role="button" tabIndex={0} onClick={onSelect} style={{ cursor: 'pointer' }}>
            {rec.title} <span className={`mio-rec-badge ${rec.provider}`}>{rec.provider}</span>
          </div>
          <div className="mio-rec-meta">
            <span>{fmtDate(rec.startedAt)}</span>
            {rec.direction && <span>{rec.direction}</span>}
            {rec.durationSec != null && <span>{fmtSec(rec.durationSec)}</span>}
            {(rec.metadata?.phones || []).map((p) => <span key={p.number}>{p.number} ({p.provenance})</span>)}
          </div>
        </div>
        <button className="mio-rec-btn" onClick={onSelect}>{detail ? 'Collapse' : 'Review'}</button>
      </div>

      {detail && (
        <div style={{ marginTop: 12 }}>
          {detail.audioStorageRef
            ? <audio ref={audioRef} controls src={detail.audioStorageRef} style={{ width: '100%' }} />
            : <div className="mio-rec-unknown" style={{ marginTop: 0 }}>Audio preview is available after the recording is archived to OneDrive. Transcript timestamps are shown below.</div>}

          {(detail.segments || []).length > 0 && (
            <div className="mio-rec-segments">
              {(detail.segments || []).map((seg, i) => (
                <div key={i} className="mio-rec-seg" onClick={() => seek(seg)}>
                  <span className="mio-rec-seg-time">{fmtSec(seg.startSec)}</span>
                  {seg.speaker && <span className="mio-rec-seg-speaker">{seg.speaker}</span>}
                  <span className="mio-rec-seg-text">{seg.text}</span>
                </div>
              ))}
            </div>
          )}

          {detail.summary && <div className="mio-rec-hint" style={{ marginTop: 8 }}><strong>Summary:</strong> {detail.summary}</div>}

          <div className="mio-rec-candidates" style={{ marginTop: 12 }}>
            <div className="mio-rec-field" style={{ marginTop: 0 }}><label>Proposed matter</label></div>
            {(detail.candidates || []).length === 0 && <div className="mio-rec-unknown" style={{ marginTop: 0 }}>No confident matter match — select a matter manually or dismiss.</div>}
            {(detail.candidates || []).map((c) => (
              <div key={c.id} className={`mio-rec-cand tier-${c.confidenceTier} ${c.conflict ? 'mio-rec-cand-conflict' : ''}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <strong>{matters.find((m) => m.id === c.matterId)?.name || c.matterId}</strong>
                  <span className="mio-rec-badge">{TIER_LABEL[c.confidenceTier] || c.confidenceTier}</span>
                </div>
                {(c.evidence || []).map((e, i) => <div key={i} className="mio-rec-reason">• {e.reason}</div>)}
                {c.conflict && <div className="mio-rec-reason" style={{ color: '#991b1b' }}>⚠ conflicting evidence</div>}
                <button className="mio-rec-btn primary" style={{ marginTop: 6 }} onClick={() => setChosenMatter(c.matterId)}>Select</button>
              </div>
            ))}
          </div>

          <div className="mio-rec-field">
            <label>Assign to matter (searchable)</label>
            <input value={matterFilter} onChange={(e) => setMatterFilter(e.target.value)} placeholder="Search matters…" />
            <select value={chosenMatter} onChange={(e) => setChosenMatter(e.target.value)}>
              <option value="">— choose a matter —</option>
              {filteredMatters.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>

          <div className="mio-rec-field">
            <label>Participants (optional — never fabricate)</label>
            {(participants || []).map((p, i) => <div key={i} className="mio-rec-hint">• {p.name || '(unnamed)'}{p.phone ? ` — ${p.phone}` : ''}</div>)}
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Name" />
              <input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="Phone" />
              <button className="mio-rec-btn" type="button" onClick={addParticipant}>Add</button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <button className="mio-rec-btn primary" disabled={busy || !chosenMatter} onClick={() => onConfirm(rec, chosenMatter, participants)}>Confirm & archive</button>
            <button className="mio-rec-btn" disabled={busy} onClick={() => onDefer(rec)}>Defer</button>
            <button className="mio-rec-btn danger" disabled={busy} onClick={() => { const r = window.prompt('Reason (optional):'); onDismiss(rec, r || '') }}>Dismiss</button>
          </div>
        </div>
      )}
    </div>
  )
}
