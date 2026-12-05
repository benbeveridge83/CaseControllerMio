// Court portal adapter interface. Direct integrations (where a county exposes an
// API) and Computer Use (for web portals without an API) both implement this shape.
// The synthetic adapter below returns no real case data and is for isolated tests only.

export function syntheticCourtAdapter() {
  return {
    async retrieveDocket({ county, causeNumber }) {
      return {
        source: 'synthetic',
        county,
        causeNumber,
        retrievedAt: new Date().toISOString(),
        entries: [
          { date: '2026-01-10', title: 'Original Petition', documentKey: 'synthetic-1' },
          { date: '2026-01-20', title: 'Answer', documentKey: 'synthetic-2' },
        ],
        parties: [
          { name: 'Jane Doe', role: 'Petitioner', citations: ['Original Petition'] },
          { name: 'John Smith', role: 'Respondent', citations: ['Answer'] },
        ],
        attorneys: [
          { name: 'Alice Attorney', type: 'Party Attorney', for: 'Jane Doe' },
          { name: 'Bob Ad Litem', type: 'Attorney ad Litem', for: 'John Smith' },
        ],
      }
    },
  }
}
