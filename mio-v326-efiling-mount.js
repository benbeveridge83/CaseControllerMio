// V326: mount the mock-only e-filing panel into the matter page.
//
// This transform wires MioEfilingPanel into the matter dashboard's Filings tab,
// behind the EFILING_ENABLED flag, using the mock provider and the in-memory
// repository from the runtime. Tyler is never constructed or called, and Stage /
// Production submission stay disabled by mioEfilingFlags.js.

const IMPORT_ANCHOR = "import MioAgentPanel from './MioAgentPanel.jsx'"

const IMPORTS = `import MioAgentPanel from './MioAgentPanel.jsx'
import MioEfilingPanel from './efiling/MioEfilingPanel.jsx'
import MioEfilingHistoryDashboard from './efiling/MioEfilingHistoryDashboard.jsx'
import MioEfilingStageConnect from './efiling/MioEfilingStageConnect.jsx'
import { createEfilingRuntime, efilingFilerFromTeamMember, efilingMatterDocuments } from './efiling/mioEfilingRuntime.js'
import { supabase as mioEfilingSupabase } from './supabaseClient.js'
import { createSupabaseEfilingRepository } from './efiling/mioEfilingRepository.js'

// V326: mock-only e-filing runtime. Provider and repository are created once and
// shared across the matter dashboard. Stage and Production submission remain
// disabled until TYLER_EFM_STAGE_ENABLED / TYLER_EFM_PRODUCTION_ENABLED and their
// credentials are configured (see src/efiling/mioEfilingFlags.js).
const mioEfilingRuntime = createEfilingRuntime({
  flags: {
    EFILING_ENABLED: import.meta.env.VITE_EFILING_ENABLED,
    TYLER_EFM_STAGE_ENABLED: import.meta.env.VITE_TYLER_EFM_STAGE_ENABLED,
    TYLER_EFM_PRODUCTION_ENABLED: import.meta.env.VITE_TYLER_EFM_PRODUCTION_ENABLED,
  },
})
// Read-only Tyler ledger; mock drafts remain isolated in memory.
const mioEfilingHistoryRepository = createSupabaseEfilingRepository(mioEfilingSupabase)`

const FILINGS_ANCHOR = `{clientDashboardTab === 'filings' && renderMatterFilingsPanel(selectedTemplateMatter())}`

const EFILING_MOUNT = `{clientDashboardTab === 'filings' && mioEfilingRuntime.enabled && (
  <MioEfilingPanel
    key={selectedTemplateMatter().id}
    matter={selectedTemplateMatter()}
    documents={efilingMatterDocuments(documents, selectedTemplateMatter().id)}
    filer={efilingFilerFromTeamMember(currentTeamMember)}
    settings={mioEfilingRuntime.settings}
    flags={mioEfilingRuntime.flags}
    provider={mioEfilingRuntime.provider}
    repository={mioEfilingRuntime.repository}
    historyRepository={mioEfilingHistoryRepository}
    ownerId={session?.user?.id || ''}
  />
)}
{clientDashboardTab === 'filings' && renderMatterFilingsPanel(selectedTemplateMatter())}`

const PAGE_REG_ANCHOR = `  { value: 'efile', label: 'eFile' },`

const PAGE_REG = `  { value: 'efile', label: 'eFile' },
  { value: 'efiling_history', label: 'E-Filing History' },`

const SIDEBAR_ANCHOR = `        {canOpenPage('efile') && <a href="#efile" onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); setPage('efile') }} style={{ display: 'block', marginBottom: 10 }}>eFile</a>}`

const SIDEBAR = `        {canOpenPage('efile') && <a href="#efile" onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); setPage('efile') }} style={{ display: 'block', marginBottom: 10 }}>eFile</a>}
        {canOpenPage('efiling_history') && isFirmStaffMember() && <a href="#efiling_history" onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); setPage('efiling_history') }} style={{ display: 'block', marginBottom: 10, fontWeight: page === 'efiling_history' ? 900 : undefined, color: page === 'efiling_history' ? '#1d4ed8' : undefined }}>E-Filing History</a>}`

const ROUTE_ANCHOR = `{page === 'efile' && canOpenPage('efile') && renderMioEfileAgentPage()}`

const ROUTE = `{page === 'efiling_history' && canOpenPage('efiling_history') && isFirmStaffMember() && (
  <>
    <MioEfilingStageConnect accessToken={session?.access_token || ''} firmStaff={isFirmStaffMember()} />
    <MioEfilingHistoryDashboard provider={mioEfilingRuntime.provider} matters={matters} ownerId={session?.user?.id || ''} />
  </>
)}
{page === 'efile' && canOpenPage('efile') && renderMioEfileAgentPage()}`


function once(code, from, to, label) {
  const parts = code.split(from)
  if (parts.length !== 2) throw Error(`V326 ${label || 'anchor'} count=${parts.length}: source anchor not unique or missing`)
  return code.replace(from, () => to)
}

export function applyEfilingMount(source = '') {
  let code = String(source || '')
  if (code.includes('mioEfilingRuntime')) throw Error('V326 e-filing mount transform ran twice')
  code = once(code, IMPORT_ANCHOR, IMPORTS, 'e-filing imports')
  code = once(code, FILINGS_ANCHOR, EFILING_MOUNT, 'e-filing filings mount')
  code = once(code, PAGE_REG_ANCHOR, PAGE_REG, 'e-filing history page registration')
  code = once(code, SIDEBAR_ANCHOR, SIDEBAR, 'e-filing history sidebar link')
  code = once(code, ROUTE_ANCHOR, ROUTE, 'e-filing history route')
  return code
}

export default function mioV326EfilingMount() {
  return {
    name: 'mio-v326-efiling-mount',
    enforce: 'pre',
    transform(source, id) {
      const path = id.split('?')[0].replaceAll('\\', '/')
      if (!path.endsWith('/src/App.jsx')) return null
      return { code: applyEfilingMount(source), map: null }
    },
  }
}
