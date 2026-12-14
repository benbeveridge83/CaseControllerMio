// Tyler EFM firm service-contact parsers (SERVER ONLY). Read-only: returns the
// authenticated firm's registered service contacts (attorney e-service
// recipients) from EFMFirmService.GetServiceContactList.
import { DOMParser } from '@xmldom/xmldom'

function byLocalName(node, localName) {
  return Array.from(node?.childNodes || []).find((n) => n.nodeType === 1 && n.localName === localName) || null
}
function text(node) { return String(node?.textContent || '').trim() }
function attr(node, name) { return String(node?.getAttribute?.(name) || '').trim() }
function firstDescendant(node, localName) {
  for (const n of Array.from(node.getElementsByTagName('*'))) if (n.localName === localName) return n
  return null
}

function parseXml(xml) {
  if (typeof xml !== 'string' || !xml.trim() || Buffer.byteLength(xml, 'utf8') > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('Invalid Tyler service-contact response payload.')
  const doc = new DOMParser({ onError(level, msg) { if (level !== 'warning') throw new Error('Invalid XML: ' + msg) } }).parseFromString(xml, 'application/xml')
  if (!doc?.documentElement || doc.documentElement.localName === 'parsererror') throw new Error('Invalid XML.')
  return doc
}

export function parseTylerServiceContactList(xml) {
  const doc = parseXml(xml)
  const root = Array.from(doc.getElementsByTagName('*')).find((n) => n.localName === 'ServiceContactListResponse')
  if (!root) throw new Error('Unexpected service contact list response.')
  const contacts = Array.from(root.getElementsByTagName('*'))
    .filter((n) => n.localName === 'ServiceContact')
    .map((el) => {
      const address = firstDescendant(el, 'Address')
      return Object.freeze({
        serviceContactId: attr(el, 'ServiceContactID'),
        firmId: attr(el, 'FirmID'),
        firstName: text(byLocalName(el, 'FirstName')),
        middleName: text(byLocalName(el, 'MiddleName')),
        lastName: text(byLocalName(el, 'LastName')),
        name: [text(byLocalName(el, 'FirstName')), text(byLocalName(el, 'LastName'))].filter(Boolean).join(' '),
        email: text(byLocalName(el, 'Email')),
        administrativeCopy: text(byLocalName(el, 'AdministrativeCopy')),
        firm: text(byLocalName(el, 'FirmName')),
        address: address ? [
          text(byLocalName(address, 'AddressLine1')),
          text(byLocalName(address, 'AddressLine2')),
          text(byLocalName(address, 'City')),
          text(byLocalName(address, 'State')),
          text(byLocalName(address, 'ZipCode')),
        ].filter(Boolean).join(', ') : '',
        isPublic: text(byLocalName(el, 'IsPublic')),
        isInFirmMasterList: text(byLocalName(el, 'IsInFirmMasterList')),
        isUndeliverable: text(byLocalName(el, 'IsUndeliverable')),
        isMailServiceContact: text(byLocalName(el, 'IsMailServiceContact')),
      })
    })
  return Object.freeze(contacts)
}