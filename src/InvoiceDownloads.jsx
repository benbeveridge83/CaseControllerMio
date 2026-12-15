import React, { useState } from 'react'
import { prepareInvoiceDownload } from './invoiceDownloads.js'
import { downloadPortalBlob } from './portal/portalDownloads.js'

export default function InvoiceDownloads({ invoices, matterId, matterNumber, renderPdf, invoiceName, recordEvent, children }) {
  const [ids, setIds] = useState(new Set())
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const selected = invoices.filter(invoice => ids.has(invoice.id))
  const drafts = selected.filter(invoice => invoice.status === 'draft').length
  const busy = Boolean(progress)
  const disabled = busy || !selected.length

  function checkbox(rows, label) {
    const count = rows.filter(row => ids.has(row.id)).length
    return <input type="checkbox" aria-label={label} title={label} disabled={busy || !rows.length}
      style={{ width: 18, height: 18, minHeight: 0, margin: 0, verticalAlign: 'middle', cursor: 'pointer' }}
      ref={el => { if (el) el.indeterminate = count > 0 && count < rows.length }}
      checked={count > 0 && count === rows.length}
      onChange={event => {
        const checked = event.target.checked
        setError('')
        setIds(previous => {
          const next = new Set(previous)
          for (const row of rows) checked ? next.add(row.id) : next.delete(row.id)
          return next
        })
      }} />
  }

  async function download(format) {
    setProgress('Preparing invoices…')
    setError('')
    try {
      const { blob, filename, names } = await prepareInvoiceDownload({
        invoices: selected, matterId, matterNumber, format, renderPdf, invoiceName,
        progress: (n, total) => setProgress('Preparing invoice ' + n + ' of ' + total + '…')
      })
      downloadPortalBlob(blob, filename)
      // Record the same per-invoice event as a single PDF download, after delivery.
      for (const [i, invoice] of selected.entries()) {
        try {
          await recordEvent(invoice, 'pdf_downloaded', { file_name: names[i], batch_file: filename })
        } catch (err) { console.warn('Could not record invoice download', err) }
      }
    } catch (err) {
      setError('Download failed. ' + err.message)
    } finally { setProgress('') }
  }

  return <>
    {!!invoices.length && <section aria-label="Invoice downloads" style={{ marginTop: 16, padding: 12, background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
          {checkbox(invoices, 'Select all invoices')} Select all
        </label>
        <span role="status" style={{ marginRight: 'auto' }}>{progress ||
          (selected.length + ' of ' + invoices.length + ' selected' + (drafts ? ' · Includes ' + drafts + (drafts === 1 ? ' draft' : ' drafts') : ''))}</span>
        {!!selected.length && <button type="button" disabled={busy} onClick={() => { setIds(new Set()); setError('') }}>Clear selection</button>}
        <button type="button" className="btnPrimary" disabled={disabled} onClick={() => download('pdf')}>Combine into one PDF</button>
        <button type="button" disabled={disabled} onClick={() => download('zip')}>Download ZIP of individual PDFs</button>
      </div>
      {error && <p role="alert" style={{ color: '#991b1b' }}>{error}</p>}
    </section>}
    {children(checkbox)}
  </>
}
