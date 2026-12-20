function insert(source, anchor, addition, before = false) {
  if (source.split(anchor).length !== 2) {
    throw new Error('Document e-signatures mount could not find its ' + anchor.trim() + ' anchor.')
  }
  return source.replace(anchor, () => before ? addition + '\n' + anchor : anchor + '\n' + addition)
}

export function applyDocumentSignaturesMount(source) {
  let app = insert(source, "import { pdfTextItemsToLines } from './partyScan/pdfText.js'",
    "import MioSignatureWorkspace from './signatures/SignatureWorkspace.jsx'\n" +
    "import SignatureWorkspaceBoundary from './signatures/SignatureWorkspaceBoundary.jsx'")
  app = insert(app, "  { value: 'documents', label: 'Documents' },",
    "  { value: 'e_signatures', label: 'E-signatures' },")
  app = insert(app, '  function renderClientDashboardFeeAgreement(matter) {', `
  function renderMioSignatures(matter) {
    const reload = () => {
      const hash = matter ? matterDashboardUrl(matter) + '?tab=e_signatures' : '#e_signatures'
      window.history.replaceState(null, '', hash)
      window.location.reload()
    }
    return <SignatureWorkspaceBoundary key={matter?.id || 'all'} onReload={reload}>
      <MioSignatureWorkspace matter={matter} matters={matters} partiesByMatter={litigationPartiesIndex} staffEmail={session?.user?.email} />
    </SignatureWorkspaceBoundary>
  }
`, true)
  app = insert(app, "        {canOpenPage('onedrive_files') && (", `        {isFirmStaffMember() && canOpenPage('e_signatures') && (
          <a href="#e_signatures" onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return
            event.preventDefault()
            setPage('e_signatures')
          }} style={{ display: 'block', marginBottom: 10, fontWeight: page === 'e_signatures' ? 900 : undefined }}>
            E-signatures
          </a>
        )}`, true)
  app = insert(app, `                    Fee agreement
                  </button>`, `                  {isFirmStaffMember() && canOpenPage('e_signatures') && (
                    <button type="button" onClick={() => setClientDashboardTab('e_signatures')}
                      style={{ padding: '8px 14px', border: '1px solid #c8d0d8', borderLeft: 0, background: clientDashboardTab === 'e_signatures' ? '#2f6584' : 'white', color: clientDashboardTab === 'e_signatures' ? 'white' : '#1f2d3d', fontWeight: clientDashboardTab === 'e_signatures' ? 'bold' : 'normal' }}>
                      E-signatures
                    </button>
                  )}`)
  app = insert(app, "                {clientDashboardTab === 'fee_agreement' && renderClientDashboardFeeAgreement(selectedTemplateMatter())}",
    "                {clientDashboardTab === 'e_signatures' && isFirmStaffMember() && canOpenPage('e_signatures') && renderMioSignatures(selectedTemplateMatter())}")
  return insert(app, "        {page === 'documents' && canOpenPage('documents') && (",
    "        {page === 'e_signatures' && isFirmStaffMember() && canOpenPage('e_signatures') && renderMioSignatures()}", true)
}

export default function documentSignaturesMount() {
  return {
    name: 'mio-document-signatures',
    enforce: 'pre',
    transform(source, id) {
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith('/src/App.jsx')) return null
      return { code: applyDocumentSignaturesMount(source), map: null }
    },
  }
}
