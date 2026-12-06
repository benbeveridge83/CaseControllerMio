import React, { useState, useEffect } from 'react'
import { courtClient } from './court-client.js'

const MODES = [{ value: 'missing', label: 'Only filings Mio does not have' }, { value: 'all', label: 'All available filings' }]

export default function CourtPortals({ matterId = '', causeNumber = '' }) {
  const [portals, setPortals] = useState([])
  const [keyConfigured, setKeyConfigured] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [credForm, setCredForm] = useState(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [county, setCounty] = useState('Brazoria County')
  const [cause, setCause] = useState(causeNumber || '')
  const [matter, setMatter] = useState(matterId || '')
  const [mode, setMode] = useState('missing')
  const [result, setResult] = useState(null)
  const [proposal, setProposal] = useState(null)

  async function load() { setBusy(true); setError(''); try { const s = await courtClient.portalStatus(); setPortals(s.portals); setKeyConfigured(s.credentialKeyConfigured) } catch (e) { setError(e.message || String(e)) } finally { setBusy(false) } }
  useEffect(() => { void load() }, [])

  async function saveCredential(id) { setBusy(true); setError(''); setNotice(''); try { await courtClient.saveCredential(id, { username, password }); setNotice('Credential saved (encrypted).'); setCredForm(null); setUsername(''); setPassword(''); await load() } catch (e) { setError(e.message || String(e)) } finally { setBusy(false) } }
  async function removeCredential(id) { setBusy(true); setError(''); setNotice(''); try { await courtClient.removeCredential(id); setNotice('Credential removed.'); await load() } catch (e) { setError(e.message || String(e)) } finally { setBusy(false) } }
  async function testCredential(id) { setBusy(true); setError(''); setNotice(''); try { const r = await courtClient.testCredential(id); setNotice(r.note || (r.verified ? 'Verified.' : 'Not verified.')) } catch (e) { setError(e.message || String(e)) } finally { setBusy(false) } }

  async function retrieve() { setBusy(true); setError(''); setNotice(''); setResult(null); setProposal(null); try { const d = await courtClient.retrieveDocket({ county, causeNumber: cause, matterId: matter || undefined, mode }); setResult(d); if (Array.isArray(d?.docket?.parties) && matter) { const ex = await courtClient.extractParties(d.docket); setProposal(await courtClient.proposeParties(matter, ex.parties || [])) } } catch (e) { setError(e.message || String(e)) } finally { setBusy(false) } }
  async function approveParties() { if (!proposal || !matter) return; setBusy(true); setError(''); setNotice(''); try { await courtClient.applyParties(matter, proposal.additions || [], proposal.updates || []); setNotice('Party changes applied.'); setProposal(null) } catch (e) { setError(e.message || String(e)) } finally { setBusy(false) } }

  const counties = portals.length ? portals : [{ county: 'Brazoria County', clerk: 'District Clerk', knowledge: { recordsEntry: 'Attorney Portal / Case Search', automation: 'Computer Use or paid service' } }]
  const selectedCounty = portals.find((p) => p.county === county)

  return <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
    <strong style={{ fontSize: 13 }}>Court Portal Connections</strong>
    <span style={{ fontSize: 11, color: keyConfigured ? '#15803d' : '#b45309' }}>{keyConfigured ? '● encryption key configured' : '○ encryption key not configured'}</span>
    {error && <p role="alert" style={{ color: '#b91c1c', margin: 0 }}>{error}</p>}
    {notice && <p style={{ color: '#15803d', margin: 0 }}>{notice}</p>}
    {counties.map((portal) => { const k = portal.knowledge || {}; return <div key={portal.id || portal.county} style={{ border: '1px solid #dbe4ee', borderRadius: 8, padding: 10, background: '#fff' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <div><strong>{portal.county}</strong> · {portal.clerk || 'District Clerk'} {portal.hasCredential && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, color: '#15803d' }}>✓ connected</span>}</div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" disabled={busy} onClick={() => { setCredForm(portal.id); setUsername(''); setPassword('') }} style={{ fontSize: 11 }}>{portal.hasCredential ? 'Edit' : 'Add'}</button>
          {portal.hasCredential && <button type="button" disabled={busy} onClick={() => void removeCredential(portal.id)} style={{ fontSize: 11 }}>Remove</button>}
          <button type="button" disabled={busy} onClick={() => void testCredential(portal.id)} style={{ fontSize: 11 }}>Test</button>
        </div>
      </div>
      {k.baseUrl && <div style={{ fontSize: 11, color: '#64748b' }}><a href={k.baseUrl} target="_blank" rel="noreferrer">{k.baseUrl}</a></div>}
      {k.recordsEntry && <div style={{ fontSize: 11, color: '#475569' }}>Access: {k.recordsEntry}</div>}
      {k.auth && <div style={{ fontSize: 11, color: '#475569' }}>Auth: {k.auth}</div>}
      {k.api && <div style={{ fontSize: 11, color: '#475569' }}>API: {k.api}</div>}
      {k.automation && <div style={{ fontSize: 11, color: '#475569' }}>Automation: {k.automation}</div>}
      {k.fees && <div style={{ fontSize: 11, color: '#475569' }}>Fees: {k.fees}</div>}
      {k.restrictions && <div style={{ fontSize: 11, color: '#b45309' }}>Restrictions: {k.restrictions}</div>}
      {credForm === portal.id && <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
        <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username" disabled={busy} style={{ flex: 1, minWidth: 120 }} />
        <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="Password" disabled={busy} style={{ flex: 1, minWidth: 120 }} />
        <button type="button" disabled={busy || !username || !password} onClick={() => void saveCredential(portal.id)}>Save</button>
        <button type="button" disabled={busy} onClick={() => setCredForm(null)}>Cancel</button>
      </div>}
    </div> })}
    <div style={{ border: '1px solid #dbe4ee', borderRadius: 8, padding: 10, background: '#fff' }}>
      <strong style={{ fontSize: 13 }}>Retrieve docket</strong>
      <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
        <select value={county} onChange={(e) => setCounty(e.target.value)} disabled={busy}>{counties.map((p) => <option key={p.county} value={p.county}>{p.county}</option>)}</select>
        <input value={cause} onChange={(e) => setCause(e.target.value)} placeholder="Cause number" disabled={busy} />
        {!matterId && <input value={matter} onChange={(e) => setMatter(e.target.value)} placeholder="Matter id (optional)" disabled={busy} />}
        <select value={mode} onChange={(e) => setMode(e.target.value)} disabled={busy}>{MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
        <button type="button" disabled={busy || !cause} onClick={() => void retrieve()}>{busy ? 'Working...' : 'Retrieve'}</button>
      </div>
      {selectedCounty?.knowledge?.fees && <div style={{ fontSize: 11, color: '#b45309', marginTop: 6 }}>Note: {selectedCounty.knowledge.fees} — document-access charges require your approval before download.</div>}
      {result && <div style={{ marginTop: 8, fontSize: 12 }}>
        <div>{result.fresh?.length ?? 0} new, {result.duplicates?.length ?? 0} already have (mode: {result.mode}).</div>
        {(result.fresh || []).map((f, i) => <div key={f.documentKey || i}>• {f.title || f.documentKey || '(filing)'}</div>)}
      </div>}
      {proposal && <div style={{ marginTop: 8, fontSize: 12, border: '1px solid #fde68a', background: '#fffbeb', borderRadius: 8, padding: 8 }}>
        <strong>Party changes to review</strong>
        <div>Additions: {(proposal.additions || []).map((p) => p.name).join(', ') || 'none'}</div>
        <div>Updates: {(proposal.updates || []).length} · Conflicts: {(proposal.conflicts || []).length}</div>
        <button type="button" disabled={busy || (!(proposal.additions || []).length && !(proposal.updates || []).length)} onClick={() => void approveParties()} style={{ marginTop: 6 }}>Approve & apply</button>
      </div>}
    </div>
  </div>
}
