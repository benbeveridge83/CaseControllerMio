// Build one complete download in display order. Never deliver a partial batch.
export async function prepareInvoiceDownload({ invoices, matterId, matterNumber, format, renderPdf, invoiceName, progress }) {
  if (!['pdf', 'zip'].includes(format) || !invoices.length) throw new Error('Select invoices and a download format.')
  if (!matterId || invoices.some(row => !row.id || String(row.matter_id) !== String(matterId) || row.status === 'void')) {
    throw new Error('The invoice list changed. Refresh this matter and select invoices again.')
  }
  const label = String(matterNumber || '').replace(/[^a-z0-9._-]+/gi, '_').slice(0, 100)
  const filename = ['Invoices', label, invoices.length].filter(Boolean).join('_') + '.' + format
  const zip = format === 'zip' ? new (await import('jszip')).default() : null
  const PDFDocument = zip ? null : (await import('pdf-lib')).PDFDocument
  const packet = PDFDocument && await PDFDocument.create()
  const used = new Set()
  const names = []
  for (const [index, invoice] of invoices.entries()) {
    progress?.(index + 1, invoices.length)
    const base = invoiceName(invoice).replace(/\.pdf$/i, '').slice(0, 180)
    let name = base + '.pdf'
    for (let n = 2; used.has(name.toLowerCase()); n++) name = base + ' (' + n + ').pdf'
    used.add(name.toLowerCase())
    names.push(name)
    try {
      const bytes = await renderPdf(invoice)
      if (!bytes?.byteLength) throw new Error('Empty PDF.')
      if (zip) zip.file(name, bytes)
      else {
        const pdf = await PDFDocument.load(bytes)
        if (!pdf.getPageCount()) throw new Error('No pages.')
        for (const page of await packet.copyPages(pdf, pdf.getPageIndices())) packet.addPage(page)
      }
    } catch (error) {
      throw new Error('Could not prepare ' + name + '. ' + error.message)
    }
  }
  const blob = zip ? await zip.generateAsync({ type: 'blob', streamFiles: true }) :
    new Blob([await packet.save()], { type: 'application/pdf' })
  return { blob, filename, names }
}
