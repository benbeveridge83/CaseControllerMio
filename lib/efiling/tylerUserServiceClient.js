// Tyler EFMUserService client (SERVER ONLY). AuthenticateUser returns the
// PasswordHash GUID used in the UserNameHeader of subsequent authenticated calls.
import { DOMParser } from '@xmldom/xmldom'
import { createTylerStageTransport } from './tylerStageTransport.js'

const SERVICES_NS = 'urn:tyler:efm:services'
export const AUTHENTICATE_USER_ACTION = 'urn:tyler:efm:services/IEfmUserService/AuthenticateUser'

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])) }
function text(el) { return String(el?.textContent || '').trim() }

// Parse + harden the AuthenticateUser response the same way the payment-account
// parser does: reject empty/non-string input, oversized payloads, and DOCTYPE/
// ENTITY declarations (XXE), and treat DOMParser errors as fatal.
function parseAuthXml(xml) {
  if (typeof xml !== 'string' || !xml.trim() || Buffer.byteLength(xml, 'utf8') > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('Invalid AuthenticateUser response.')
  const doc = new DOMParser({ onError(level, msg) { if (level !== 'warning') throw new Error('Invalid XML: ' + msg) } }).parseFromString(xml, 'application/xml')
  if (!doc?.documentElement || doc.documentElement.localName === 'parsererror') throw new Error('Invalid XML.')
  return doc
}

export function parseAuthenticateUserResponse(xml) {
  const doc = parseAuthXml(xml)
  const all = Array.from(doc.getElementsByTagName('*'))
  const errorCode = text(all.find((n) => n.localName === 'ErrorCode'))
  if (errorCode && errorCode !== '0') {
    // Fixed, non-sensitive message: never surface Tyler's raw ErrorText or code.
    const err = new Error('Tyler Stage authentication failed.')
    err.category = 'authentication'
    throw err
  }
  const passwordHash = text(all.find((n) => n.localName === 'PasswordHash'))
  if (!passwordHash) throw new Error('AuthenticateUser response did not include a PasswordHash.')
  return Object.freeze({
    passwordHash,
    userId: text(all.find((n) => n.localName === 'UserID')),
    email: text(all.find((n) => n.localName === 'Email')),
    firstName: text(all.find((n) => n.localName === 'FirstName')),
    lastName: text(all.find((n) => n.localName === 'LastName')),
  })
}

export function createTylerUserServiceClient({ http, endpoint, signingCertificatePem, signingPrivateKeyPem, environment = 'stage' } = {}) {
  const transport = createTylerStageTransport({ http, endpoint, signingCertificatePem, signingPrivateKeyPem, environment })
  return Object.freeze({
    async authenticateUser(email, password) {
      if (!email || !password) throw new Error('A Stage email and password are required.')
      // Verified against the live WSDL (EFMUserService.svc?xsd=xsd0): the SOAP body
      // is <AuthenticateUser> (urn:tyler:efm:services) containing a single
      // <AuthenticateRequest> child (not "AuthenticateUserRequest") whose
      // Email/Password fields live in the AuthenticateRequest schema namespace.
      const AUTH_NS = 'urn:tyler:efm:services:schema:AuthenticateRequest'
      const body = `<a:AuthenticateUser xmlns:a="${SERVICES_NS}"><a:AuthenticateRequest><Email xmlns="${AUTH_NS}">${esc(email)}</Email><Password xmlns="${AUTH_NS}">${esc(password)}</Password></a:AuthenticateRequest></a:AuthenticateUser>`
      const responseXml = await transport.postWcfSoap({ bodyXml: body, soapAction: AUTHENTICATE_USER_ACTION })
      return parseAuthenticateUserResponse(responseXml)
    },
  })
}
