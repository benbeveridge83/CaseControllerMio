import SharedSignaturePreview from '../email/SharedSignaturePreview.jsx'
import { plainReplyHtml } from '../../lib/email/replyModel.js'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { signatureRequest } from './api.js'
import { DEFAULT_SIGNATURE_SUBJECT, INVITATION_PROMPT, MAX_PDF_BYTES, MAX_SIGNERS, SIGNATURE_BUCKET, validAssignedFields } from './model.js'
import './signatures.css'

const SignaturePdf = lazy(() => import('./SignaturePdf.jsx'))
const staffRequest = (action, body, signal) => signatureRequest(action, body, { staff: true, signal })
const statusLabels = {
  unsent: 'Not sent', awaiting_signature: 'Awaiting signature', preparing_pdf: 'All signatures received', signed: 'Signed', voided: 'Voided', expired: 'Expired',
  pending: 'Pending', sending: 'Sending', failed: 'Failed', unconfirmed: 'Check Outlook Sent Items', sent: 'Accepted by Microsoft',
}
const dateLabel = date => new Date(date).toLocaleString('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Chicago',
})

const signerLabel = signer => signer.name?.trim() || [signer.first_name, signer.last_name].filter(Boolean).join(' ').trim()
const signerDraft = kind => ({ id: crypto.randomUUID(), recipient_kind: kind, first_name: '', last_name: '', name: '', party_id: '', email: '' })
const canRetry = signer => !signer.signed_at && ['pending', 'failed', 'unconfirmed'].includes(signer.delivery_state)

export default function SignatureWorkspace({ matter, matters = [], partiesByMatter, staffEmail }) {
  const [composer, setComposer] = useState('')
  const [list, setList] = useState(null)
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const matterId = matter?.id

  useEffect(() => {
    const controller = new AbortController()
    const key = { matterId, offset, revision }
    staffRequest('list', { matter_id: matterId, offset }, controller.signal)
      .then(history => { if (!controller.signal.aborted) setList({ ...key, history }) })
      .catch(problem => { if (!controller.signal.aborted) setList({ ...key, error: problem.message }) })
    return () => controller.abort()
  }, [matterId, offset, revision])

  const current = list?.matterId === matterId && list?.offset === offset && list?.revision === revision ? list : null
  const history = current?.history
  const refresh = () => setRevision(value => value + 1)

  function start(kind) {
    setError('')
    setNotice('')
    setComposer(kind)
  }

  function finish(result) {
    setComposer('')
    setOffset(0)
    refresh()
    if (result.error) setError(result.error)
    else if (result.request.signers?.length > 1) {
      const accepted = result.request.signers.filter(signer => signer.sent_at).length
      if (accepted) setNotice('Microsoft accepted ' + accepted + ' of ' + result.request.signers.length + ' signing emails.')
    } else {
      const signer = result.request.signers?.[0] || result.request
      if (signer.sent_at) setNotice('Microsoft accepted the signing email for ' + signer.recipient_email + '.')
    }
  }

  async function work(action, item, signer) {
    let verified = false
    if ((action === 'retry' && (signer || item).delivery_state === 'unconfirmed') ||
        (action === 'retry_notification' && item.notification_state === 'unconfirmed')) {
      verified = window.confirm('Confirm that Outlook Sent Items has no matching email before retrying.')
      if (!verified) return
    }
    if (action === 'void' && !window.confirm('Void this signature request and disable its signing link?')) return
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const result = await staffRequest(action, { id: item.id, signer_id: signer?.id, verified })
      if (action === 'download') window.location.assign(result.download_url)
      else {
        if (result.error) setError(result.error)
        else if (action === 'retry' && (result.request.sent_at || result.request.signers?.some(recipient => recipient.id === signer?.id && recipient.sent_at))) setNotice('Microsoft accepted the signing email.')
        refresh()
      }
    } catch (problem) {
      setError(problem.message)
      if (action !== 'download') refresh()
    } finally {
      setWorking(false)
    }
  }

  return <section className="mio-sign">
    <header className="mio-sign-heading"><h2>E-signatures</h2></header>
    {!composer && <div className="mio-sign-actions">
      <button className="mio-sign-primary" type="button" onClick={() => start('client')}>E-signature from client</button>
      <button type="button" onClick={() => start('non_client')}>E-signature for non-client</button>
      <button type="button" onClick={() => start('party')}>E-signature from listed party</button>
    </div>}
    {error && <p className="mio-sign-error" role="alert">{error}</p>}
    {notice && <p className="mio-sign-notice" role="status">{notice}</p>}
    {composer
      ? <SignatureComposer kind={composer} matter={matter} matters={matters} partiesByMatter={partiesByMatter} staffEmail={staffEmail}
        onCancel={() => { setComposer(''); refresh() }} onFinish={finish} />
      : <section className="mio-sign-card">
        <header className="mio-sign-heading"><h3>Signature requests</h3>
          <button type="button" onClick={refresh} disabled={working}>Refresh status</button>
        </header>
        {current?.error && <p className="mio-sign-error" role="alert">{current.error}</p>}
        {!current && <p role="status">Loading signature requests…</p>}
        {history?.requests.length === 0 && <p>No signature requests yet.</p>}
        {history?.requests.map(item => <article key={item.id} className="mio-sign-request">
          <div><strong>{item.document_name}</strong>
            {!item.signers && <div>{item.recipient_name} · {item.recipient_email}</div>}
            {item.signers && <ul className="mio-sign-recipient-list">{item.signers.map(signer => <li key={signer.id}>
              <span>{signer.recipient_name} · {signer.recipient_email}</span>
              <small>{signer.signed_at ? 'Signed ' + dateLabel(signer.signed_at) :
                statusLabels[signer.sent_at ? 'awaiting_signature' : signer.delivery_state]}</small>
              {['unsent', 'awaiting_signature'].includes(item.status) && canRetry(signer) &&
                <button type="button" disabled={working} onClick={() => work('retry', item, signer)}>Retry email for {signer.recipient_name}</button>}
            </li>)}</ul>}
            <small>{item.matter_id && !matter ? (matters.find(row => row.id === item.matter_id)?.name || 'Linked matter') + ' · ' : ''}
              {dateLabel(item.created_at)}</small>
          </div>
          <div><span className="mio-sign-status" data-status={item.status}>{statusLabels[item.status]}</span>
            {!item.signers && item.status === 'unsent' && item.delivery_state !== 'pending' && <small>Email · {statusLabels[item.delivery_state]}</small>}
            {!item.signers && item.status === 'awaiting_signature' && <small>Email accepted {dateLabel(item.sent_at)}</small>}
            {item.signers?.length > 1 && <small>{item.signers.filter(signer => signer.signed_at).length} of {item.signers.length} signed</small>}
            {item.signed_at && <small>Signed {dateLabel(item.signed_at)} · Notification {statusLabels[item.notification_state]}</small>}
          </div>
          <div className="mio-sign-actions">
            {['signed', 'preparing_pdf'].includes(item.status)
              ? <button type="button" disabled={working} onClick={() => work('download', item)}>Download signed PDF</button>
              : item.status !== 'voided' && item.signers?.some(signer => signer.signed_at) &&
                <button type="button" disabled={working} onClick={() => work('download', item)}>Download partially signed PDF</button>}
            {item.status === 'signed' && ['pending', 'failed', 'unconfirmed'].includes(item.notification_state) &&
              <button type="button" disabled={working} onClick={() => work('retry_notification', item)}>Retry notification</button>}
            {!item.signers && item.status === 'unsent' && canRetry(item) &&
              <button type="button" disabled={working} onClick={() => work('retry', item)}>Retry email</button>}
            {['unsent', 'awaiting_signature'].includes(item.status) && item.delivery_state !== 'sending' && !item.signers?.some(signer => signer.delivery_state === 'sending') &&
              <button type="button" disabled={working} onClick={() => work('void', item)}>Void request</button>}
          </div>
        </article>)}
        {history && (offset > 0 || history.more) && <div className="mio-sign-actions">
          <button type="button" disabled={offset === 0} onClick={() => setOffset(offset - history.page_size)}>Previous requests</button>
          <button type="button" disabled={!history.more} onClick={() => setOffset(offset + history.page_size)}>More requests</button>
        </div>}
      </section>}
  </section>
}

function SignatureComposer({ kind, matter, matters, partiesByMatter, staffEmail, onCancel, onFinish }) {
  const [step, setStep] = useState('document')
  const [matterId, setMatterId] = useState(matter?.id || '')
  const [signers, setSigners] = useState(() => [signerDraft(kind)])
  const [file, setFile] = useState(null)
  const [documentName, setDocumentName] = useState('')
  const [fields, setFields] = useState([])
  const [pdfReady, setPdfReady] = useState(false)
  const [subject, setSubject] = useState(DEFAULT_SIGNATURE_SUBJECT)
  const [editedMessage, setEditedMessage] = useState(null)
  const [signatureReady,setSignatureReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const attempt = useRef(null)
  const selectedMatter = matter || matters.find(row => row.id === matterId)
  const usesMatterContacts = signers.some(signer => signer.recipient_kind !== 'non_client')
  const client = selectedMatter?.clients
  const parties = (partiesByMatter?.get(String(matterId))?.parties || [])
    .filter(party => party.name?.trim() && party.source !== 'client' && !party.filer_original_id)
  const recipients = signers.map(signer => signer.recipient_kind === 'client' ? {
    ...signer, first_name: client?.first_name || '', last_name: client?.last_name || '', email: client?.email || '',
  } : signer)
  const validRecipients = recipients.every(signer => signerLabel(signer) && signer.email?.trim() &&
    (signer.recipient_kind !== 'non_client' || (signer.first_name.trim() && signer.last_name.trim())) &&
    (signer.recipient_kind !== 'party' || signer.party_id))
  const formSigners = recipients.map(signer => ({ id: signer.id, label: signerLabel(signer) }))
  const firstName = recipients.length === 1 ? recipients[0].first_name?.trim() : ''
  const greeting = firstName ? 'Hello ' + firstName + ',' : 'Hello,'
  const message = editedMessage ?? greeting + '\n\nPlease review and sign the document below.\n\nThank you,\nBeveridge Law Firm, PLLC'

  function editSigner(id, changes) {
    setSigners(current => current.map(signer => signer.id === id ? { ...signer, ...changes } : signer))
  }

  function removeSigner(id) {
    setSigners(current => current.filter(signer => signer.id !== id))
    setFields(current => current.filter(field => field.signer_id !== id))
  }

  function changeMatter(event) {
    setMatterId(event.target.value)
    setSigners(current => current.map(signer => signer.recipient_kind === 'party'
      ? { ...signer, name: '', email: '', party_id: '' } : signer))
  }

  function selectParty(id, partyId) {
    const party = parties.find(item => String(item.id) === partyId)
    editSigner(id, { party_id: partyId, name: party?.name || '', email: party?.email || '' })
  }

  function selectFile(event) {
    const upload = event.target.files?.[0]
    if (!upload) return
    setError('')
    if (!/\.pdf$/i.test(upload.name) || !upload.size || upload.size > MAX_PDF_BYTES) {
      setError('Choose a PDF up to 20 MB.')
      event.target.value = ''
      return
    }
    setPdfReady(false)
    setFile(upload)
    setDocumentName(upload.name.replace(/\.pdf$/i, '').slice(0, 180))
    setFields([])
    attempt.current = null
  }

  function next(event) {
    event.preventDefault()
    setError('')
    if (step === 'document' && validRecipients && file && documentName.trim()) {
      setPdfReady(false)
      setStep('fields')
    }
    if (step === 'fields' && pdfReady && validAssignedFields(fields, recipients)) setStep('email')
  }

  async function send(event) {
    event.preventDefault()
    if (busy || !signatureReady || !subject.trim() || !message.trim()) return
    setBusy(true)
    setError('')
    try {
      attempt.current ||= { id: crypto.randomUUID() }
      const current = attempt.current
      if (!current.uploaded) {
        const signed = await staffRequest('upload', { id: current.id })
        const payload = new Blob([file], { type: 'application/pdf' })
        const upload = await supabase.storage.from(SIGNATURE_BUCKET).uploadToSignedUrl(signed.path, signed.token, payload)
        if (upload.error && upload.error.status !== 409 && !['Duplicate', 'ResourceAlreadyExists', '409'].includes(upload.error.statusCode)) {
          throw new Error('Mio could not upload the PDF. ' + upload.error.message)
        }
        current.uploaded = true
      }
      const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
      const originalSha = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('')
      setSubmitted(true)
      const result = await staffRequest('send', {
        id: current.id, matter_id: matterId || null, signers: recipients, document_name: documentName, subject, message,
        original_sha256: originalSha, fields,
      })
      onFinish(result)
    } catch (problem) {
      if ([400, 404, 422].includes(problem.status)) setSubmitted(false)
      setError(problem.message)
    } finally {
      setBusy(false)
    }
  }

  function back() {
    setError('')
    setPdfReady(false)
    setStep(step === 'email' ? 'fields' : 'document')
  }

  return <section className="mio-sign-card">
    <header className="mio-sign-heading">
      <h3>{{ document: 'Signers and document', fields: 'Place fields', email: 'Review signing email' }[step]}</h3>
      <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
    </header>
    {error && <p role="alert" className="mio-sign-error">{error}</p>}
    <form onSubmit={step === 'email' ? send : next}>
      <fieldset disabled={busy}>
        {step === 'document' && <>
          {usesMatterContacts && !matter && <label className="mio-sign-label">Matter
            <select required value={matterId} onChange={changeMatter}>
              <option value="">Choose a matter</option>
              {matters.map(row => <option key={row.id} value={row.id}>
                {row.name}
              </option>)}
            </select>
          </label>}
          {recipients.map((signer, index) => <section className="mio-sign-signer" key={signer.id} aria-label={'Signer ' + (index + 1)}>
            <div className="mio-sign-heading">
              <h4>Signer {index + 1}</h4>
              {signers.length > 1 && <button type="button" onClick={() => removeSigner(signer.id)}>Remove signer {index + 1}</button>}
            </div>
            <label className="mio-sign-label">Signer type
              <select value={signer.recipient_kind} onChange={event => {
                const draft = signerDraft(event.target.value)
                editSigner(signer.id, { ...draft, id: signer.id })
              }}>
                <option value="client">Client</option>
                <option value="party">Listed party</option>
                <option value="non_client">Non-client</option>
              </select>
            </label>
            {signer.recipient_kind === 'client' && selectedMatter && <p>
              {signerLabel(signer) || 'Name missing'} · {signer.email || 'No email on file'}
            </p>}
            {signer.recipient_kind === 'party' && <label className="mio-sign-label">Listed party
              <select required value={signer.party_id} disabled={!selectedMatter || !parties.length}
                onChange={event => selectParty(signer.id, event.target.value)}>
                <option value="">{selectedMatter && !parties.length ? 'No other parties listed' : 'Choose a party'}</option>
                {parties.map(party => <option key={party.id} value={String(party.id)}>
                  {party.name}{party.role ? ' · ' + party.role : ''}
                </option>)}
              </select>
            </label>}
            {signer.recipient_kind === 'party' && signer.party_id && <div className="mio-sign-person">
              <label className="mio-sign-label">Full name<input value={signer.name} readOnly /></label>
              <label className="mio-sign-label">Email<input type="email" maxLength={254} required value={signer.email}
                onChange={event => editSigner(signer.id, { email: event.target.value })} /></label>
            </div>}
            {signer.recipient_kind === 'non_client' && <div className="mio-sign-person">
              {[['first_name', 'First name', 'text'], ['last_name', 'Last name', 'text'], ['email', 'Email', 'email']].map(([key, label, type]) =>
                <label className="mio-sign-label" key={key}>{label}
                  <input type={type} maxLength={type === 'email' ? 254 : 60} value={signer[key]} required
                    onChange={event => editSigner(signer.id, { [key]: event.target.value })} />
                </label>)}
            </div>}
          </section>)}
          <button className="mio-sign-add-signer" type="button" disabled={signers.length >= MAX_SIGNERS}
            onClick={() => setSigners(current => [...current, signerDraft('non_client')])}>Add signer</button>
          <label className="mio-sign-label">Upload PDF <input type="file" accept="application/pdf,.pdf" onChange={selectFile} /></label>
          {file && <label className="mio-sign-label">Document name
            <input required maxLength={180} value={documentName} onChange={event => setDocumentName(event.target.value)} />
          </label>}
        </>}
        {step === 'fields' && <Suspense fallback={<p role="status">Loading PDF editor…</p>}>
          <SignaturePdf source={file} fields={fields} signers={formSigners} onFields={setFields} onReady={setPdfReady} />
          {pdfReady && !validAssignedFields(fields, recipients) && <p>Place at least one signature box for every signer.</p>}
        </Suspense>}
        {step === 'email' && <>
          <dl className="mio-sign-address">
            <dt>From</dt><dd>{staffEmail || 'Your connected firm mailbox'}</dd>
            <dt>To</dt><dd>{recipients.map(signer => <div key={signer.id}>{signerLabel(signer)} &lt;{signer.email}&gt;</div>)}</dd>
            <dt>Document</dt><dd>{documentName}</dd>
          </dl>
          <label className="mio-sign-label">Subject
            <input required readOnly={submitted} maxLength={180} value={subject} onChange={event => setSubject(event.target.value)} />
          </label>
          <label className="mio-sign-label">Message
            <textarea required readOnly={submitted} maxLength={6000} rows={7} value={message} onChange={event => setEditedMessage(event.target.value)} />
          </label>
          {recipients.length > 1 && <p>Each signer receives a separate email and can sign as soon as it arrives.</p>}
          <SharedSignaturePreview accountEmail={staffEmail} bodyHtml={plainReplyHtml(message + '\n\n' + INVITATION_PROMPT + '\nPrivate Mio signing link for each signer')} onReady={setSignatureReady} />
        </>}
        <div className="mio-sign-actions mio-sign-footer">
          {step !== 'document' && <button type="button" disabled={submitted} onClick={back}>Back</button>}
          {step === 'document' && <button className="mio-sign-primary" disabled={!validRecipients || !file || !documentName.trim()}>Continue</button>}
          {step === 'fields' && <button className="mio-sign-primary" disabled={!pdfReady || !validAssignedFields(fields, recipients)}>Continue to email</button>}
          {step === 'email' && <button disabled={!signatureReady} className="mio-sign-primary">{busy ? 'Sending…' : 'Send'}</button>}
        </div>
      </fieldset>
    </form>
  </section>
}
