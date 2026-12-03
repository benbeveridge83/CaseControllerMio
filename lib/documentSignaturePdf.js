import { PDFSignature, degrees } from 'pdf-lib'
import { editablePdf, appendSignatureRecord } from './feeAgreementPdf.js'
import { DOCUMENT_CONSENT, validFields } from '../src/signatures/model.js'

function fieldGeometry(pdf, field) {
  if (field.page >= pdf.getPageCount()) throw new Error('A field is on a missing PDF page.')
  const page = pdf.getPage(field.page)
  const crop = page.getCropBox()
  const media = page.getMediaBox()
  const left = Math.max(crop.x, media.x)
  const bottom = Math.max(crop.y, media.y)
  const right = Math.min(crop.x + crop.width, media.x + media.width)
  const top = Math.min(crop.y + crop.height, media.y + media.height)
  if (right <= left || top <= bottom) throw new Error('A PDF page has an invalid visible area.')

  const angle = ((page.getRotation().angle % 360) + 360) % 360
  const axes = {
    0: [left, top, 1, 0, 0, -1],
    90: [left, bottom, 0, 1, 1, 0],
    180: [right, bottom, -1, 0, 0, 1],
    270: [right, top, 0, -1, -1, 0],
  }[angle]
  if (!axes) throw new Error('A PDF page has an unsupported rotation.')
  const [x, y, ux, uy, vx, vy] = axes
  const pageWidth = ux ? right - left : top - bottom
  const pageHeight = ux ? top - bottom : right - left
  return { page, angle, width: field.width * pageWidth, height: field.height * pageHeight,
    point: (across, down) => ({
      x: x + ux * (field.x * pageWidth + across) + vx * (field.y * pageHeight + down),
      y: y + uy * (field.x * pageWidth + across) + vy * (field.y * pageHeight + down),
    }),
  }
}

function fillFields(pdf, font, fields, values, draw) {
  if (!validFields(fields)) throw new Error('Place at least one signature field and keep all fields inside their pages.')
  for (const field of fields) {
    const { page, angle, width, height, point } = fieldGeometry(pdf, field)
    const value = values[field.type]
    const maxSize = field.type === 'signature' ? 18 : 12
    const size = Math.min(maxSize, (height - 3) / 1.2,
      (width - 4) / Math.max(1, font.widthOfTextAtSize(value, 1)))
    if (size < 6) throw new Error('The ' + field.type + ' field is too small. Enlarge the box and try again.')
    if (draw) page.drawText(value, { ...point(2, (height + size) / 2 - 1), size, font, rotate: degrees(angle) })
  }
}

function flatten(pdf) {
  const form = pdf.getForm()
  const fields = form.getFields()
  if (fields.some(field => field instanceof PDFSignature)) throw new Error('Upload a PDF without existing digital signature fields.')
  if (fields.length) form.flatten()
}

export async function validateDocumentSignatureSets(bytes, sets) {
  const { pdf, font } = await editablePdf(bytes)
  flatten(pdf)
  for (const { fields, values } of sets) {
    fillFields(pdf, font, fields, { ...values, signature: values.signature ?? values.name }, false)
  }
}

export function validateDocumentSignaturePdf(bytes, fields, values) {
  return validateDocumentSignatureSets(bytes, [{ fields, values }])
}

export async function signDocumentPdfForSigners(bytes, sets) {
  const { pdf, font } = await editablePdf(bytes)
  flatten(pdf)
  for (const { fields, values } of sets) fillFields(pdf, font, fields, values, true)
  for (const { values, evidence } of sets) {
    appendSignatureRecord(pdf, font, [
      'Request ID: ' + evidence.id,
      'Signing invitation addressed to: ' + evidence.recipient_email,
      'Recipient: ' + values.name,
      'Typed signature: ' + evidence.typed_name,
      'Signed at (UTC): ' + evidence.signed_at,
      'Access method: private signing link issued for the recipient email.',
      'Affirmation: ' + DOCUMENT_CONSENT,
      'SHA-256 of the document presented for review:',
      evidence.original_sha256,
    ])
  }
  return pdf.save()
}

export function signDocumentPdf(bytes, fields, values, evidence) {
  return signDocumentPdfForSigners(bytes, [{ fields, values, evidence }])
}
