const edits = [
  [
    "import ParalegalDashboard from './paralegal/ParalegalDashboard.jsx'",
    "import CaseSearch from './paralegal/CaseSearch.jsx'\nimport ParalegalDashboard from './paralegal/ParalegalDashboard.jsx'"
  ],
  [
    "  { value: 'paralegal', label: 'Paralegal' },",
    "  { value: 'paralegal', label: 'Paralegal' },\n  { value: 'case_search', label: 'Case Search' },"
  ],
  [
    "        {canOpenPage('orders') && (\n          <a href=",
    "        {isFirmStaffMember() && canOpenPage('case_search') && (\n          <a href=\"#case_search\" onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); setPage('case_search') }} style={{ display: 'block', marginBottom: 10, fontWeight: page === 'case_search' ? 900 : undefined, color: page === 'case_search' ? '#1d4ed8' : undefined }}>\n            Case Search\n          </a>\n        )}\n\n        {canOpenPage('orders') && (\n          <a href="
  ],
  [
    "        {page === 'paralegal' && canOpenPage('paralegal') && (",
    "        {page === 'case_search' && isFirmStaffMember() && canOpenPage('case_search') && <CaseSearch key={session?.user?.id} />}\n\n        {page === 'paralegal' && canOpenPage('paralegal') && ("
  ]
]

export function mountCaseSearch(source) {
  for (const [anchor,replacement] of edits) {
    if (!source.includes(anchor)) throw new Error("Case Search navigation anchor missing: "+anchor.slice(0,80));
    source=source.replace(anchor, replacement)
  }
  return source
}

export default function caseSearchMount() {
  return {name:"mio-case-search-mount",enforce:"pre",transform(source,id){
    if (!id.replaceAll("\\","/").endsWith("/src/App.jsx")) return null
    return {code:mountCaseSearch(source),map:null}
  }}
}
