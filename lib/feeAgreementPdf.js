import { readFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'

const fontPath = new URL('../public/fonts/LiberationSans-Regular.ttf', import.meta.url)
const consentText = 'I agree to use electronic records and signatures. I have reviewed this fee agreement and intend my typed name to be my signature.'

export async function editablePdf(bytes) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  pdf.registerFontkit(fontkit)
  const font = await pdf.embedFont(await readFile(fontPath), { subset: true })
  return { pdf, font }
}

function fieldBounds(pdf, field) {
  const page = pdf.getPage(field.page)
  const { x, y, width, height } = field
  const box = page.getCropBox()
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 ||
      width < 1 || height < 1 || x + width > box.width + 1 ||
      y + height > box.height + 1 || page.getRotation().angle % 360) {
    throw new Error('A fee agreement field is outside its page or on a rotated page. Review the PDF field map.')
  }
  return { page, x: box.x + x + 1, top: box.y + box.height - y, width: width - 2, height }
}

function drawField(pdf, font, field, value) {
  if (!value) return
  const { page, x, top, width, height } = fieldBounds(pdf, field)
  const lines = String(value).split(/\r?\n/)
  const widest = Math.max(...lines.map(line => font.widthOfTextAtSize(line, 1)))
  const size = Math.min(12, width / Math.max(1, widest), (height - 2) / (lines.length * 1.15))
  if (size < 6) throw new Error('A fee agreement value does not fit its mapped field. Enlarge that field in PNC Settings.')
  lines.forEach((line, index) => page.drawText(line, {
    x, y: top - 1 - size - index * size * 1.15, size, font,
  }))
}

export async function prepareFeeAgreementPdf(bytes, fields, values) {
  const { pdf, font } = await editablePdf(bytes)
  const form = pdf.getForm()
  if (form.getFields().length) form.flatten()
  const signatureFields = []
  for (const field of fields) {
    const semantic = String(field.semantic || field.name || '').trim()
    if (!semantic) continue
    const mapped = {
      page: Number(field.page ?? 0), x: Number(field.x ?? 0), y: Number(field.y ?? 0),
      width: Number(field.width ?? 100), height: Number(field.height ?? 20),
    }
    if (!Number.isInteger(mapped.page) || mapped.page < 0 || mapped.page >= pdf.getPageCount()) {
      throw new Error('A fee agreement field refers to a missing PDF page.')
    }
    fieldBounds(pdf, mapped)
    if (field.type === 'signature' || semantic === 'client_signature') signatureFields.push(mapped)
    else drawField(pdf, font, mapped, Object.hasOwn(values, semantic) ? values[semantic] : undefined)
  }
  if (!signatureFields.length) throw new Error('Map a client signature field in the fee agreement template before sending.')
  return { bytes: await pdf.save(), signatureFields }
}

export async function signFeeAgreementPdf(bytes, fields, evidence) {
  const { pdf, font } = await editablePdf(bytes)
  for (const field of fields) drawField(pdf, font, field, evidence.typed_name)

  appendSignatureRecord(pdf, font, [
    'Agreement ID: ' + evidence.id,
    'Signing invitation addressed to: ' + evidence.recipient_email,
    'Typed signature: ' + evidence.typed_name,
    'Signed at (UTC): ' + evidence.signed_at,
    'Access method: private signing link issued for the recipient email.',
    'Affirmation: ' + consentText,
    'SHA-256 of the agreement presented for review:',
    evidence.original_sha256,
  ])
  return pdf.save()
}

export function appendSignatureRecord(pdf, font, lines) {
  const audit = pdf.addPage([612, 792])
  audit.drawText('Electronic Signature Record', { x: 48, y: 730, size: 19, font })
  let y = 690
  for (const line of lines) {
    audit.drawText(line, { x: 48, y, size: 11, font, maxWidth: 516, lineHeight: 16, wordBreaks: [' ', '@'] })
    y -= 18 + Math.floor(font.widthOfTextAtSize(line, 11) / 500) * 16
  }
}

export { consentText }
