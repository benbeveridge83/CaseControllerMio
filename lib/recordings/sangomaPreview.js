// Owner-only read-only preview. No import, audio retrieval or AI processing.
// Real credentials and route configuration must be server-side, never public.
import { createSangomaCdrClient, groupSangomaLegs } from './sangomaCdr.js'
import { isIsolatedRecordingsPreview } from './previewIsolation.js'
import { assertRecordingsActionScope } from './sangomaAccessGate.js'
const keys = ['SANGOMA_TOKEN_URL','SANGOMA_GRAPHQL_URL','SANGOMA_CLIENT_ID','SANGOMA_CLIENT_SECRET','SANGOMA_ROUTE_CONFIG']
const failure = (code, message, statusCode=503) => Object.assign(new Error(message), {code,statusCode})
export function sangomaPreviewStatus(env = process.env) {
  const enabled = isIsolatedRecordingsPreview(env) && env.SANGOMA_PREVIEW_ENABLED === '1'
  const configured = keys.every(k => typeof env[k] === 'string' && env[k].trim())
  return {enabled, configured, callLogs: enabled && configured ? 'ready_to_test' : 'not_connected',
    audio: 'not_connected', voicemail: 'not_connected', imports: 'disabled'}
}
export async function readSangomaPreview({scope, date, env=process.env, fetchImpl=globalThis.fetch} = {}) {
  assertRecordingsActionScope('sangoma_preview', scope)
  const status = sangomaPreviewStatus(env)
  if (!status.enabled || !status.configured) throw failure('SANGOMA_DISABLED','Sangoma preview is not configured or enabled.')
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10) !== date)
    throw failure('SANGOMA_RANGE','Choose a valid call date.',400)
  let cfg
  try { cfg=JSON.parse(env.SANGOMA_ROUTE_CONFIG) } catch { throw failure('SANGOMA_CONFIG','Invalid PBX route configuration.') }
  if (!cfg || typeof cfg !== 'object' || !cfg.sharedDid || !cfg.ringGroups || !cfg.mailboxes)
    throw failure('SANGOMA_CONFIG','PBX route configuration is incomplete.')
  try {
    const client = createSangomaCdrClient({tokenUrl:env.SANGOMA_TOKEN_URL, graphqlUrl:env.SANGOMA_GRAPHQL_URL,
      clientId:env.SANGOMA_CLIENT_ID,clientSecret:env.SANGOMA_CLIENT_SECRET,fetchImpl,maxPages:5,timeoutMs:5000})
    // Query only one closed provider-local date; exact vendor date-bound behavior
    // still needs appliance verification. Filter returned rows to that date.
    const nextDate = new Date(Date.parse(date)+86400000).toISOString().slice(0,10)
    const rows=await client.fetchCdrs({startDate:date,endDate:nextDate})
    const groups=groupSangomaLegs(rows,cfg)
    const times=new Map()
    for (const r of rows) {
      const time=String(r.calldate||'')
      if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(time)) continue
      const normalized=time.replace('T',' ')
      if (!times.has(r.linkedid)||times.get(r.linkedid)>normalized) times.set(r.linkedid,normalized)
    }
    // No raw CDRs, caller IDs, file paths, or provider IDs in the diagnostic.
    // Confirm route/context and day boundaries before returning real call rows.
    const stats={family_law:0,personal_injury:0,unclassified:0,voicemailReached:0,noAnswer:0,recordingReferenced:0}
    const selected=groups.filter(g=>times.get(g.linkedId)?.startsWith(date+' '))
    for (const g of selected) {
      stats[g.department||'unclassified']++
      if (g.outcome==='voicemail_reached') stats.voicemailReached++
      if (g.outcome==='no_answer') stats.noAnswer++
      if (g.recordingExists) stats.recordingReferenced++
    }
    return {date,calls: selected.length,unverifiedDateCalls:groups.filter(g=>!times.has(g.linkedId)).length,stats,
      note:'Diagnostic only. Recording references do not prove playback; voicemail reached does not prove a message was left. No data saved.'}
  } catch (e) {
    throw failure(e.code || 'SANGOMA_TEST_FAILED', 'Sangoma call-log test failed. Check the server configuration and PBX API permissions.',502)
  }
}
