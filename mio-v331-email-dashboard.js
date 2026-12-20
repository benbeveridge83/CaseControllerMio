import fs from 'node:fs'
const emailSharedBridge = fs.readFileSync(new URL('./src/email/sharedBridge.inc', import.meta.url), 'utf8')
const emailArchiveBridge = fs.readFileSync(new URL('./src/email/archiveBridge.inc', import.meta.url), 'utf8')
const emailBillingBridge = fs.readFileSync(new URL('./src/email/billingBridge.inc', import.meta.url), 'utf8')
// V331: mount the email dashboard into the main app.
//
// Adds an "Email Dashboard" page with Settings / Orders / General / By Matter
// views. The heavy component is lazy-loaded so the main bundle stays small.

function replaceOnce(code, anchor, replacement, label) {
  if (code.split(anchor).length !== 2) throw new Error(`Email dashboard mount anchor changed: ${label}`)
  return code.replace(anchor, () => replacement)
}

export function applyEmailDashboardMount(source) {
  if (source.includes('const MioEmailDashboard =')) throw new Error('Email dashboard already mounted')
  let code = "import { sharedSenderOptions as mioSharedSenderOptions } from './email/assignmentModel.js'\nimport { loadSignatures as mioLoadEmailSignatures } from './email/signatureClient.js'\nimport { messageWithSignature as mioMessageWithSignature, SIGNATURE_ACCOUNTS as mioSignatureAccounts } from '../lib/email/signatureModel.js'\nimport MioEmailSignatureSettings from './email/EmailSignatureSettings.jsx'\nimport { createArchiveService as mioCreateEmailArchiveService } from './email/archiveService.js'\nimport { matterRootFromEfile as mioEmailMatterRoot } from './email/archiveModel.js'\nimport { isOpenEmailMatter as mioEmailOpenMatter } from '../lib/email/matching.js'\nimport { lazy as emailLazy, Suspense as EmailSuspense } from 'react'\nconst MioEmailDashboard = emailLazy(() => import('./email/EmailDashboard.jsx'))\n" + source
  code = replaceOnce(code, '  function openBillingWindow(context = {}) {', emailBillingBridge + emailArchiveBridge + emailSharedBridge + '  function openBillingWindow(context = {}) {', 'email billing bridge')
  const registration = "  { value: 'discovery', label: 'Discovery' },"
  code = replaceOnce(code, registration, `${registration}\n  { value: 'email', label: 'Email Dashboard' },`, 'page registration')
  const navigation = "        {canOpenPage('documents') && ("
  code = replaceOnce(code, navigation, `        {canOpenPage('email') && isFirmStaffMember() && (\n          <a href="#email" onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); setPage('email') }} aria-current={page === 'email' ? 'page' : undefined} style={{ display: 'block', marginBottom: 10, fontWeight: page === 'email' ? 900 : undefined, color: page === 'email' ? '#17675e' : undefined }}>\n            Email Dashboard\n          </a>\n        )}\n\n${navigation}`, 'sidebar')
  const page = "        {page === 'discovery' && canOpenPage('discovery') && ("
  code = replaceOnce(code, page, `        {page === 'email' && canOpenPage('email') && isFirmStaffMember() && (\n          <EmailSuspense fallback={<p>Loading Email Dashboard…</p>}>\n            <MioEmailDashboard key={session.user.id} userId={session.user.id} peopleFor={mioEmailPeopleFor} onAddCasePerson={mioEmailAddCasePerson} archiveService={mioEmailArchiveService} archiveDefaultsFor={mioEmailArchiveDefaults} onApproveBilling={mioApproveEmailBilling} billingDefaultsFor={mioEmailBillingDefaults} scanSettingText={scanServiceFilingTextForHearing} onAddTime={openBillingWindow} matterExtraInfoById={matterExtraInfoById} attorneyDirectory={attorneyDirectory} />\n          </EmailSuspense>\n        )}\n\n${page}`, 'route')
  code = replaceOnce(code, '  async function loadDocumentFileDataUrl(row = {}) {', `  async function loadDocumentFileDataUrl(row = {}) {
    if (row.source_email_archive_id && row.storage_bucket === 'mio-email-archives') {
      const { data, error } = await supabase.storage.from('mio-email-archives').download(row.storage_path)
      if (error || !data) throw new Error('Could not load this private email PDF. Sign in and retry.')
      return await blobToDataUrl(data)
    }`, 'private email PDF download')
  code = replaceOnce(code, '    const fetchOptions = { ...options }', `    const fetchOptions = { ...options }
    if (['/sendmail','/reply','/replyall','/forward'].some(ending => path.toLowerCase().split('?')[0].endsWith(ending)) && String(options.method || 'GET').toUpperCase() === 'POST') {
      fetchOptions.body = JSON.stringify(await mioEmailSendPayload(path, JSON.parse(options.body || '{}')))
    }`, 'shared signatures on browser sendMail')
  const signatureStart = code.indexOf('  function renderEmailSignatureSettings() {')
  const signatureEnd = code.indexOf('\n  function ', signatureStart + 10)
  if (signatureStart < 0 || signatureEnd < 0) throw new Error('Shared signature settings anchor changed')
  code = code.slice(0, signatureStart) + `  function renderEmailSignatureSettings() {
    return <MioEmailSignatureSettings db={supabase} userId={session?.user?.id} legacyHtml={outgoingEmailSignatureHtml} />
  }
` + code.slice(signatureEnd)
  code = replaceOnce(code, "    const signature = outgoingEmailSignatureHtml || ''", "    const signature = '' // Shared sender signature is appended by graphFetch.", 'remove legacy single-account footer')
  return code
}

export default function emailDashboardMount() {
  return {
    name: 'mio-v331-email-dashboard-mount',
    enforce: 'pre',
    transform(source, id) {
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith('/src/App.jsx')) return null
      return { code: applyEmailDashboardMount(source), map: null }
    },
  }
}
