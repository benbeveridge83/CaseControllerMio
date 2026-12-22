// Recordings mount: injects the Recordings Inbox page, sidebar nav, route, and a
// per-matter "Recordings" tab into the main app. Mirrors the V331 email-dashboard
// mount (lazy-loaded component + textual anchors). Heavy components are
// lazy-loaded so the main bundle stays small.

function replaceOnce(code, anchor, replacement, label) {
  const count = code.split(anchor).length - 1
  if (count !== 1) throw new Error(`Recordings mount anchor changed (${count}x): ${label}`)
  return code.replace(anchor, () => replacement)
}

export function applyRecordingsMount(source) {
  if (source.includes('const MioRecordingsInbox =')) throw new Error('Recordings already mounted')
  let code = "import { lazy as recLazy, Suspense as RecSuspense } from 'react'\nconst MioRecordingsInbox = recLazy(() => import('./recordings/RecordingsInbox.jsx'))\nconst MioMatterRecordings = recLazy(() => import('./recordings/MatterRecordings.jsx'))\n" + source

  // Page registration.
  const registration = "  { value: 'discovery', label: 'Discovery' },"
  code = replaceOnce(code, registration, `${registration}\n  { value: 'recordings', label: 'Recordings' },`, 'page registration')

  // Sidebar navigation.
  const navigation = "        {canOpenPage('documents') && ("
  code = replaceOnce(code, navigation, `        {canOpenPage('recordings') && isFirmStaffMember() && (\n          <a href="#recordings" onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); setPage('recordings') }} aria-current={page === 'recordings' ? 'page' : undefined} style={{ display: 'block', marginBottom: 10, fontWeight: page === 'recordings' ? 900 : undefined, color: page === 'recordings' ? '#17675e' : undefined }}>\n            Recordings\n          </a>\n        )}\n\n${navigation}`, 'sidebar')

  // Route.
  const route = "        {page === 'discovery' && canOpenPage('discovery') && ("
  code = replaceOnce(code, route, `        {page === 'recordings' && canOpenPage('recordings') && isFirmStaffMember() && (\n          <RecSuspense fallback={<p>Loading Recordings…</p>}>\n            <MioRecordingsInbox key={session.user.id} userId={session.user.id} />\n          </RecSuspense>\n        )}\n\n${route}`, 'route')

  // Matter dashboard: add a "Recordings" tab button after "Paralegal Activity".
  const tabAnchor = "                  <button\n                    type=\"button\"\n                    onClick={() => setClientDashboardTab('paralegal_activity')}\n                    style={{ padding: '8px 14px', border: '1px solid #c8d0d8', borderLeft: 0, background: clientDashboardTab === 'paralegal_activity' ? '#2f6584' : 'white', color: clientDashboardTab === 'paralegal_activity' ? 'white' : '#1f2d3d', fontWeight: clientDashboardTab === 'paralegal_activity' ? 'bold' : 'normal' }}\n                  >\n                    Paralegal Activity\n                  </button>"
  const tabButton = "                  <button\n                    type=\"button\"\n                    onClick={() => setClientDashboardTab('recordings')}\n                    style={{ padding: '8px 14px', border: '1px solid #c8d0d8', borderLeft: 0, background: clientDashboardTab === 'recordings' ? '#2f6584' : 'white', color: clientDashboardTab === 'recordings' ? 'white' : '#1f2d3d', fontWeight: clientDashboardTab === 'recordings' ? 'bold' : 'normal' }}\n                  >\n                    Recordings\n                  </button>"
  code = replaceOnce(code, tabAnchor, `${tabAnchor}\n${tabButton}`, 'matter tab button')

  // Matter dashboard: render the recordings tab content.
  const contentAnchor = "{clientDashboardTab === 'paralegal_activity' && <MatterParalegalActivity matterId={selectedTemplateMatter().id} />}"
  code = replaceOnce(code, contentAnchor, `${contentAnchor}\n\n                {clientDashboardTab === 'recordings' && <MioMatterRecordings matterId={selectedTemplateMatter().id} userId={session?.user?.id} />}`, 'matter content')

  return code
}

export default function recordingsMount() {
  return {
    name: 'mio-recordings-mount',
    enforce: 'pre',
    transform(source, id) {
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith('/src/App.jsx')) return null
      return { code: applyRecordingsMount(source), map: null }
    },
  }
}
