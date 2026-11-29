import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PDFDocument, StandardFonts, PDFRef } from 'pdf-lib'
import { combineVoucherInvoicePdf, voucherPacketFilename, uniquePacketNames, voucherDownloadDate } from '../src/mioAppointedPacket.js'
import { normalizeState } from '../src/mioAppointedBillingModel.js'

test('filenames use the cause, complete client surname and Chicago download date without an invoice number', () => {
  const now = new Date('2026-11-30T01:05:00Z')
  assert.equal(voucherDownloadDate(now), '11.29.26')
  assert.equal(voucherPacketFilename({ causeNumber: '137843-f', lastName: 'Moody', now }), 'Fee Voucher 137843-f Moody 11.29.26.pdf')
  assert.equal(voucherPacketFilename({ causeNumber: 'TEST/F', lastName: "De la Cruz O'Neill", now }), "Fee Voucher TEST-F De la Cruz O'Neill 11.29.26.pdf")
  assert.throws(() => voucherPacketFilename({ causeNumber: 'TEST', lastName: '' }), /client last name/)
  assert.equal(normalizeState({ batch: { step: 4 } }).batch.step, 4)
})
test('multiple vouchers with the same cause and surname cannot overwrite one another in the ZIP', () => {
  const names = uniquePacketNames([{ id: 'b', causeNumber: 'TEST-F', lastName: 'Example' }, { id: 'a', causeNumber: 'TEST-F', lastName: 'Example' }], new Date('2026-11-29T18:00:00Z'))
  assert.equal(names.a, 'Fee Voucher TEST-F Example 11.29.26.pdf')
  assert.equal(names.b, 'Fee Voucher TEST-F Example 11.29.26 (2).pdf')
})
test('packet preserves all voucher and invoice pages in order and flattens filled voucher fields', async () => {
  const voucher = await PDFDocument.create(), font = await voucher.embedFont(StandardFonts.Helvetica)
  voucher.addPage([612, 792]); voucher.addPage([613, 792])
  const field = voucher.getForm().createTextField('Cause Number'); field.setText('TEST-123-F'); field.addToPage(voucher.getPage(0), { x: 50, y: 650, width: 200, height: 24 }); voucher.getForm().updateFieldAppearances(font)
  voucher.getPage(0).node.Annots().push(PDFRef.of(999, 0)) // County form's duplicate/deleted widget edge case.
  const invoice = await PDFDocument.create()
  for (const width of [620, 621, 622]) { const page = invoice.addPage([width, 792]); page.drawText('Supporting invoice page ' + (width - 619), { x: 50, y: 700 }) }
  const bytes = await combineVoucherInvoicePdf({ voucherBytes: await voucher.save(), invoiceBytes: await invoice.save() })
  const pdf = await PDFDocument.load(bytes)
  assert.deepEqual(pdf.getPages().map(page => page.getWidth()), [612, 613, 620, 621, 622])
  assert.equal(pdf.getForm().getFields().length, 0)
  assert.ok(pdf.getPage(0).node.Contents())
  assert.equal(pdf.getPage(0).node.Annots()?.size() || 0, 0, 'No dangling widget references remain in the final packet')
  assert.equal(voucher.getForm().getTextField('Cause Number').getText(), 'TEST-123-F', 'Source voucher remains editable')
  fs.mkdirSync('test-results', { recursive: true }); fs.writeFileSync('test-results/appointed-packet-page-order.pdf', bytes)
})
test('an invalid supporting PDF fails instead of silently producing a voucher-only packet', async () => {
  const voucher = await PDFDocument.create(); voucher.addPage()
  await assert.rejects(combineVoucherInvoicePdf({ voucherBytes: await voucher.save(), invoiceBytes: new Uint8Array([1, 2, 3]) }))
})
