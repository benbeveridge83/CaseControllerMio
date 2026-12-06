// Computer Use adapter for court portals without a public API.
// Drives a cloud browser against a county's web portal using Claude's computer-use
// tool through Vercel AI Gateway. This stub is the integration seam: real retrieval
// is enabled only after a portal's automation policy is reviewed and approved, and
// never transmits confidential data before that review.

export function createComputerUseAdapter({ gatewayKey, model = 'anthropic/claude-sonnet-5' } = {}) {
  return {
    async retrieveDocket({ county, causeNumber, portal }) {
      throw Object.assign(new Error(`Computer Use retrieval for ${county || 'this county'} is not enabled yet — portal automation has not been approved.`), { code: 'COMPUTER_USE_NOT_ENABLED' })
    },
  }
}
