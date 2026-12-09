import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clientNameFor } from './presentation.js'
import { matterDisplayName } from '../../lib/email/matching.js'
import { approvedEmailBillingContext } from './billingReview.js'
export default function EmailBillingReview({ rows, matters, onChange, onApprove, defaultsFor, onClose }) {
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState('')
  const lock = useRef(false), panel = useRef(null)
  const pending = rows.filter(row => row.status !== 'approved' && row.status !== 'dismissed')
  const selected = pending.filter(row => row.checked)
  function change(id, patch) { onChange(current => current.map(row => row.id === id ? { ...row, ...patch } : row)) }
  useEffect(() => {
    const previous = document.activeElement, overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'; panel.current?.focus()
    function trap(event) {
      if (event.key !== 'Tab') return
      const controls = [...panel.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')]
      if (!controls.length) return
      if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === panel.current)) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus() }
    }
    const node = panel.current; node.addEventListener('keydown', trap)
    return () => { node.removeEventListener('keydown', trap); document.body.style.overflow = overflow; previous?.focus?.() }
  }, [])
  async function approve(items) {
    if (lock.current) return
    lock.current = true; setBusy(true); setNotice('')
    let saved = 0, failed = 0
    for (const row of items) {
      try {
        if (!matters.some(matter => String(matter.id) === String(row.matter_id))) throw new Error('Choose a current open matter.')
        if (!onApprove) throw new Error('Billing is unavailable. Close and reopen the Email Dashboard.')
        const context = approvedEmailBillingContext(row)
        await onApprove(context)
        change(row.id, { status: 'approved', checked: false, error: '' }); saved++
      } catch (error) { change(row.id, { status: 'pending', error: error.message }); failed++ }
    }
    setNotice(`${saved} billing ${saved === 1 ? 'entry' : 'entries'} approved and saved.${failed ? ` ${failed} could not be saved; review the marked rows.` : ''}`)
    lock.current = false; setBusy(false)
  }
  return createPortal(<div className="mio-email-billing-backdrop"><section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Review email billing entries" className="mio-email-billing-review">
    <header><div><h2>Review email billing entries</h2><p>One entry per matched email. Six minutes = 0.1 hours. Edit any field before approving.</p></div><button disabled={busy} onClick={onClose}>Review later</button></header>
    <div className="mio-email-billing-scroll">
      {notice && <p role="status" className="mio-email-notice">{notice}</p>}
      {!pending.length ? <p>No pending email billing entries.</p> : <table><thead><tr><th><input type="checkbox" aria-label="Select all billing entries" checked={!!pending.length && selected.length === pending.length} disabled={busy} onChange={event => { const checked = event.target.checked; onChange(current => current.map(row => row.status === 'pending' ? { ...row, checked } : row)) }} /></th><th>Email / account</th><th>Client / matter</th><th>Date</th><th>Minutes</th><th>Hours</th><th>Rate</th><th>Amount</th><th>Description</th><th>Approval</th></tr></thead><tbody>{pending.map(row => <tr key={row.id}>
        <td><input type="checkbox" aria-label={`Include ${row.subject}`} checked={row.checked} disabled={busy} onChange={event => change(row.id, { checked: event.target.checked })} /></td>
        <td><strong>{row.subject}</strong><small>{row.accountEmail}</small><small>{row.action === 'reply' ? 'Reply submitted to Outlook' : 'Moved to Read'}</small></td>
        <td><select aria-label={`Matter for ${row.subject}`} value={row.matter_id} disabled={busy} onChange={event => { const matter_id = event.target.value; change(row.id, { matter_id, rate: defaultsFor(matter_id)?.rate ?? '', error: '' }) }}><option value="">Choose an open matter…</option>{matters.map(matter => <option key={matter.id} value={matter.id}>{clientNameFor(matter)} — {matterDisplayName(matter)}{matter.cause_number ? ` · ${matter.cause_number}` : ''}</option>)}</select>{!row.matter_id && <small>Multiple matches; choose a matter.</small>}</td>
        <td><input type="date" aria-label={`Date for ${row.subject}`} value={row.date} disabled={busy} onChange={event => change(row.id, { date: event.target.value })} /></td>
        <td><input type="number" min="0" step="6" aria-label={`Minutes for ${row.subject}`} value={row.minutes} disabled={busy} onChange={event => change(row.id, { minutes: event.target.value })} /></td>
        <td>{(Number(row.minutes || 0) / 60).toFixed(2)}</td>
        <td><input type="number" min="0" step="0.01" aria-label={`Rate for ${row.subject}`} value={row.rate} disabled={busy} onChange={event => change(row.id, { rate: event.target.value })} /></td>
        <td>${(Number(row.minutes || 0) / 60 * Number(row.rate || 0)).toFixed(2)}</td>
        <td><textarea aria-label={`Description for ${row.subject}`} value={row.description} disabled={busy} onChange={event => change(row.id, { description: event.target.value })} /></td>
        <td><button disabled={busy} onClick={() => approve([row])}>Approve entry</button><button disabled={busy} onClick={() => change(row.id, { status: 'dismissed', checked: false })}>Skip entry</button>{row.error && <p role="alert">{row.error}</p>}</td>
      </tr>)}</tbody></table>}
    </div>
    <footer><span>{selected.length} checked · {(selected.reduce((sum, row) => sum + Number(row.minutes || 0), 0) / 60).toFixed(2)} hours</span><button disabled={busy || !selected.length} onClick={() => approve(selected)}>{busy ? 'Saving approved entries…' : 'Approve checked entries'}</button><button disabled={busy} onClick={onClose}>Close</button></footer>
  </section></div>, document.body)
}
