// MTOM multipart/related encoding + decoding for Tyler EFM SOAP (SERVER ONLY).
// The live BasicHttpBinding uses MTOM even for requests with no binary content;
// the SOAP envelope is the single root part.
import { randomUUID } from 'node:crypto'

export function encodeMtom(soapXml, { boundary = `uuid:${randomUUID()}`, startCid = 'http://tempuri.org/0' } = {}) {
  const body = `--${boundary}\r\n` +
    `Content-ID: <${startCid}>\r\n` +
    `Content-Transfer-Encoding: 8bit\r\n` +
    `Content-Type: application/xop+xml;charset=utf-8;type="text/xml"\r\n\r\n` +
    soapXml +
    `\r\n--${boundary}--`
  return {
    body,
    contentType: `multipart/related;type="application/xop+xml";start="<${startCid}>";start-info="text/xml";boundary="${boundary}"`,
  }
}

// Extract the root SOAP XML from an MTOM multipart response, or return the body
// unchanged when the response is plain text/xml.
export function decodeMtom(contentType = '', body = '') {
  const text = String(body || '')
  if (!/multipart\/related/i.test(String(contentType || ''))) return text
  const boundaryMatch = /boundary="?([^";\s]+)"?/i.exec(String(contentType))
  if (!boundaryMatch) return text
  const boundary = boundaryMatch[1]
  for (const part of text.split('--' + boundary)) {
    if (/application\/xop\+xml/i.test(part)) {
      // The root part separates its headers from the XML body with a blank line.
      const blank = part.indexOf('\r\n\r\n')
      if (blank >= 0) return part.slice(blank + 4).trim()
      const env = part.search(/<s?:?Envelope|<s:Envelope/i)
      if (env >= 0) return part.slice(env).trim()
    }
  }
  return text
}
