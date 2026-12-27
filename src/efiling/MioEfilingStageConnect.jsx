import { useState } from 'react'

// Administrator-only Stage connection test. The Stage password is entered here
// and POSTed directly to the server-side /api/tyler-stage-auth route (never
// stored, never logged). The signing certificate and private key live only in
// server-side Vercel secrets. This is the real auth path — it is intentionally
// separate from the mock filing-history dashboard.
export default function MioEfilingStageConnect({ accessToken = '', firmStaff = false, disabled = false }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  const [status, setStatus] = useState('')

  if (!firmStaff) return null

  async function runTest(checkOnly = false) {
    if (!checkOnly && !password) { setError('Enter your Stage password.'); return }
    setBusy(true)
    setStatus('')
    setError('')
    setResult(null)
    try {
      const response = await fetch('/api/tyler-stage-auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify(checkOnly ? { checkOnly: true } : { password }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 503 && data?.diagnostic) {
        const { cert, key, email } = data.diagnostic
        const issues = []
        if (!cert?.length) issues.push('Signing certificate missing or empty')
        else if (!cert.hasHeader || !cert.hasFooter) issues.push('Signing certificate PEM markers incomplete')
        if (!key?.length) issues.push('Signing private key missing or empty')
        else if (!key.hasHeader) issues.push('Signing private key PEM marker missing')
        if (!email?.length) issues.push('Stage email missing or empty')
        setError(issues.join('. ') || 'Stage configuration incomplete.')
      } else if (!response.ok) {
        setError(data?.error || `Request failed (HTTP ${response.status}).`)
      } else {
        if (checkOnly) {
          setStatus(data?.configured === true ? 'Basic configuration checks passed. Tyler authentication has not been tested.' : 'Configuration check inconclusive.')
        } else {
          setResult(data)
        }
      }
    } catch (cause) {
      setError(cause?.message || 'Stage connection test failed.')
    } finally {
      setBusy(false)
      if (!checkOnly) setPassword('')
    }
  }

  return (
    <section className="mio-efiling-status-history" aria-label="Stage connection test">
      <h3>Stage connection test (administrator, read only)</h3>
      <p className="mio-efiling-muted">
        Authenticates as the Stage account and lists its payment accounts. Nothing is created or charged; the
        password is used once and never stored.
      </p>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" onClick={() => runTest(true)} disabled={busy || disabled}>
          Check Stage configuration (no password)
        </button>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Stage password"
          autoComplete="off"
          aria-label="Stage password"
        />
        <button type="button" onClick={() => runTest()} disabled={busy || disabled || !password}>
          {busy ? 'Checking…' : 'Run Stage connection test'}
        </button>
      </div>

      {status && <div role="status">{status}</div>}
      {error && <div className="mio-efiling-error" role="alert">{error}</div>}

      {result?.ok && (
        <div className="mio-efiling-muted" style={{ marginTop: 10 }}>
          <div><strong>Authenticated as:</strong> {result.authenticatedAs}</div>
          {result.accounts?.length ? (
            <ul style={{ marginTop: 6 }}>
              {result.accounts.map((account) => (
                <li key={account.id}>
                  {account.name} — {account.typeDescription || account.type || 'unknown'}
                  {account.last4 ? ` (•••• ${account.last4})` : ''}
                  {account.active !== 'true' ? ' — inactive' : ''}
                </li>
              ))}
            </ul>
          ) : <div style={{ marginTop: 6 }}>No payment accounts returned.</div>}
          {result.types?.length > 0 && (
            <div style={{ marginTop: 6 }}>
              Account types: {result.types.map((t) => `${t.code} (${t.description || t.code})`).join(', ')}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
