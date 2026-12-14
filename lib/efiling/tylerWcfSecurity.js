// WCF WS-Security (Basic256) + UserNameHeader for Tyler EFM SOAP (SERVER ONLY).
// Matches the live BasicHttpBinding on texas-stage.tylertech.cloud: the X.509
// certificate is an ENDORSING token — it signs only the Timestamp (RSA-SHA1 +
// SHA-1 digest) and is embedded as a BinarySecurityToken referenced by the
// signature's SecurityTokenReference. Authenticated operations additionally
// carry a UserNameHeader (email + password hash from AuthenticateUser).
import { SignedXml } from 'xml-crypto'

export const WCF_ALG = Object.freeze({
  signature: 'http://www.w3.org/2000/09/xmldsig#rsa-sha1',
  digest: 'http://www.w3.org/2000/09/xmldsig#sha1',
  canonicalization: 'http://www.w3.org/2001/10/xml-exc-c14n#',
})

const SOAP = 'http://schemas.xmlsoap.org/soap/envelope/'
const WSSE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd'
const WSU = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd'
const X509v3 = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3'
const BASE64ENC = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary'

function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
}

function pemDerBase64(pem) {
  const m = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(String(pem || ''))
  if (!m) throw new Error('A valid X.509 certificate PEM is required.')
  return m[1].replace(/\s+/g, '')
}

export function signWcfSoap({
  bodyXml,
  certificatePem,
  privateKeyPem,
  userNameHeader = null,
  timestampId,
  tokenId,
  created,
  expires,
} = {}) {
  if (!bodyXml || typeof bodyXml !== 'string' || !bodyXml.trim()) throw new Error('A SOAP body is required.')
  const tsId = timestampId || `TS-${Date.now()}`
  const tokId = tokenId || `X509-${Date.now()}`
  const cr = created || new Date(Date.now() - 1000).toISOString()
  const ex = expires || new Date(Date.now() + 5 * 60000).toISOString()

  const userHeader = userNameHeader
    ? `<UserNameHeader xmlns="urn:tyler:efm:services"><UserName>${escapeXml(userNameHeader.userName)}</UserName><Password>${escapeXml(userNameHeader.password)}</Password></UserNameHeader>`
    : ''
  const security = `<o:Security xmlns:o="${WSSE}" xmlns:u="${WSU}" s:mustUnderstand="1">` +
    `<u:Timestamp u:Id="${tsId}"><u:Created>${cr}</u:Created><u:Expires>${ex}</u:Expires></u:Timestamp>` +
    `<o:BinarySecurityToken u:Id="${tokId}" ValueType="${X509v3}" EncodingType="${BASE64ENC}">${pemDerBase64(certificatePem)}</o:BinarySecurityToken>` +
    `</o:Security>`

  const unsigned = `<?xml version="1.0" encoding="UTF-8"?>` +
    `<s:Envelope xmlns:s="${SOAP}"><s:Header>${userHeader}${security}</s:Header><s:Body>${bodyXml}</s:Body></s:Envelope>`

  const signer = new SignedXml({
    idMode: 'wssecurity',
    privateKey: privateKeyPem,
    signatureAlgorithm: WCF_ALG.signature,
    canonicalizationAlgorithm: WCF_ALG.canonicalization,
    getKeyInfoContent: () =>
      `<o:SecurityTokenReference xmlns:o="${WSSE}" xmlns:u="${WSU}"><o:Reference URI="#${tokId}" ValueType="${X509v3}"/></o:SecurityTokenReference>`,
  })
  signer.addReference({
    xpath: `//*[@*[local-name(.)='Id' and namespace-uri(.)='${WSU}']='${tsId}']`,
    transforms: [WCF_ALG.canonicalization],
    digestAlgorithm: WCF_ALG.digest,
  })
  signer.computeSignature(unsigned, {
    prefix: 'ds',
    location: { reference: `//*[local-name(.)='Security']`, action: 'append' },
  })
  return signer.getSignedXml()
}
