import { useEffect, useState } from 'react'
import { signatureRequest } from './api.js'
import SignaturePdf from './SignaturePdf.jsx'
import SignaturePad from './SignaturePad.jsx'
import { validSignatureDrawing } from './signatureDrawing.js'
import './signatures.css'

export default function SignDocument({ id, signerId, token }) {
  const [request, setRequest] = useState(null)
  const [drawing, setDrawing] = useState([])
  const [consent, setConsent] = useState(false)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const hasSignature = validSignatureDrawing(drawing)

  useEffect(() => {
    const controller = new AbortController()
    signatureRequest('load', { id, signer_id: signerId, token }, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setRequest(result) })
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message) })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [id, signerId, token, reload])

  async function sign(event) {
    event.preventDefault()
    if (busy || !ready || !consent || !hasSignature) return
    setBusy(true)
    setError('')
    try {
      setRequest(await signatureRequest('sign', {
        id, signer_id: signerId, token, drawing, consent, date: request.date, original_sha256: request.original_sha256,
      }))
    } catch (problem) {
      setError(problem.message)
    } finally {
      setBusy(false)
    }
  }

  return <main className="mio-sign mio-sign-public">
    <section className="mio-sign-card">
      <h1>{request?.document_name || 'Document e-signature'}</h1>
      {error && <p role="alert" className="mio-sign-error">{error}</p>}
      {!request && busy && <p role="status">Opening your signing request…</p>}
      {!request && error && <button type="button" onClick={() => {
        setBusy(true); setError(''); setReload(value => value + 1)
      }}>Try again</button>}
      {request?.status === 'signature_received' && <>
        <p role="status">Your signature is recorded. Use this link to download the completed PDF once everyone has signed.</p>
        <button type="button" disabled={busy} onClick={() => {
          setBusy(true); setError(''); setReload(value => value + 1)
        }}>Check status</button>
      </>}
      {request?.status === 'signed' && <>
        <p role="status">Your document is signed.</p>
        <a href={request.download_url} referrerPolicy="no-referrer">Download signed PDF</a>
      </>}
      {request?.status === 'awaiting_signature' && <>
        <p>Prepared for {request.name} ({request.email}). Review the document before signing.</p>
        <SignaturePdf source={request.document_url} fields={request.fields} onReady={setReady}
          values={{ name: request.name, email: request.email, date: request.date, drawing: hasSignature ? drawing : null }} />
        <form onSubmit={sign}>
          <fieldset disabled={busy}>
            <SignaturePad strokes={drawing} onChange={setDrawing} disabled={busy} />
            <label className="mio-sign-check">
              <input type="checkbox" required checked={consent} onChange={event => setConsent(event.target.checked)} />
              <span>{request.consent}</span>
            </label>
            <button className="mio-sign-primary" disabled={!ready || !consent || !hasSignature}>
              {busy ? 'Signing…' : 'Sign document'}
            </button>
          </fieldset>
        </form>
      </>}
    </section>
  </main>
}
