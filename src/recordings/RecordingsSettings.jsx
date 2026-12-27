import React, { useEffect, useState } from 'react'
import { recordingsClient } from './recordingsClient.js'
import DepartmentAccess from './DepartmentAccess.jsx'
import './recordings.css'

export default function RecordingsSettings({ onBack }) {
  const [sangoma, setSangoma] = useState(null)
  const [sangomaDate, setSangomaDate] = useState('')
  const [sangomaResult, setSangomaResult] = useState(null)
  const [sangomaBusy, setSangomaBusy] = useState(false)
  const [status, setStatus] = useState(null)
  const [plaud, setPlaud] = useState(null)
  const [busy, setBusy] = useState(false)
  const [plaudBusy, setPlaudBusy] = useState(false)
  const [error, setError] = useState('')
  const [syncResult, setSyncResult] = useState(null)
  const [plaudResult, setPlaudResult] = useState(null)

  const load = async () => {
    setBusy(true); setError('')
    try {
      setSangoma(await recordingsClient.sangomaPreviewStatus())
      setStatus(await recordingsClient.status())
      setPlaud(await recordingsClient.plaudStatus())
    }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  useEffect(() => { load() }, [])

  const connectPlaud = async () => {
    setPlaudBusy(true); setError('')
    try {
      const { authorizeUrl } = await recordingsClient.plaudAuthorize()
      window.location.href = authorizeUrl
    } catch (e) { setError(e.message); setPlaudBusy(false) }
  }
  const disconnectPlaud = async () => {
    setPlaudBusy(true); setError('')
    try { setPlaud(await recordingsClient.plaudDisconnect()) }
    catch (e) { setError(e.message) } finally { setPlaudBusy(false); load() }
  }
  const testPlaud = async () => {
    setPlaudBusy(true); setError(''); setPlaudResult(null)
    try { setPlaudResult(await recordingsClient.plaudTest()) }
    catch (e) { setError(e.message) } finally { setPlaudBusy(false) }
  }

  const testSangoma = async () => {
    setSangomaBusy(true); setSangomaResult(null); setError('')
    try { setSangomaResult(await recordingsClient.sangomaPreview(sangomaDate)) }
    catch (e) { setError(e.message) } finally { setSangomaBusy(false) }
  }

  const test = async () => {
    setBusy(true); setError('')
    try { setStatus(await recordingsClient.status()); setSyncResult(null) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const sync = async () => {
    setBusy(true); setError('')
    try { const r = await recordingsClient.sync(); setSyncResult(r.summary) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="mio-rec-shell">
      <div className="mio-rec-header">
        <h2>Connections — Recordings</h2>
        <button className="mio-rec-btn" onClick={onBack}>← Back to inbox</button>
      </div>
      {error && <div className="mio-rec-conflict">{error}</div>}

      <div className="mio-rec-meta">
        <button className="mio-rec-btn primary" onClick={sync} disabled={busy}>Sync now</button>
        <button className="mio-rec-btn" onClick={test} disabled={busy}>Test connection</button>
      </div>

      {syncResult && (
        <div className="mio-rec-unknown" style={{ marginTop: 0 }}>
          Sync: {syncResult.map((s) => `${s.provider} ${s.created} new / ${s.deduped} duplicate`).join(' · ')}
        </div>
      )}

      <div className="mio-rec-list">
        {(status?.providers || []).map((p) => (
          <div key={p.provider} className="mio-rec-card">
            <div className="mio-rec-title">{p.provider} <span className={`mio-rec-badge ${p.provider}`}>{p.mode || 'unknown'}</span></div>
            <div className="mio-rec-meta" style={{ marginTop: 4 }}>
              <span>{p.disabled ? 'Disabled' : (p.connected ? 'Connected' : 'Not connected')}</span>
              {p.account && <span>{p.account}</span>}
              {p.error && <span style={{ color: '#b91c1c' }}>{p.error}</span>}
            </div>
            {p.supports && <div className="mio-rec-hint" style={{ marginTop: 4 }}>Capabilities: {Object.entries(p.supports).filter(([, v]) => v).map(([k]) => k).join(', ')}</div>}
            {p.note && <div className="mio-rec-hint" style={{ marginTop: 4 }}>{p.note}</div>}
          </div>
        ))}
        {(!status || (status.providers || []).length === 0) && <div className="mio-rec-empty">Loading provider status…</div>}
      </div>

      <div className="mio-rec-card">
        <div className="mio-rec-title">Sangoma — call-log connection</div>
        <div className="mio-rec-meta">
          <span>Call logs: {sangoma?.callLogs === 'ready_to_test' ? 'Ready to test' : 'Not connected'}</span>
          <span>Recording playback: Not connected</span>
          <span>Voicemail import: Not connected</span>
        </div>
        <div className="mio-rec-hint">Preview-only administrator diagnostic. Press 1 routes to Family Law; press 2 routes to Personal Injury. Actual routing evidence determines department; ambiguous calls remain unclassified. No recordings or call logs are saved by this test.</div>
        <div className="mio-rec-meta">
          <label>Test call date <input type="date" value={sangomaDate} onChange={e => setSangomaDate(e.target.value)} /></label>
          <button className="mio-rec-btn" disabled={!sangomaDate || sangomaBusy || sangoma?.callLogs !== 'ready_to_test'} onClick={testSangoma}>Test Sangoma call logs</button>
        </div>
        {sangomaResult && <div className="mio-rec-hint">
          {sangomaResult.calls} calls · Family Law {sangomaResult.stats.family_law} · Personal Injury {sangomaResult.stats.personal_injury} · Unclassified {sangomaResult.stats.unclassified}
          {' · Voicemail reached '}{sangomaResult.stats.voicemailReached}{' · No answer '}{sangomaResult.stats.noAnswer}
          {' · Recording references '}{sangomaResult.stats.recordingReferenced}
          <p>{sangomaResult.note}</p>
          {sangomaResult.unverifiedDateCalls > 0 && <p>{sangomaResult.unverifiedDateCalls} calls have unverified dates.</p>}
        </div>}
      </div>

      <div className="mio-rec-card" style={{ background: '#f0fdfa', border: '1px solid #99f6e4' }}>
        <div className="mio-rec-title">PLAUD <span className={`mio-rec-badge plaud`}>plaud</span></div>
        <div className="mio-rec-meta" style={{ marginTop: 4 }}>
          <span>{plaud?.connected ? 'Connected' : 'Not connected'}</span>
          {plaud?.account && <span>{plaud.account}</span>}
        </div>
        <div className="mio-rec-hint" style={{ marginTop: 6 }}>
          Connects to the PLAUD MCP server (https://mcp.plaud.ai/mcp) via browser OAuth. Recording metadata, transcripts, summaries and audio download links sync automatically once connected.
        </div>
        <div className="mio-rec-meta" style={{ marginTop: 8, gap: 8 }}>
          {!plaud?.connected ? (
            <button className="mio-rec-btn primary" onClick={connectPlaud} disabled={plaudBusy}>Connect PLAUD</button>
          ) : (
            <>
              <button className="mio-rec-btn" onClick={testPlaud} disabled={plaudBusy}>Test PLAUD retrieval</button>
              <button className="mio-rec-btn" onClick={disconnectPlaud} disabled={plaudBusy}>Disconnect</button>
            </>
          )}
        </div>
        {plaudResult && (
          <div className="mio-rec-hint" style={{ marginTop: 6 }}>
            Test: {plaudResult.recordingsFound} recording(s) found
            {plaudResult.transcriptSegments != null ? ` · ${plaudResult.transcriptSegments} transcript segment(s)` : ''}
            {plaudResult.transcriptError ? ` · transcript: ${plaudResult.transcriptError}` : ''}
          </div>
        )}
      </div>

      <div className="mio-rec-card" style={{ background: '#f8fafc' }}>
        <div className="mio-rec-title">PLAUD fallback / strict mode</div>
        <div className="mio-rec-meta" style={{ marginTop: 4 }}>
          <span>Fallback transport: {plaud?.fallback || 'unknown'}</span>
          {plaud?.strict && <span>strict (no synthetic fallback)</span>}
        </div>
        <div className="mio-rec-hint" style={{ marginTop: 6, lineHeight: 1.6 }}>{plaud?.instructions || ''}</div>
      </div>

      <div className="mio-rec-card" style={{ background: '#f8fafc' }}>
        <div className="mio-rec-title">Owner checklist (before live enablement)</div>
        <ul className="mio-rec-hint" style={{ margin: '8px 0 0 16px', lineHeight: 1.6 }}>
          <li>PLAUD: confirm Personal vs Team workspace; provide one non-confidential test recording; complete the supported MCP/CLI sign-in.</li>
          <li>Sangoma PBXact: confirm edition/plan + API/CDR/Call-Recording modules; provide restricted read-only OAuth/GraphQL scopes and an authenticated audio export method.</li>
          <li>OneDrive: verify the existing Microsoft connection is writable for a test matter folder.</li>
          <li>AI: select the approved transcription/AI provider and confirm data-retention terms before live transcript analysis.</li>
        </ul>
        <div className="mio-rec-hint" style={{ marginTop: 8 }}>This screen uses mock adapters until live provider credentials are authorized. No real recordings are enabled.</div>
      </div>

      <DepartmentAccess />
    </div>
  )
}
