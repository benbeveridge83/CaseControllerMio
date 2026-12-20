import { signatureHtml } from '../../lib/email/signatureModel.js'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { emailClient } from './emailClient.js'
import { emailDocument } from './presentation.js'
import { attachmentMeta, composerPatch, cleanReplyHtml, plainReplyHtml, replyText, MAX_ATTACHMENT_BYTES, DIRECT_ATTACHMENT_BYTES, UPLOAD_CHUNK_BYTES } from '../../lib/email/replyModel.js'

const terminal = state => ['accepted','sending','uncertain'].includes(state)
async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}
export default function ReplyComposer({ signature, signatureLoaded = true, signatureError = '', suggestReply = false, moveAfterSend = false, composeNew = false, contacts = [], userId, message, replyAll, initialText, onConnect, onClose, onSubmitted }) {
  const storageKey = `mio-outlook-compose-v1:${userId}:${message.accountEmail}:${message.id}:${replyAll}${moveAfterSend ? suggestReply ? ':ai-move' : ':manual-move' : ''}`
  const [snapshot] = useState(() => { try { return JSON.parse(sessionStorage.getItem(storageKey) || 'null') } catch { return null } })
  const draftKey = useRef(snapshot?.draftKey || crypto.randomUUID())
  const sendKey = useRef(crypto.randomUUID())
  const preparePromise = useRef(null)
  const [instructions, setInstructions] = useState(snapshot?.instructions || '')
  const [listening, setListening] = useState(false)
  const recognition = useRef(null)
  const [draft, setDraft] = useState(null)
  const [fields, setFields] = useState(snapshot?.fields || { to: '', cc: '', bcc: '', subject: '' })
  const withSignature = text => signature && (composeNew ? signature.auto_new : signature.auto_reply) !== false ? signatureHtml(text,signature) : text
  const [html, setHtml] = useState(snapshot?.html ?? withSignature(plainReplyHtml(initialText)))
  const signatureInserted = useRef(!!snapshot || !!signature?.html)
  const [busy, setBusy] = useState('Preparing Outlook reply…')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(null)
  const [reconnect, setReconnect] = useState(false)
  const [link, setLink] = useState('')
  const [showLink, setShowLink] = useState(false)
  const editor = useRef(null), panel = useRef(null), uploadInput = useRef(null), lock = useRef(false)
  const locked = !!busy || listening || terminal(draft?.state)
  const api = (action, body = {}) => emailClient.reply(action, { draftKey: draftKey.current, ...body })
  useEffect(() => {
    if (!preparePromise.current) preparePromise.current = api('prepare', { accountEmail: message.accountEmail, sourceId: message.id, replyAll, composeNew })
    let active = true
    preparePromise.current.then(async data => {
      if (!active) return
      setDraft(data)
      if (data.pendingUploads?.length) setPending(data.pendingUploads[0])
      if (!snapshot?.ready) setFields({ to: (data.to || []).join('; '), cc: (data.cc || []).join('; '), bcc: (data.bcc || []).join('; '), subject: data.subject || '' })
      if (!snapshot && !initialText && data.replyHtml) setHtml(withSignature(data.replyHtml))
      setReconnect(!data.canSend)
      if (data.error) setError(data.error)
      if (suggestReply && !snapshot && !initialText && !terminal(data.state)) {
        setBusy('Preparing a suggested reply…')
        const { message: full } = await emailClient.message(message.id, message.accountEmail)
        const result = await emailClient.draft({ ...message, ...full }, message.matches?.length === 1 ? message.matches[0].matterName : '')
        if (!String(result.body || '').trim()) throw new Error('The suggested reply was empty. You can write your reply or try again.')
        if (active) { setHtml(withSignature(plainReplyHtml(result.body))); setNotice('Suggested reply ready. Review and edit it before sending. The original moves only after Send.') }
      }
    }).catch(err => { if (active) { setError(err.message); setReconnect(err.code === 'EMAIL_RECONNECT_REQUIRED') } }).finally(() => { if (active) setBusy('') })
    return () => { active = false }
  }, [])
  useEffect(() => { if (signatureLoaded && signature?.html && !signatureInserted.current && !snapshot) { setHtml(current => withSignature(current)); signatureInserted.current = true } }, [signatureLoaded, signature?.html])
  useEffect(() => {
    try { sessionStorage.setItem(storageKey, JSON.stringify({ draftKey: draftKey.current, fields, html, instructions, ready: !!draft })) } catch {}
  }, [fields, html, instructions, storageKey, !!draft])
  useEffect(() => { if (editor.current && document.activeElement !== editor.current) editor.current.innerHTML = cleanReplyHtml(html) }, [html, !!draft])
  useEffect(() => {
    const previous = document.activeElement, overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'; panel.current?.focus()
    const trap = event => {
      if (event.key !== 'Tab') return
      const controls = [...panel.current.querySelectorAll('button:not(:disabled),input:not(:disabled),[contenteditable=true],a[href],summary')].filter(el => el.getClientRects().length)
      if (!controls.length) return
      if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === panel.current)) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus() }
    }
    panel.current.addEventListener('keydown', trap)
    const element = panel.current
    return () => { element.removeEventListener('keydown', trap); document.body.style.overflow = overflow; previous?.focus?.() }
  }, [])
  async function run(label, operation) {
    if (lock.current) return
    lock.current = true; setBusy(label); setError(''); setNotice('')
    try { return await operation() }
    catch (err) { setError(err.message); if (err.code === 'EMAIL_RECONNECT_REQUIRED') setReconnect(true); return false }
    finally { lock.current = false; setBusy('') }
  }
  function fail(message) { throw new Error(message) }
  async function save() {
    const body = { ...fields, html: cleanReplyHtml(editor.current?.innerHTML ?? html) }
    composerPatch(body)
    if (pending) fail('Remove the unfinished attachment before saving or sending.')
    await api('save', body)
    setHtml(body.html)
    setNotice('Saved in this mailbox’s Outlook Drafts.')
    return body
  }
  async function send() {
    if (!signatureLoaded) fail(signatureError || 'Wait for the shared email signature to load before sending.')
    const body = await save(), patch = composerPatch(body)
    if (!patch.toRecipients.length) fail('Enter at least one To recipient.')
    if (!replyText(patch.html) && !(draft.attachments || []).some(f => !f.isInline)) fail('Add a message or attachment before sending.')
    // A failed transport after clicking Send must never trigger an automatic resend.
    setDraft(current => ({ ...current, state: 'sending' }))
    let result
    try { result = await api('send', { confirmed: true, sendRequestId: sendKey.current }) }
    catch (err) {
      try { result = await api('status') } catch { result = { state: 'uncertain', error: 'Could not confirm submission. Check Outlook Sent Items before sending another reply.' } }
      setDraft(current => ({ ...current, ...result }))
      if (!terminal(result.state)) throw err
    }
    setDraft(current => ({ ...current, ...result }))
    if (result.state === 'accepted') { sessionStorage.removeItem(storageKey); onSubmitted({ draftKey: draftKey.current, subject: fields.subject, to: fields.to.split(/[;,]/).map(value => value.trim()).filter(Boolean), cc: fields.cc.split(/[;,]/).map(value => value.trim()).filter(Boolean), bodyText: replyText(html) }) }
    else setError(result.error || 'Outlook is processing this reply. Check its status or Sent Items before composing another reply.')
  }
  async function attach(files) {
    for (const file of files) {
      const meta = attachmentMeta({ name: file.name, size: file.size, contentType: file.type || 'application/octet-stream' })
      if ((draft.attachments || []).reduce((sum, f) => sum + f.size, 0) + meta.size > MAX_ATTACHMENT_BYTES) fail('Keep total attachments at or below 25 MB.')
      if (file.size < DIRECT_ATTACHMENT_BYTES) {
        const result = await api('attachment', { ...meta, contentBytes: await base64(file) })
        setDraft(current => ({ ...current, attachments: result.attachments }))
      } else {
        const session = await api('upload_start', meta)
        setPending({ uploadKey: session.uploadKey, name: file.name })
        let offset = 0
        while (offset < file.size) {
          setBusy(`Attaching ${file.name} · ${Math.round(offset / file.size * 100)}%`)
          const chunk = file.slice(offset, Math.min(offset + UPLOAD_CHUNK_BYTES, file.size))
          const result = await api('upload_chunk', { uploadKey: session.uploadKey, offset, contentBytes: await base64(chunk) })
          offset = result.offset
          if (result.complete) { setDraft(current => ({ ...current, attachments: result.attachments })); setPending(null) }
        }
      }
    }
    setNotice('Attachments added to this Outlook draft.')
  }
  function format(command, value) { editor.current?.focus(); document.execCommand(command, false, value); setHtml(editor.current.innerHTML) }
  useEffect(() => () => recognition.current?.abort(), [])
  function dictate() {
    if (listening) { recognition.current?.stop(); return }
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Speech) { setError('Voice input is not available in this browser. Type your instructions below, or use microphone dictation on your keyboard.'); return }
    const speech = new Speech(); recognition.current = speech; speech.lang = 'en-US'; speech.continuous = true; speech.interimResults = false
    speech.onresult = event => { const text = Array.from(event.results).slice(event.resultIndex).filter(result => result.isFinal).map(result => result[0].transcript).join(' '); setInstructions(current => `${current} ${text}`.trim()) }
    speech.onerror = event => { setError(`Voice input stopped (${event.error}). Your instructions are preserved; you can type or try the microphone again.`); setListening(false) }
    speech.onend = () => setListening(false)
    try { speech.start(); setListening(true) } catch { setError('Could not start the microphone. Check this site’s microphone permission.'); setListening(false) }
  }
  async function generateDraft() {
    const result = await emailClient.composeInstructions(instructions, contacts)
    setFields({ to: result.to.join('; '), cc: result.cc.join('; '), bcc: result.bcc.join('; '), subject: result.subject })
    const body = withSignature(plainReplyHtml(result.body)); setHtml(body); if (editor.current) editor.current.innerHTML = body
    setNotice(result.warnings?.length ? `Draft ready. Review recipients: ${result.warnings.join(' ')}` : 'Draft ready for your review. Check recipients and edit the message before sending.')
  }
  const field = (key, title) => <label className="mio-compose-field"><span>{title}</span><input aria-label={title} value={fields[key]} disabled={locked} placeholder={key === 'subject' ? 'Subject' : 'Separate addresses with semicolons'} onChange={event => setFields(current => ({ ...current, [key]: event.target.value }))} /></label>
  return createPortal(<div className="mio-compose-backdrop"><section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={composeNew ? 'New email composer' : replyAll ? 'Reply all composer' : 'Reply composer'} className="mio-compose">
    <header className="mio-compose-header"><div><h2>{composeNew ? 'New email' : replyAll ? 'Reply all' : 'Reply'}{moveAfterSend && ' · move original to Read after sending'}</h2><span>From: {message.accountEmail}</span></div><button disabled={!!busy} onClick={() => terminal(draft?.state) || !draft ? onClose() : run('Saving draft…', async () => { await save(); onClose() })}>Close</button></header>
    <div className="mio-compose-scroll">
      {error && <div className="mio-email-error" role="alert">{error} <button disabled={!!busy} onClick={onClose}>Keep local changes and close</button></div>}
      {!signatureLoaded && <p role="alert">{signatureError || 'Loading this sending account’s signature…'}</p>}
      {notice && <p className="mio-email-notice" role="status">{notice}</p>}
      {busy && <p role="status">{busy}</p>}
      {reconnect && !terminal(draft?.state) && <div className="mio-email-connection">Outlook needs sending permission. Shared accounts also require Send As or Send on behalf access.<button disabled={!!busy} onClick={() => run('Saving before reconnect…', async () => { if (draft) await save(); await onConnect(message.accountEmail) })}>Reconnect Outlook to enable Send</button></div>}
      {terminal(draft?.state) ? <section><p>{draft.state === 'accepted' ? 'Submitted to Outlook.' : 'Submission is pending or uncertain. Check Outlook Sent Items before sending another reply.'}</p><button disabled={!!busy} onClick={() => run('Checking submission…', async () => { const result = await api('status'); setDraft(current => ({ ...current, ...result })); if (result.state === 'accepted') { sessionStorage.removeItem(storageKey); onSubmitted({ draftKey: draftKey.current, subject: fields.subject, to: fields.to.split(/[;,]/).map(value => value.trim()).filter(Boolean), cc: fields.cc.split(/[;,]/).map(value => value.trim()).filter(Boolean), bodyText: replyText(html) }) } })}>Check submission status</button><a href="https://outlook.office.com/mail/sentitems" target="_blank" rel="noreferrer">Open Outlook Sent Items</a></section> : <>
        <details className="mio-compose-instructions" open={composeNew ? true : undefined}><summary>Describe or dictate a draft</summary><p>Tell Mio who to email, who to CC, and what you want to say. Mio will turn your instructions into a polished draft for review.</p><textarea aria-label="Email drafting instructions" placeholder="Email Mr. Smith and CC his paralegal. Tell them…" value={instructions} disabled={!!busy || terminal(draft?.state)} onChange={event => setInstructions(event.target.value)} /><div><button disabled={!!busy || terminal(draft?.state)} onClick={dictate}>{listening ? 'Stop dictation' : 'Dictate instructions'}</button><button disabled={locked || !instructions.trim() || !draft} onClick={() => run('Drafting from your instructions…', generateDraft)}>Draft from instructions</button></div></details>
        {field('to', 'To')}{field('cc', 'Cc')}{field('bcc', 'Bcc')}{field('subject', 'Subject')}
        <div className="mio-compose-format" role="toolbar" aria-label="Message formatting">
          {[['bold','Bold'],['italic','Italic'],['underline','Underline'],['insertUnorderedList','Bullets'],['insertOrderedList','Numbering'],['undo','Undo'],['redo','Redo']].map(([command, label]) => <button key={command} disabled={locked || !draft} onMouseDown={e => e.preventDefault()} onClick={() => format(command)}>{label}</button>)}
          <button disabled={locked || !draft} onMouseDown={e => e.preventDefault()} onClick={() => setShowLink(!showLink)}>Link</button>
          {signature?.html && <button disabled={locked || !draft} onClick={() => { const next = signatureHtml(editor.current?.innerHTML || html,signature); setHtml(next); if(editor.current)editor.current.innerHTML=next }}>Insert saved signature</button>}
          <button disabled={locked || !draft} onClick={() => uploadInput.current.click()}>Attach files</button>
          <input ref={uploadInput} hidden type="file" multiple onChange={event => { const files = [...event.target.files]; event.target.value = ''; run('Attaching files…', () => attach(files)) }} />
        </div>
        {showLink && <div className="mio-compose-link"><label>Link URL <input type="url" aria-label="Link URL" value={link} onChange={event => setLink(event.target.value)} placeholder="https://example.com" /></label><button disabled={locked || !/^https?:\/\//i.test(link)} onClick={() => { format('insertHTML', `<a href="${link.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')}">${link.replaceAll('&','&amp;').replaceAll('<','&lt;')}</a>`); setShowLink(false); setLink('') }}>Insert link</button></div>}
        <div className="mio-compose-editor" ref={editor} role="textbox" aria-label="Reply message" aria-multiline="true" contentEditable={!locked && !!draft} suppressContentEditableWarning onInput={event => setHtml(event.currentTarget.innerHTML)} onPaste={event => { event.preventDefault(); document.execCommand('insertHTML', false, event.clipboardData.getData('text/html') ? cleanReplyHtml(event.clipboardData.getData('text/html')) : plainReplyHtml(event.clipboardData.getData('text/plain'))); setHtml(editor.current.innerHTML) }} />
        <p className="mio-email-note">Attachments: up to 25 MB total. Closing saves the reply in Outlook Drafts.</p>
        {(draft?.attachments || []).filter(file => !file.isInline).map(file => <div className="mio-compose-file" key={file.id}>{file.name} · {Math.ceil(file.size / 1024)} KB <button disabled={locked} aria-label={`Remove attachment ${file.name}`} onClick={() => run('Removing attachment…', async () => { const result = await api('attachment_delete', { attachmentId: file.id }); setDraft(current => ({ ...current, attachments: result.attachments })) })}>Remove</button></div>)}
        {pending && <p role="alert">Unfinished attachment: {pending.name} <button disabled={!!busy} onClick={() => run('Removing unfinished upload…', async () => { const result = await api('upload_cancel', { uploadKey: pending.uploadKey }); setDraft(current => ({ ...current, attachments: result.attachments })); setPending(null) })}>Remove unfinished upload</button></p>}
        {draft?.quoteHtml && <details className="mio-compose-quote"><summary>Original conversation</summary><iframe title="Original conversation" sandbox="" srcDoc={emailDocument(draft.quoteHtml)} /></details>}
      </>}
    </div>
    <footer className="mio-compose-footer"><button className="mio-compose-send" disabled={locked || !signatureLoaded || !draft || reconnect || !!pending} onClick={() => run('Sending reply…', send)}>{moveAfterSend ? 'Send and move original to Read' : 'Send'}</button><button disabled={locked || !draft || !!pending} onClick={() => run('Saving draft…', save)}>Save draft</button><button disabled={locked || !draft} onClick={() => run('Discarding draft…', async () => { await api('discard'); sessionStorage.removeItem(storageKey); onClose() })}>Discard draft</button><span>{message.accountEmail}</span></footer>
  </section></div>, document.body)
}
