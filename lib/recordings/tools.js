// Recordings tools for the AI Paralegal agent.
//
// These let the agent search and cite matter-scoped transcripts. They only ever
// return attributable snippets with timestamps, distinguish a generated summary
// from the speaker's words, and refuse to answer as though transcription were
// definitive. Implementation is injected via ctx so the tools stay unit-testable
// and never reach a database directly.

export const RECORDINGS_TOOL_SCHEMAS = Object.freeze([
  {
    type: 'function',
    function: {
      name: 'recordings_search',
      description: 'Search confirmed, matter-scoped recording transcripts for a matter. Returns attributable snippets with recording id, segment timestamps, and source. Pending/dismissed recordings are never returned.',
      parameters: {
        type: 'object',
        properties: {
          matterId: { type: 'string', description: 'Matter id to search recordings for' },
          query: { type: 'string', description: 'Search text' },
        },
        required: ['matterId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recordings_get',
      description: 'Read one confirmed recording for a matter: metadata, summary, and transcript. The summary is machine-generated and distinct from speaker words.',
      parameters: {
        type: 'object',
        properties: {
          recordingId: { type: 'string', description: 'Recording id' },
          matterId: { type: 'string', description: 'Matter id the recording belongs to' },
        },
        required: ['recordingId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recordings_segments',
      description: 'List timestamped transcript segments for a confirmed recording so answers can cite specific times.',
      parameters: {
        type: 'object',
        properties: {
          recordingId: { type: 'string' },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
        },
        required: ['recordingId'],
        additionalProperties: false,
      },
    },
  },
])

export async function dispatchRecordingTool(name, args, ctx) {
  switch (name) {
    case 'recordings_search': return ctx.searchRecordings(args || {})
    case 'recordings_get': return ctx.getRecording(args?.recordingId, args || {})
    case 'recordings_segments': return ctx.listRecordingSegments(args?.recordingId, args || {})
    default:
      throw Object.assign(new Error(`Unknown recordings tool: ${name}`), { code: 'UNKNOWN_TOOL' })
  }
}
