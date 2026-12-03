import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { signatureRequest } from './api.js'
import { INVITATION_PROMPT, MAX_PDF_BYTES, SIGNATURE_BUCKET, validFields } from './model.js'
import './signatures.css'

const SignaturePdf = lazy(() => import('./SignaturePdf.jsx'))
const staffRequest = (action, body, signal) => signatureRequest(action, body, { staff: true, signal })
const statusLabels = {
  unsent: 'Not sent', awaiting_signature: 'Awaiting signature', signed: 'Signed', voided: 'Voided', expired: 'Expired',
  pending: 'Pending', sending: 'Sending', failed: 'Failed', unconfirmed: 'Check Outlook Sent Items', sent: 'Accepted by Microsoft',
}
const dateLabel = date => new Date(date).toLocaleString('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Chicago',
})

export default function SignatureWorkspace({ matter, matters = [], staffEmail }) {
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
    else if (result.request.sent_at) setNotice('Microsoft accepted the signing email for ' + result.request.recipient_email + '.')
  }

  async function work(action, item) {
    let verified = false
    if ((action === 'retry' && item.delivery_state === 'unconfirmed') ||
        (action === 'retry_notification' && item.notification_state === 'unconfirmed')) {
      verified = window.confirm('Confirm that Outlook Sent Items has no matching email before retrying.')
      if (!verified) return
    }
    if (action === 'void' && !window.confirm('Void this signature request and disable its signing link?')) return
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const result = await staffRequest(action, { id: item.id, verified })
      if (action === 'download') window.location.assign(result.download_url)
      else {
        if (result.error) setError(result.error)
        else if (action === 'retry' && result.request.sent_at) setNotice('Microsoft accepted the signing email.')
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
    </div>}
    {error && <p className="mio-sign-error" role="alert">{error}</p>}
    {notice && <p className="mio-sign-notice" role="status">{notice}</p>}
    {composer
      ? <SignatureComposer kind={composer} matter={matter} matters={matters} staffEmail={staffEmail}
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
            <div>{item.recipient_name} · {item.recipient_email}</div>
            <small>{item.matter_id && !matter ? (matters.find(row => row.id === item.matter_id)?.name || 'Linked matter') + ' · ' : ''}
              {dateLabel(item.created_at)}</small>
          </div>
          <div><span className="mio-sign-status" data-status={item.status}>{statusLabels[item.status]}</span>
            {item.status === 'unsent' && item.delivery_state !== 'pending' && <small>Email · {statusLabels[item.delivery_state]}</small>}
            {item.status === 'awaiting_signature' && <small>Email accepted {dateLabel(item.sent_at)}</small>}
            {item.signed_at && <small>Signed {dateLabel(item.signed_at)} · Notification {statusLabels[item.notification_state]}</small>}
          </div>
          <div className="mio-sign-actions">
            {item.status === 'signed' && <button type="button" disabled={working} onClick={() => work('download', item)}>Download signed PDF</button>}
            {item.status === 'signed' && ['pending', 'failed', 'unconfirmed'].includes(item.notification_state) &&
              <button type="button" disabled={working} onClick={() => work('retry_notification', item)}>Retry notification</button>}
            {item.status === 'unsent' && ['pending', 'failed', 'unconfirmed'].includes(item.delivery_state) &&
              <button type="button" disabled={working} onClick={() => work('retry', item)}>Retry email</button>}
            {['unsent', 'awaiting_signature'].includes(item.status) && item.delivery_state !== 'sending' &&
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

function SignatureComposer({ kind, matter, matters, staffEmail, onCancel, onFinish }) {
  const [step, setStep] = useState('document')
  const [matterId, setMatterId] = useState(matter?.id || '')
  const [person, setPerson] = useState({ first_name: '', last_name: '', email: '' })
  const [file, setFile] = useState(null)
  const [documentName, setDocumentName] = useState('')
  const [fields, setFields] = useState([])
  const [pdfReady, setPdfReady] = useState(false)
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const attempt = useRef(null)
  const selectedMatter = matter || matters.find(row => row.id === matterId)
  const client = kind === 'client'
  const signer = client ? selectedMatter?.clients || {} : person
  const fullName = [signer.first_name, signer.last_name].filter(Boolean).join(' ').trim()
  const email = signer.email?.trim() || ''
  const validRecipient = Boolean(signer.first_name?.trim() && (client || signer.last_name?.trim()) && email)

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
    if (step === 'document' && validRecipient && file && documentName.trim()) {
      setPdfReady(false)
      setStep('fields')
    }
    if (step === 'fields' && pdfReady && validFields(fields)) {
      if (!subject) setSubject(('Please sign ' + documentName.trim()).slice(0, 180))
      if (!message) setMessage('Hello ' + signer.first_name.trim() + ',\n\nPlease review and sign the document below.\n\nThank you,\nBeveridge Law Firm, PLLC')
      setStep('email')
    }
  }

  async function send(event) {
    event.preventDefault()
    if (busy || !subject.trim() || !message.trim()) return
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
        id: current.id, matter_id: matterId || null, recipient_kind: kind, first_name: signer.first_name,
        last_name: signer.last_name, email, document_name: documentName, subject, message,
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
      <h3>{{ document: 'Signer and document', fields: 'Place fields', email: 'Review signing email' }[step]}</h3>
      <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
    </header>
    {error && <p role="alert" className="mio-sign-error">{error}</p>}
    <form onSubmit={step === 'email' ? send : next}>
      <fieldset disabled={busy}>
        {step === 'document' && <>
          {client && !matter && <label className="mio-sign-label">Client matter
            <select required value={matterId} onChange={event => setMatterId(event.target.value)}>
              <option value="">Choose a client matter</option>
              {matters.filter(row => row.clients?.email).map(row => <option key={row.id} value={row.id}>
                {[row.clients.first_name, row.clients.last_name].filter(Boolean).join(' ')} · {row.name}
              </option>)}
            </select>
          </label>}
          {client && selectedMatter && <p><strong>Signer</strong> {fullName || 'Name missing'} · {email || 'No email on file'}</p>}
          {client && selectedMatter && !validRecipient && <p role="alert">Add the client’s name and email to the matter before sending.</p>}
          {!client && <div className="mio-sign-person">
            {[['first_name', 'First name', 'text'], ['last_name', 'Last name', 'text'], ['email', 'Email', 'email']].map(([key, label, type]) =>
              <label className="mio-sign-label" key={key}>{label}
                <input type={type} maxLength={type === 'email' ? 254 : 60} value={person[key]} required
                  onChange={event => setPerson({ ...person, [key]: event.target.value })} />
              </label>)}
          </div>}
          <label className="mio-sign-label">Upload PDF <input type="file" accept="application/pdf,.pdf" onChange={selectFile} /></label>
          {file && <label className="mio-sign-label">Document name
            <input required maxLength={180} value={documentName} onChange={event => setDocumentName(event.target.value)} />
          </label>}
        </>}
        {step === 'fields' && <Suspense fallback={<p role="status">Loading PDF editor…</p>}>
          <SignaturePdf source={file} fields={fields} onFields={setFields} onReady={setPdfReady} />
        </Suspense>}
        {step === 'email' && <>
          <dl className="mio-sign-address">
            <dt>From</dt><dd>{staffEmail || 'Your connected firm mailbox'}</dd>
            <dt>To</dt><dd>{fullName} &lt;{email}&gt;</dd>
            <dt>Document</dt><dd>{documentName}</dd>
          </dl>
          <label className="mio-sign-label">Subject
            <input required readOnly={submitted} maxLength={180} value={subject} onChange={event => setSubject(event.target.value)} />
          </label>
          <label className="mio-sign-label">Message
            <textarea required readOnly={submitted} maxLength={6000} rows={7} value={message} onChange={event => setMessage(event.target.value)} />
          </label>
          <div className="mio-sign-link-preview">{INVITATION_PROMPT}<br /><strong>Private Mio signing link</strong></div>
        </>}
        <div className="mio-sign-actions mio-sign-footer">
          {step !== 'document' && <button type="button" disabled={submitted} onClick={back}>Back</button>}
          {step === 'document' && <button className="mio-sign-primary" disabled={!validRecipient || !file || !documentName.trim()}>Continue</button>}
          {step === 'fields' && <button className="mio-sign-primary" disabled={!pdfReady || !validFields(fields)}>Continue to email</button>}
          {step === 'email' && <button className="mio-sign-primary">{busy ? 'Sending…' : 'Send'}</button>}
        </div>
      </fieldset>
    </form>
  </section>
}
