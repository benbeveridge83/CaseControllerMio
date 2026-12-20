import { useEffect, useMemo, useState } from 'react'
import { matchFilingsToMatters, normalizeCaseNumber } from '../../lib/efiling/tylerFilingHistory.js'
import { TYLER_EFM_NOT_CONFIGURED_MESSAGE } from './mioEfilingProvider.js'
import './mioEfiling.css'

function formatCents(cents) {
  return '$' + (Number(cents || 0) / 100).toFixed(2)
}

function formatDate(value) {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString()
}

// Read-only e-filing history dashboard. Shows imported Tyler filings (filing
// history, statuses, assessed-vs-paid costs, documents, and service contacts)
// either firm-wide or scoped to a single matter. Matching is case-number only —
// filings are never auto-assigned from party names. Ambiguous matches are flagged
// for manual resolution.
export default function MioEfilingHistoryDashboard({ provider, matters = [], matter = null, ownerId = '' }) {
  const [filings, setFilings] = useState([])
  const [contacts, setContacts] = useState([])
  const [source, setSource] = useState('')
  const [syncedAt, setSyncedAt] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [resolved, setResolved] = useState({})

  const notConfigured = !provider || provider.mode === 'tyler'

  useEffect(() => {
    if (!provider) return
    let active = true
    setLoading(true)
    setError('')
    Promise.allSettled([
      provider.getFirmFilingHistory(),
      provider.getFirmServiceContacts(),
    ]).then(([historyResult, contactsResult]) => {
      if (!active) return
      const history = historyResult.status === 'fulfilled' ? historyResult.value : null
      const contactsValue = contactsResult.status === 'fulfilled' ? contactsResult.value : null
      if (historyResult.status === 'rejected') setError(historyResult.reason?.message || 'Unable to load filing history.')
      if (contactsResult.status === 'rejected' && !error) setError(contactsResult.reason?.message || 'Unable to load service contacts.')
      setFilings(Array.isArray(history?.filings) ? history.filings : [])
      setContacts(Array.isArray(contactsValue?.contacts) ? contactsValue.contacts : [])
      setSource(history?.source || '')
      setSyncedAt(history?.syncedAt || '')
      setLoading(false)
    })
    return () => { active = false }
  }, [provider])

  const matches = useMemo(() => matchFilingsToMatters(filings, matters), [filings, matters])

  const visible = useMemo(() => {
    if (!matter) return matches
    const matterKey = normalizeCaseNumber(matter.causeNumber || matter.caseNumber || '')
    return matches.filter((m) => {
      if (m.matter && m.matter.id === matter.id) return true
      if (m.candidateMatters.some((c) => c.id === matter.id)) return true
      const resolvedId = resolved[m.filing.filingId]
      if (resolvedId === matter.id) return true
      return matterKey && normalizeCaseNumber(m.filing.caseNumber) === matterKey
    })
  }, [matches, matter, resolved])

  const effectiveMatterFor = (entry) => {
    const override = resolved[entry.filing.filingId]
    if (override) return matters.find((m) => m.id === override) || null
    return entry.matter
  }

  const unresolvedAmbiguous = matches.filter((m) => m.matchKind === 'ambiguous' && !resolved[m.filing.filingId])

  if (notConfigured) {
    return (
      <section className="mio-efiling-status-history" aria-label="E-filing history">
        <h3>E-Filing History (read only)</h3>
        <div className="mio-efiling-issue mio-efiling-issue--warning">
          <span>⚠️</span>
          <span>{TYLER_EFM_NOT_CONFIGURED_MESSAGE}</span>
        </div>
        <p className="mio-efiling-muted">
          Filing history, service contacts, statuses, and costs will appear here once read-only Tyler access is
          configured. Filing submission, e-service, and payment remain disabled.
        </p>
      </section>
    )
  }

  return (
    <section className="mio-efiling-status-history" aria-label="E-filing history dashboard">
      <h3>{matter ? 'Matter E-Filing History' : 'Firm E-Filing History'} (read only)</h3>
      <p className="mio-efiling-muted">
        {matter ? 'Filings matched to this matter by case number.' : 'All filings for the firm, matched to matters by case number.'} Source: {source || '—'}
        {syncedAt ? ` · synced ${formatDate(syncedAt)}` : ''}
      </p>

      {loading && <p className="mio-efiling-muted">Loading…</p>}
      {error && <div className="mio-efiling-error" role="alert">Filing history could not be loaded: {error}</div>}

      {!loading && !error && visible.length === 0 && (
        <p className="mio-efiling-muted">{matter ? 'No filings matched to this matter yet.' : 'No filing history has been imported yet.'}</p>
      )}

      {unresolvedAmbiguous.length > 0 && (
        <div className="mio-efiling-issue mio-efiling-issue--warning" style={{ marginBottom: 8 }}>
          <span>⚠️</span>
          <span>{unresolvedAmbiguous.length} filing(s) match more than one matter — resolve manually below (never auto-assigned from party names).</span>
        </div>
      )}

      {visible.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', textAlign: 'left' }}>
            <thead>
              <tr>
                {!matter && <th>Matter</th>}
                <th>Case number</th>
                <th>Filing</th>
                <th>Filed</th>
                <th>Status</th>
                <th>Assessed</th>
                <th>Paid</th>
                <th>EFSP</th>
                <th>Documents</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((entry) => {
                const f = entry.filing
                const resolvedMatter = effectiveMatterFor(entry)
                return (
                  <tr key={f.filingId || f.envelopeId}>
                    {!matter && (
                      <td>
                        {resolvedMatter ? (resolvedMatter.name || resolvedMatter.causeNumber) : (
                          entry.matchKind === 'ambiguous' ? (
                            <select
                              value={resolved[f.filingId] || ''}
                              onChange={(e) => setResolved((prev) => ({ ...prev, [f.filingId]: e.target.value || undefined }))}
                              aria-label={`Resolve matter for ${f.caseNumber}`}
                            >
                              <option value="">Ambiguous — resolve…</option>
                              {entry.candidateMatters.map((c) => (
                                <option key={c.id} value={c.id}>{c.name || c.causeNumber}</option>
                              ))}
                            </select>
                          ) : <span className="mio-efiling-muted">Unmatched</span>
                        )}
                      </td>
                    )}
                    <td>{f.caseNumber || '—'}</td>
                    <td>
                      {f.filingDescription || 'Filing'}
                      {f.caseTitle ? <div className="mio-efiling-muted">{f.caseTitle}</div> : null}
                    </td>
                    <td>{formatDate(f.filedDate)}</td>
                    <td>
                      <strong>{f.status || '—'}</strong>
                      {f.statusText ? <div className="mio-efiling-muted">{f.statusText}</div> : null}
                    </td>
                    <td>{f.assessedCents ? formatCents(f.assessedCents) : '—'}</td>
                    <td>
                      {f.paymentRecorded ? formatCents(f.paidCents) : <span className="mio-efiling-muted">not recorded</span>}
                    </td>
                    <td className="mio-efiling-muted">{f.filingProvider || '—'}</td>
                    <td>
                      {(f.documents || []).length > 0 ? (
                        (f.documents || []).map((d) => (
                          <div key={d.fileName || d.uri}>
                            <a href={d.uri} target="_blank" rel="noreferrer">{d.fileName || 'document'}</a>
                          </div>
                        ))
                      ) : <span className="mio-efiling-muted">—</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {contacts.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary>Registered service contacts ({contacts.length})</summary>
          <ul className="mio-efiling-muted">
            {contacts.map((c) => (
              <li key={c.id}>{c.name}{c.email ? ` — ${c.email}` : ''}{c.firm ? ` (${c.firm})` : ''}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

