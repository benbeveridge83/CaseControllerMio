import React, { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { recordingsClient } from './recordingsClient.js'
import './recordings.css'

// Browser microphone capture. This records an in-person conversation via the
// user's mic and saves it as a "mio" recording — it is NOT automatic two-sided
// PSTN/mobile call capture. Requires explicit consent before saving.
export default function RecordButton({ userId, matterId = null, onSaved }) {
  const [state, setState] = useState('idle') // idle | recording | preview
  const [title, setTitle] = useState('')
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [previewUrl, setPreviewUrl] = useState(null)
  const recorderRef = useRef(null)
  const chunksRef = useRef([])
  const startedAtRef = useRef(null)

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  const start = async () => {
    setError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      chunksRef.current = []
      recorder.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data) }
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        setPreviewUrl(URL.createObjectURL(blob))
        setState('preview')
      }
      recorder.start()
      recorderRef.current = recorder
      startedAtRef.current = Date.now()
      setState('recording')
    } catch (e) {
      setError(e?.name === 'NotAllowedError' ? 'Microphone permission was denied.' : (e.message || 'Could not start recording.'))
    }
  }
  const stop = () => { recorderRef.current?.stop(); recorderRef.current = null }
  const reset = () => { setPreviewUrl(null); setState('idle'); setConsent(false); setTitle('') }

  const save = async () => {
    if (!consent) { setError('Consent is required before saving this recording.'); return }
    setBusy(true); setError('')
    try {
      const blob = await (await fetch(previewUrl)).blob()
      const path = `${userId || 'anon'}/${Date.now()}.${blob.type.includes('webm') ? 'webm' : 'webm'}`
      const { error: upErr } = await supabase.storage.from('mio-recordings').upload(path, blob, { contentType: blob.type || 'audio/webm' })
      if (upErr) throw new Error(upErr.message || 'Upload failed.')
      const durationSec = Math.round((Date.now() - (startedAtRef.current || Date.now())) / 1000)
      await recordingsClient.capture({ title: title || 'In-person recording', matterId, storagePath: path, durationSec })
      reset()
      if (onSaved) await onSaved()
    } catch (e) {
      setError(e.message || 'Could not save the recording.')
    } finally { setBusy(false) }
  }

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 8, minWidth: 260 }}>
      {state === 'idle' && <button className="mio-rec-btn primary" type="button" onClick={start}>🎙 Record in-person</button>}
      {state === 'recording' && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className="mio-rec-record-indicator"><span className="mio-rec-record-dot" />Recording…</span>
          <button className="mio-rec-btn danger" type="button" onClick={stop}>Stop</button>
        </div>
      )}
      {state === 'preview' && (
        <div className="mio-rec-card" style={{ padding: 10 }}>
          <audio src={previewUrl} controls style={{ width: '100%' }} />
          <div className="mio-rec-field">
            <label>Title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="In-person recording" />
          </div>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            I confirm this recording complies with the firm's recording/consent policy.
          </label>
          {error && <div className="mio-rec-conflict" style={{ marginTop: 6 }}>{error}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="mio-rec-btn primary" disabled={busy} onClick={save}>Save recording</button>
            <button className="mio-rec-btn" disabled={busy} onClick={reset}>Discard</button>
          </div>
          <div className="mio-rec-hint" style={{ marginTop: 6 }}>This captures an in-person conversation only — not a two-sided phone call.</div>
        </div>
      )}
      {error && state === 'idle' && <div className="mio-rec-conflict">{error}</div>}
    </div>
  )
}
