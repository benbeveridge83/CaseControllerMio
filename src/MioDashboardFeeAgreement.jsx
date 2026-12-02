import { pncStage } from './mioPncModel.js'

export default function MioDashboardFeeAgreement({ matter, mioPnc, supabase }) {
  if (!matter) return null
  const stage = pncStage(matter)
  const w = mioPnc.rows[matter.id]
  const s = w?.state || {}
  const sig = s.signature || {}
  const status = sig.status || 'not_sent'
  const statusLabel = String(status).replaceAll('_', ' ')
  const clientEmail = matter.clients?.email || ''
  const fmt = (ts) => (ts ? new Date(ts).toLocaleString('en-US', { timeZone: 'America/Chicago' }) : 'Not recorded')

  const report = (work) => work.catch((error) => window.alert(error.message))
  const sendAgreement = () => {
    if (!clientEmail) return window.alert('This client has no email address on file.')
    if (!window.confirm('Send the fee agreement for e-signature to ' + clientEmail + '?')) return
    report((async () => {
      if (!sig.id) await mioPnc.run('send_signature', { matter_id: matter.id, confirmed: true })
      await mioPnc.sendSigningEmail(matter.id, { recipient: clientEmail })
      window.alert('Fee agreement sent for e-signature.')
    })())
  }
  const resendAgreement = () => {
    if (!window.confirm('Send a reminder to the email address on the prepared agreement?')) return
    report(mioPnc.sendSigningEmail(matter.id, { reminder: true }).then(() => window.alert('Signing reminder sent.')))
  }
  const downloadAgreement = () => {
    report(mioPnc.run('download_signature', { matter_id: matter.id }).then((data) => {
      window.open(data.download_url, '_blank', 'noopener,noreferrer')
    }))
  }
  const printAgreement = () => {
    if (sig.provider === 'mio' || sig.signed_pdf_path) {
      report(mioPnc.run('preview_signature', { matter_id: matter.id }).then((data) => {
        window.open(data.download_url, '_blank', 'noopener,noreferrer')
      }))
      return
    }
    const path = w?.config?.signature_pdf_path
    if (!path) return window.alert('No fee agreement PDF is available for this matter yet.')
    supabase.storage.from('fee-agreement-templates').createSignedUrl(path, 3600).then(({ data, error }) => {
      if (error || !data?.signedUrl) return window.alert('Could not open the PDF: ' + (error?.message || 'missing URL'))
      window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
    })
  }

  const badge = (tone) => ({
    padding: '6px 12px', borderRadius: 999, fontWeight: 600, fontSize: 13, display: 'inline-block',
    background: tone === 'green' ? '#e7f6ec' : tone === 'amber' ? '#fef3c7' : tone === 'red' ? '#fdecec' : '#eef2f6',
    color: tone === 'green' ? '#166534' : tone === 'amber' ? '#92400e' : tone === 'red' ? '#991b1b' : '#334155'
  })
  const tone = status === 'signed' ? 'green' : status === 'awaiting_signature' ? 'amber' : ['declined', 'expired', 'revoked'].includes(status) ? 'red' : 'grey'

  return (
    <div style={{ border: '1px solid #cfd8e1', borderRadius: 6, padding: 16, background: '#fbfdff' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <h3 style={{ margin: 0 }}>Fee agreement</h3>
        {stage === 'engage' && <button type="button" onClick={() => mioPnc.open(matter, 'agreement')}>Open full editor</button>}
      </div>

      {!stage && <p style={{ color: '#64748b' }}>This matter is not in a new-client intake stage, so there is no e-signature workflow to manage here.</p>}

      {stage && !w && (
        <div style={{ marginBottom: 14 }}>
          <p style={{ color: '#64748b' }}>The fee agreement workflow is not loaded for this matter yet.</p>
          <button type="button" disabled={mioPnc.loading} onClick={() => mioPnc.load().catch((e) => window.alert(e.message))}>
            {mioPnc.loading ? 'Loading...' : 'Load fee agreement status'}
          </button>
        </div>
      )}

      {stage && w && (
        <>
          <section aria-label="Fee agreement status" style={{ border: '1px solid #e0e6ed', borderRadius: 6, padding: 12, background: 'white', marginBottom: 14 }}>
            <h4 style={{ marginTop: 0 }}>Status</h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
              <div><div style={{ color: '#64748b', fontSize: 12 }}>Agreement status</div><div style={{ marginTop: 4 }}><span style={badge(tone)}>{statusLabel}</span></div></div>
              <div><div style={{ color: '#64748b', fontSize: 12 }}>Sent to client</div><div style={{ marginTop: 4 }}>{fmt(sig.sent_at)}</div></div>
              <div><div style={{ color: '#64748b', fontSize: 12 }}>Client email</div><div style={{ marginTop: 4 }}>{clientEmail || 'No email on file'}</div></div>
              <div><div style={{ color: '#64748b', fontSize: 12 }}>Retainer</div><div style={{ marginTop: 4 }}>{String(s.retainer?.status || 'not_paid').replaceAll('_', ' ')}</div></div>
            </div>
          </section>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(!sig.id || (sig.provider === 'mio' && status === 'awaiting_signature' && !sig.sent_at)) && stage === 'engage' && <button type="button" onClick={sendAgreement}>Send for signature</button>}
            {!sig.id && stage === 'consult' && <span style={{ color: '#64748b' }}>Move the matter to "Consult- Need to Client" before sending the fee agreement.</span>}
            {sig.provider === 'mio' && sig.sent_at && status === 'awaiting_signature' && <button type="button" onClick={resendAgreement}>Resend reminder</button>}
            {status === 'signed' && <button type="button" onClick={downloadAgreement}>Download signed PDF</button>}
            <button type="button" onClick={printAgreement}>Print agreement</button>
            <button type="button" onClick={() => report(mioPnc.run('refresh', { matter_id: matter.id }).then(() => window.alert('Status refreshed.')))}>Refresh status</button>
          </div>
        </>
      )}
    </div>
  )
}
