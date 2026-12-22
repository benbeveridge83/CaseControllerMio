export const SIGNATURE_BUCKET = 'mio-document-signatures'
export const MAX_PDF_BYTES = 20 * 1024 * 1024
export const MAX_FIELDS = 100
export const MAX_SIGNERS = 20
export const DEFAULT_SIGNATURE_SUBJECT = 'Please e-sign'
export const FIELD_TYPES = {
  signature: { label: 'Signature', width: 150, height: 24 },
  date: { label: 'Date signed', width: 88, height: 20 },
  name: { label: 'Full name', width: 150, height: 20 },
  email: { label: 'Email', width: 210, height: 20 },
}
export const DOCUMENT_CONSENT = 'I agree to use electronic records and signatures. I have reviewed this document and intend the signature I draw to be my signature.'
export const INVITATION_PROMPT = 'Review and sign your document:'
export const signingDate = (date = new Date()) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', month: '2-digit', day: '2-digit', year: 'numeric',
}).format(date)

export function validFields(fields) {
  return Array.isArray(fields) && fields.length <= MAX_FIELDS &&
    fields.some(field => field?.type === 'signature') && fields.every(field =>
      field && Object.hasOwn(FIELD_TYPES, field.type) && Number.isInteger(field.page) && field.page >= 0 &&
      [field.x, field.y, field.width, field.height].every(Number.isFinite) &&
      field.x >= 0 && field.y >= 0 && field.width > 0 && field.height > 0 &&
      field.x + field.width <= 1.000001 && field.y + field.height <= 1.000001)
}

export function validAssignedFields(fields, signers) {
  if (!validFields(fields) || !signers.length || signers.length > MAX_SIGNERS) return false
  const ids = new Set(signers.map(signer => signer.id))
  const signatureIds = new Set(fields.filter(field => field.type === 'signature').map(field => field.signer_id))
  return ids.size === signers.length && fields.every(field => ids.has(field.signer_id)) &&
    signers.every(signer => signatureIds.has(signer.id))
}
