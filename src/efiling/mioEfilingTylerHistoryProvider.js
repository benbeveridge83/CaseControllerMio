// DRAFT — strictly read-only Tyler filing-history provider.
//
// NOT runnable in this isolated folder: it depends on
//   lib/efiling/tylerDataRetrieval.js -> tylerStageTransport.js -> tylerWcfSecurity.js
//   (and @xmldom/xmldom + xml-crypto), none of which are exported here.
//
// It exposes ONLY getFirmFilingHistory (GetFilingList). There is no submitFiling,
// calculateFees, getPaymentAccounts, or e-service method, so the history viewer
// cannot file, serve, or pay. Production access is disabled unless a userNameHeader
// (an AuthenticateUser session) is supplied.
import { filingToHistoryRow } from '../../lib/efiling/tylerFilingHistory.js'

export function createTylerHistoryProvider({ retrieval, userNameHeader = null, now = () => new Date() } = {}) {
  if (!retrieval) throw new Error('A Tyler data-retrieval client is required.')

  return Object.freeze({
    mode: 'tyler',
    label: 'Tyler EFM (read-only history)',
    async getFirmFilingHistory(criteria = {}) {
      if (!userNameHeader) throw new Error('Production authentication is not configured.')
      const filings = await retrieval.getFilingList(criteria, userNameHeader)
      return Object.freeze({
        source: 'tyler',
        syncedAt: now().toISOString(),
        filings: Object.freeze(filings.map((f) => filingToHistoryRow(f))),
      })
    },
  })
}
