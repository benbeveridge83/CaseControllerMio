import { useEffect, useState } from 'react'

export default function SignFeeAgreement({ id, token }) {
  const [agreement, setAgreement] = useState(null)
  const [name, setName] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    request('agreement_load', id, token, {}, controller.signal)
      .then(setAgreement)
      .catch(error => { if (!controller.signal.aborted) setError(error.message) })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [id, token, reload])

  async function sign(event) {
    event.preventDefault()
    if (busy || !consent || name.trim().length < 2) return
    setBusy(true)
    setError('')
    try {
      setAgreement(await request('agreement_sign', id, token, {
        name, consent, original_sha256: agreement.original_sha256,
      }))
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="portal-shell" style={{ maxWidth: 860, margin: '24px auto', padding: '0 16px' }}>
      <section className="portal-card">
        <h1>Fee agreement</h1>
        {error && <p className="portal-error" role="alert">{error}</p>}
        {!agreement && busy && <p role="status">Opening your fee agreement…</p>}
        {!agreement && error && <button type="button" onClick={() => {
          setBusy(true)
          setError('')
          setReload(value => value + 1)
        }}>Try again</button>}
        {agreement?.status === 'signed' && (
          <>
            <p role="status">Your fee agreement is signed.</p>
            <a href={agreement.download_url} referrerPolicy="no-referrer">Download signed fee agreement</a>
          </>
        )}
        {agreement?.status === 'awaiting_signature' && (
          <>
            <p>Prepared for {agreement.name}. Review the agreement before signing.</p>
            <p><a href={agreement.document_url} target="_blank" rel="noreferrer">Open or save the fee agreement PDF</a></p>
            <iframe src={agreement.document_url} title="Fee agreement PDF"
              referrerPolicy="no-referrer" style={{ width: '100%', height: 'min(65vh, 660px)', border: '1px solid #cbd5e1' }} />
            <form onSubmit={sign}>
              <fieldset disabled={busy} style={{ border: 0, margin: '20px 0 0', padding: 0 }}>
                <label style={{ display: 'block' }}>Your full legal name
                  <input type="text" required minLength={2} maxLength={100} autoComplete="name" value={name}
                    onChange={event => setName(event.target.value)} />
                </label>
                <label style={{ display: 'flex', gap: 10, alignItems: 'baseline', margin: '16px 0' }}>
                  <input required type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
                  <span>{agreement.consent}</span>
                </label>
                <button disabled={!consent || name.trim().length < 2}>{busy ? 'Signing…' : 'Sign fee agreement'}</button>
              </fieldset>
            </form>
          </>
        )}
      </section>
    </main>
  )
}

async function request(action, id, token, values, signal) {
  const response = await fetch('/api/pnc', {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, id, token, ...values }),
    signal,
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || !body.status) throw new Error(body.error || 'Mio could not open the signing session. Try again.')
  return body
}
