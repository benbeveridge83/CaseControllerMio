// Tyler EFMUserService client (SERVER ONLY). AuthenticateUser returns the
// PasswordHash GUID used in the UserNameHeader of subsequent authenticated calls.
import { DOMParser } from '@xmldom/xmldom'
import { createTylerStageTransport } from './tylerStageTransport.js'

const SERVICES_NS = 'urn:tyler:efm:services'
export const AUTHENTICATE_USER_ACTION = 'urn:tyler:efm:services/IEfmUserService/AuthenticateUser'

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])) }
function text(el) { return String(el?.textContent || '').trim() }

export function parseAuthenticateUserResponse(xml) {
  if (typeof xml !== 'string' || !xml.trim()) throw new Error('Invalid AuthenticateUser response.')
  const doc = new DOMParser({ onError(level, msg) { if (level !== 'warning') throw new Error('Invalid XML: ' + msg) } }).parseFromString(xml, 'application/xml')
  const all = Array.from(doc.getElementsByTagName('*'))
  const errorCode = text(all.find((n) => n.localName === 'ErrorCode'))
  const errorText = text(all.find((n) => n.localName === 'ErrorText'))
  if (errorCode && errorCode !== '0') throw new Error('Tyler authentication failed: ' + (errorText || errorCode))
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
      // WCF wrapped request: the operation wrapper contains the request payload.
      // The exact inner element name is derived from the WSDL part element
      // (tns:AuthenticateUser) and the AuthenticateRequest schema; it must be
      // confirmed against the live service.
      const body = `<a:AuthenticateUser xmlns:a="${SERVICES_NS}"><a:AuthenticateUserRequest xmlns="urn:tyler:efm:services:schema:AuthenticateRequest"><Email>${esc(email)}</Email><Password>${esc(password)}</Password></a:AuthenticateUserRequest></a:AuthenticateUser>`
      const responseXml = await transport.postWcfSoap({ bodyXml: body, soapAction: AUTHENTICATE_USER_ACTION })
      return parseAuthenticateUserResponse(responseXml)
    },
  })
}
