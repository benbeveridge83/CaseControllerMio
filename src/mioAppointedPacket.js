export function voucherDownloadDate(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: '2-digit', day: '2-digit', year: '2-digit' }).formatToParts(now).map(part => [part.type, part.value]))
  return `${parts.month}.${parts.day}.${parts.year}`
}
const filePart = value => String(value || '').split('').filter(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join('').replace(/[<>:"/\\|?*]/g, '-').replace(/\s+/g, ' ').replace(/[. ]+$/g, '').trim().slice(0, 90)
export function voucherPacketFilename({ causeNumber, lastName, now = new Date(), duplicate = 1 }) {
  const cause = filePart(causeNumber), surname = filePart(lastName)
  if (!cause || !surname) throw new Error('Enter the cause number and client last name before preparing the combined PDF.')
  return `Fee Voucher ${cause} ${surname} ${voucherDownloadDate(now)}${duplicate > 1 ? ` (${duplicate})` : ''}.pdf`
}
export function uniquePacketNames(items, now = new Date()) {
  const used = new Map()
  return Object.fromEntries([...items].sort((a, b) => String(a.id).localeCompare(String(b.id))).map(item => {
    const base = voucherPacketFilename({ ...item, now }), key = base.toLocaleLowerCase('en-US')
    const duplicate = (used.get(key) || 0) + 1
    used.set(key, duplicate)
    return [item.id, voucherPacketFilename({ ...item, now, duplicate })]
  }))
}
export async function combineVoucherInvoicePdf({ voucherBytes, invoiceBytes }) {
  const { PDFDocument } = await import('pdf-lib')
  const voucher = await PDFDocument.load(voucherBytes), invoice = await PDFDocument.load(invoiceBytes)
  if (!voucher.getPageCount() || !invoice.getPageCount()) throw new Error('The voucher and invoice must each contain at least one page.')
  // Bake the county form's approved appearances into the packet before copying pages.
  // Otherwise copying a PDF's widgets without its AcroForm can lose filled values.
  voucher.getForm().flatten()
  // The supplied county form has duplicate widget references. Flattening removes
  // the widget objects but can leave those duplicates in the annotation array.
  for (const page of voucher.getPages()) {
    const annotations = page.node.Annots()
    if (annotations) for (let i = annotations.size() - 1; i >= 0; i--) {
      if (!voucher.context.lookup(annotations.get(i))) annotations.remove(i)
    }
  }
  const packet = await PDFDocument.create()
  for (const source of [voucher, invoice]) for (const page of await packet.copyPages(source, source.getPageIndices())) packet.addPage(page)
  packet.setTitle('Fee Voucher and Supporting Invoice')
  return packet.save()
}
