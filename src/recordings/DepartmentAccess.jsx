import React, { useEffect, useState } from 'react'
import { recordingsClient } from './recordingsClient.js'
import './recordings.css'

const DEPARTMENTS = [
  { value: '*', label: 'Firm-wide (all departments + accounting)' },
  { value: 'personal_injury', label: 'Personal Injury' },
  { value: 'family_law', label: 'Family Law' },
]

// Admin-only: grant/revoke a colleague's access to a single department. The
// granting user must be unrestricted (no membership rows). Restricted users only
// see a read-only summary of what they can access.
export default function DepartmentAccess() {
  const [scopeInfo, setScopeInfo] = useState(null)
  const [memberships, setMemberships] = useState([])
  const [userId, setUserId] = useState('')
  const [department, setDepartment] = useState('personal_injury')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    setBusy(true); setError('')
    try {
      const s = await recordingsClient.myScope()
      setScopeInfo(s)
      if (s.unrestricted) setMemberships((await recordingsClient.listMemberships()).memberships || [])
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  useEffect(() => { load() }, [])

  const grant = async () => {
    if (!userId.trim()) { setError('Enter the colleague user id.'); return }
    setBusy(true); setError('')
    try { await recordingsClient.grantMembership(userId.trim(), department); setUserId(''); await load() }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const revoke = async (uid, dep) => {
    setBusy(true); setError('')
    try { await recordingsClient.revokeMembership(uid, dep); await load() }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  if (!scopeInfo) return <div className="mio-rec-hint">Loading access…</div>

  return (
    <div className="mio-rec-card" style={{ background: '#f8fafc' }}>
      <div className="mio-rec-title">Department access</div>
      {error && <div className="mio-rec-conflict" style={{ marginTop: 6 }}>{error}</div>}

      {!scopeInfo.unrestricted ? (
        <div className="mio-rec-hint" style={{ marginTop: 6 }}>
          You have access to: <strong>{scopeInfo.scope?.length ? scopeInfo.scope.join(', ') : 'no departments'}</strong>. Only a firm administrator can change access.
        </div>
      ) : (
        <div style={{ marginTop: 8 }}>
          <div className="mio-rec-hint">Grant a colleague access to one department. They will be restricted to that department (no Family Law, no firm-wide accounting).</div>
          <div className="mio-rec-field">
            <label>Colleague user id</label>
            <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="uuid" />
          </div>
          <div className="mio-rec-field">
            <label>Department</label>
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              {DEPARTMENTS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </div>
          <button className="mio-rec-btn primary" onClick={grant} disabled={busy}>Grant access</button>

          <div className="mio-rec-list" style={{ marginTop: 10 }}>
            {(memberships || []).map((m) => (
              <div key={m.userId + m.department} className="mio-rec-card" style={{ padding: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12 }}>{m.userId} — {m.department}</span>
                <button className="mio-rec-btn danger" onClick={() => revoke(m.userId, m.department)} disabled={busy}>Revoke</button>
              </div>
            ))}
            {memberships.length === 0 && <div className="mio-rec-hint">No restricted memberships yet.</div>}
          </div>
        </div>
      )}
    </div>
  )
}
