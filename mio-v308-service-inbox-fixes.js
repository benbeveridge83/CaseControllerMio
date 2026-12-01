function once(code, from, to, label) {
  const first = code.indexOf(from)
  if (first < 0 || code.indexOf(from, first + from.length) >= 0) throw new Error('V308 integration anchor changed: ' + label)
  return code.replace(from, to)
}

export default function mioV308ServiceInboxFixes() {
  return {
    name: 'mio-v308-service-inbox-fixes',
    enforce: 'pre',
    transform(source, id) {
      const path = id.split('?')[0].replaceAll('\\', '/')
      if (!path.endsWith('/src/App.jsx')) return null
      let code = source

      // Starting an interactive Microsoft sign-in would navigate away from Mio.
      // Keep the inbox open until the user chooses Connect / Reconnect Microsoft.
      code = once(
        code,
        `          setServiceEmailScanNote('Connecting to Microsoft automatically before scanning Service Inbox...')
          await connectMicrosoftGraph()`,
        `          setServiceEmailScanNote('Connect Microsoft to scan Outlook folders.')`,
        'automatic Service Inbox sign-in'
      )

      code = once(
        code,
        "    if (serviceInboxAutoScanRef.current || !(serviceGraphConfig.clientId || '').trim()) return",
        "    if (!mioCloudHydrationDone || serviceInboxAutoScanRef.current || !(serviceGraphConfig.clientId || '').trim()) return",
        'start Service Inbox auto-scan after workspace hydration'
      )
      code = once(
        code,
        '  }, [page, serviceGraphConfig.clientId])',
        '  }, [page, serviceGraphConfig.clientId, mioCloudHydrationDone])',
        'retry Service Inbox auto-scan when hydration completes'
      )

      code = "import ServiceInboxMatterSelect from './ServiceInboxMatterSelect.jsx'\n" + code
      code = once(
        code,
        '  const [collapsedServiceInboxSections, setCollapsedServiceInboxSections] = useState({})',
        '  const [collapsedServiceInboxSections, setCollapsedServiceInboxSections] = useState({})\n  const [serviceInboxSectionPages, setServiceInboxSectionPages] = useState({})',
        'Service Inbox page state'
      )
      code = once(
        code,
        `            <select value={row.suggested_matter_id || ''} onChange={(e) => updateServiceEmailRowMatter(row.id, e.target.value)} style={{ width: '100%' }}>
              <option value="">Needs matter match</option>
              {matters.map((matter) => <option key={matter.id} value={matter.id}>{formatMatterOption(matter)}</option>)}
            </select>`,
        `            <ServiceInboxMatterSelect matters={matters} value={row.suggested_matter_id || ''} formatMatter={formatMatterOption} onChange={value => updateServiceEmailRowMatter(row.id, value)} />`,
        'load matter options on focus'
      )
      code = once(
        code,
        '    const collapsed = collapsedServiceInboxSections[title]',
        `    const collapsed = collapsedServiceInboxSections[title]
    const pageSize = 25
    const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
    const pageIndex = Math.min(serviceInboxSectionPages[title] || 0, pageCount - 1)
    const displayedRows = rows.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize)
    const changeSectionPage = index => setServiceInboxSectionPages(current => ({ ...current, [title]: index }))`,
        'Service Inbox section paging'
      )
      code = once(
        code,
        '{rows.map((row) => renderServiceEmailRow(row))}',
        '{displayedRows.map((row) => renderServiceEmailRow(row))}',
        'render one page of the service queue'
      )
      code = once(
        code,
        `<span style={{ color: '#64748b' }}>{rows.length} email(s)</span>`,
        `<div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#64748b' }}>
            {!collapsed && pageCount > 1 && <>
              <button type="button" disabled={pageIndex === 0} onClick={() => changeSectionPage(pageIndex - 1)} aria-label={title + ' previous page'}>Previous</button>
              <span aria-live="polite">Page {pageIndex + 1} of {pageCount}</span>
              <button type="button" disabled={pageIndex >= pageCount - 1} onClick={() => changeSectionPage(pageIndex + 1)} aria-label={title + ' next page'}>Next</button>
            </>}
            <span>{rows.length} email(s)</span>
          </div>`,
        'Service Inbox page controls'
      )
      code = code.replace('Check to mark all visible emails in this section as','Check to mark all emails in this section that match the current filters as')

      code = "import { prepareServiceReviewRows } from './mioServiceReviewPreparation.js'\n" + code
      code = once(
        code,
        '  const [showAcceptedExtractionWindow, setShowAcceptedExtractionWindow] = useState(false)',
        `  const [showAcceptedExtractionWindow, setShowAcceptedExtractionWindow] = useState(false)
  const [serviceReviewPreparing, setServiceReviewPreparing] = useState(false)
  const serviceReviewPreparationRef = useRef(0)
  useEffect(() => {
    if (page === 'service_inbox') return
    serviceReviewPreparationRef.current++
    if (serviceReviewPreparing) {
      setServiceReviewPreparing(false)
      setShowAcceptedExtractionWindow(false)
    }
  }, [page, serviceReviewPreparing])`,
        'review window preparation state'
      )
      code = once(
        code,
        `  function hydrateServiceReviewRow(row = {}) {
    const inferredMatterId = row.suggested_matter_id || inferServiceEmailMatter({ subject: row.subject || '', bodyPreview: row.body_preview || row.bodyPreview || '', body: { content: row.extracted_text || row.pdf_text || '' } })
    const workingTags = normalizeServiceFilingTags(filingTagsRef.current)`,
        `  function hydrateServiceReviewRow(row = {}, workingTags = normalizeServiceFilingTags(filingTagsRef.current)) {
    const inferredMatterId = row.suggested_matter_id || inferServiceEmailMatter({ subject: row.subject || '', bodyPreview: row.body_preview || row.bodyPreview || '', body: { content: row.extracted_text || row.pdf_text || '' } })`,
        'reuse the same tag library during preparation'
      )
      code = once(
        code,
        "  function openAcceptedExtractionReview(actionGroup = 'accepted') {",
        "  async function openAcceptedExtractionReview(actionGroup = 'accepted') {",
        'prepare review rows asynchronously'
      )
      code = once(
        code,
        `    const hydratedById = new Map(rows.map((row) => [row.id, hydrateServiceReviewRow(row)]))
    setServiceEmailRows((current) => current.map((row) => hydratedById.get(row.id) || row))
    setServiceInboxPhase(normalized)
    setShowAcceptedExtractionWindow(true)
    setShowSavedFilingReviewRows(false)
    setSelectedFilingReviewRowId(rows[0]?.id || '')
    setSelectedPdfPreviewName(rows[0]?.suggested_document_name || rows[0]?.subject || '')
    if (rows[0]) previewNoticeServiceRow(rows[0])`,
        `    const request = ++serviceReviewPreparationRef.current
    const isCurrent = () => serviceReviewPreparationRef.current === request
    setServiceInboxPhase(normalized)
    setServiceReviewPreparing(true)
    setShowAcceptedExtractionWindow(true)
    setShowSavedFilingReviewRows(false)
    setSelectedFilingReviewRowId(rows[0].id)
    setSelectedPdfPreviewName(rows[0].suggested_document_name || rows[0].subject || '')
    setSelectedPdfPreviewUrl('')
    try {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      if (!isCurrent()) return
      const workingTags = normalizeServiceFilingTags(filingTagsRef.current)
      const prepared = await prepareServiceReviewRows(rows, row => hydrateServiceReviewRow(row, workingTags), isCurrent)
      if (!prepared || !isCurrent()) return
      setServiceEmailRows(current => current.map(row => {
        const item = prepared.get(row.id)
        return item?.source === row ? item.result : row
      }))
      setServiceReviewPreparing(false)
      if (isCurrent()) void previewNoticeServiceRow(rows[0])
    } catch (error) {
      if (!isCurrent()) return
      setServiceReviewPreparing(false)
      setShowAcceptedExtractionWindow(false)
      setServiceEmailScanNote('Could not prepare the review window: ' + (error.message || error))
    }`,
        'paint the review window before preparing the queue'
      )
      code = once(
        code,
        '  function renderAcceptedExtractionWindow() {',
        `  function renderAcceptedExtractionWindow() {
    if (serviceReviewPreparing) return <Modal title={serviceInboxPhase === 'notification_service' ? 'Notification of Service review' : 'Accepted e-filed document review'} wide onClose={() => {
      serviceReviewPreparationRef.current++
      setServiceReviewPreparing(false)
      setShowAcceptedExtractionWindow(false)
    }}><p role="status">Preparing emails for review…</p></Modal>`,
        'show review progress immediately'
      )

      // Tyler's ViewServiceDocuments.aspx endpoint is a link endpoint, not a PDF filename.
      // Reject it before it can be persisted as ViewServiceDocuments.aspx.pdf.
      code = once(
        code,
        "if (/tylerhost(?:\\.net)?|efilingmail|viewdocuments(?:\\.aspx)?|content\\.tylerhost/i.test(lower)) return true",
        "if (/tylerhost(?:\\.net)?|efilingmail|view(?:service)?documents(?:\\.aspx)?|content\\.tylerhost/i.test(lower)) return true",
        'generic Tyler service filename rejection'
      )

      // Restore legacy filename fields populated by older Service Inbox versions.
      code = once(
        code,
        "const rowCandidate = verifiedServicePdfFileName(row.extracted_pdf_name || row.efile_actual_file_name || '')",
        "const rowCandidate = verifiedServicePdfFileName(row.extracted_pdf_name || row.efile_actual_file_name || row.actual_file_name || row.selected_file_name || row.efiling_filename || row.file_name || '')",
        'legacy service filename candidates'
      )
      code = once(
        code,
        "const rowSource = String(row.extracted_pdf_name_source || row.efile_file_name_source || '').toLowerCase()",
        "const rowSource = String(row.extracted_pdf_name_source || row.efile_file_name_source || row.file_name_source || '').toLowerCase()",
        'legacy service filename source'
      )
      code = once(
        code,
        "return verifiedServicePdfFileName(file.name || '') || verifiedServicePdfFileName(row.extracted_pdf_name || '')",
        "return verifiedServicePdfFileName(file.name || '') || verifiedServicePdfFileName(row.extracted_pdf_name || row.efile_actual_file_name || row.actual_file_name || row.selected_file_name || row.efiling_filename || row.file_name || '')",
        'local service filename fallback'
      )

      // Calendar/setting review is advisory for Bill + save. Earlier Vite transforms may have
      // already rewritten the surrounding button markup, so remove only the actual gate rather
      // than depending on the full JSX attribute string.
      code = code.replaceAll(' || (isNotice && serviceHearingNeedsAttention(active))', '')
      code = code.replaceAll('disabled={serviceGraphBusy || hearingAttention}', 'disabled={serviceGraphBusy}')
      code = code.replaceAll("title={hearingAttention ? 'Review the red hearing alert first.' : ''}", "title={hearingAttention ? 'Calendar review can remain pending; Bill and save will still process this filing.' : ''}")
      code = code.replaceAll('opacity: hearingAttention ? .45 : 1', 'opacity: 1')
      code = code.replaceAll('opacity: isNotice && active && serviceHearingNeedsAttention(active) ? .45 : 1', 'opacity: 1')
      code = code.replaceAll("'Resolve the red hearing/calendar alert before saving and moving this email.'", "'Calendar review can remain pending; Bill and save will still process this filing.'")

      // Do not let a blocking alert consume Chrome's transient user activation before a file
      // picker. This is deliberately optional because an earlier transform may already have
      // rewritten the same message by the time V308 runs.
      code = code.replace(
        "window.alert(`Case Controller could not verify the original filename from the eFile link",
        "setServiceEmailScanNote(`Case Controller could not verify the original filename from the eFile link"
      )

      // Improve the final failure text when that exact legacy wording is still present. This is
      // also optional because other transforms may already have modernized it.
      code = code.replace(
        "throw new Error('The PDF was not selected or loaded. Open/download the eFile PDF if needed, click Bill and save again, and choose that PDF when Chrome asks. No file was saved, billed, or moved.')",
        "throw new Error('Mio could not load the eFile PDF. Nothing was saved, billed, or moved. Open/download the PDF once from the filing link, then click Bill and save again; if Mio cannot fetch it automatically, select the downloaded PDF from Downloads.')"
      )

      return { code, map: null }
    }
  }
}
