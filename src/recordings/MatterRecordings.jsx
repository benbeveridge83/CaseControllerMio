import React, { useEffect, useState } from 'react'
import { recordingsClient } from './recordingsClient.js'
import RecordButton from './RecordButton.jsx'
import './recordings.css'

function fmtSec(sec) { const n = Math.max(0, Number(sec) || 0); return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}` }
function fmtDate(iso) { if (!iso) return ''; try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) } catch { return iso } }

// Matter-dashboard Recordings tab: confirmed recordings, participants, dates,
// play/seek, transcript, summary, source links, and import status.
export default function MatterRecordings({ matterId, userId }) {
  const [recordings, setRecordings] = useState([])
  const [detail, setDetail] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    setBusy(true); setError('')
    try { const r = await recordingsClient.matter(matterId); setRecordings(r.recordings || []) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  useEffect(() => { if (matterId) load() }, [matterId])

  const open = async (id) => {
    try { const r = await recordingsClient.get(id); setDetail(r.recording) } catch (e) { setError(e.message) }
  }

  return (
    <div className="mio-rec-shell" style={{ padding: 12 }}>
      <div className="mio-rec-header">
        <h2 style={{ fontSize: 16 }}>Recordings</h2>
        <RecordButton userId={userId} matterId={matterId} onSaved={load} />
      </div>
      {error && <div className="mio-rec-conflict">{error}</div>}
      {recordings.length === 0 && <div className="mio-rec-empty">No confirmed recordings for this matter yet.</div>}

      <div className="mio-rec-list">
        {recordings.map((rec) => (
          <div key={rec.id} className="mio-rec-card">
            <div className="mio-rec-title">
              {rec.title} <span className={`mio-rec-badge ${rec.provider}`}>{rec.provider}</span>
              <span className="mio-rec-badge" style={{ marginLeft: 6 }}>{rec.status}</span>
            </div>
            <div className="mio-rec-meta" style={{ marginTop: 4 }}>
              <span>{fmtDate(rec.startedAt)}</span>
              {rec.direction && <span>{rec.direction}</span>}
              {rec.durationSec != null && <span>{fmtSec(rec.durationSec)}</span>}
            </div>
            <button className="mio-rec-btn" style={{ marginTop: 8 }} onClick={() => (detail?.id === rec.id ? setDetail(null) : open(rec.id))}>
              {detail?.id === rec.id ? 'Hide' : 'View transcript'}
            </button>

            {detail?.id === rec.id && (
              <div style={{ marginTop: 10 }}>
                {detail.audioStorageRef && <audio controls src={detail.audioStorageRef} style={{ width: '100%' }} />}
                {detail.summary && <div className="mio-rec-hint" style={{ marginTop: 6 }}><strong>Summary:</strong> {detail.summary}</div>}
                {(detail.segments || []).map((seg, i) => (
                  <div key={i} className="mio-rec-seg" style={{ cursor: 'default' }}>
                    <span className="mio-rec-seg-time">{fmtSec(seg.startSec)}</span>
                    {seg.speaker && <span className="mio-rec-seg-speaker">{seg.speaker}</span>}
                    <span className="mio-rec-seg-text">{seg.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
