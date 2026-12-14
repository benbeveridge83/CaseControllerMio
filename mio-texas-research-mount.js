function replaceOnce(code, anchor, replacement) {
  if (code.split(anchor).length !== 2) throw new Error('Texas Case Research mount requires a unique anchor: ' + anchor)
  return code.replace(anchor, () => replacement)
}

export function mountTexasResearch(source) {
  const panelImport = "import ParalegalPanel from './paralegal/ParalegalPanel.jsx'"
  let code = replaceOnce(source, panelImport,
    panelImport + "\nimport TexasResearchHistory from './paralegal/TexasResearchHistory.jsx'")
  code = replaceOnce(code, '<ParalegalPanel getSnapshot={needToSetParalegalSnapshot} />',
    '<ParalegalPanel key={session?.user?.id} getSnapshot={needToSetParalegalSnapshot} matters={matters} />')
  const draftTab = /\s+<button\s+type="button"\s+onClick=\{\(\) => setClientDashboardTab\('drafting'\)\}/
  const anchor = code.match(draftTab)?.[0]
  if (!anchor) throw new Error('Texas Case Research could not find the matter dashboard drafting tab')
  code = replaceOnce(code, anchor, `
                  {isFirmStaffMember() && <button type="button" aria-pressed={clientDashboardTab === 'research'}
                    onClick={() => setClientDashboardTab('research')}
                    style={{ padding: '8px 14px', border: '1px solid #c8d0d8', borderLeft: 0, background: clientDashboardTab === 'research' ? '#2f6584' : 'white', color: clientDashboardTab === 'research' ? 'white' : '#1f2d3d' }}>
                    Research
                  </button>}
` + anchor)
  const draftPanel = "{clientDashboardTab === 'drafting' && ("
  return replaceOnce(code, draftPanel, `{clientDashboardTab === 'research' && isFirmStaffMember() && (
                  <TexasResearchHistory key={JSON.stringify([session?.user?.id, selectedTemplateMatter().id])} matterId={selectedTemplateMatter().id} />
                )}
                ` + draftPanel)
}

export default function texasResearchMount() {
  return {
    name:'mio-texas-research-mount',
    enforce:'pre',
    transform(source, id) {
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith('/src/App.jsx')) return null
      return mountTexasResearch(source)
    }
  }
}
