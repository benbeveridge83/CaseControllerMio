import { useEffect, useMemo, useState } from 'react'
import { autoFillEfilingDraft } from './mioEfilingAutoFill.js'
import { validateEfilingDraft } from './mioEfilingValidation.js'
import { assessSubmitReadiness, assertEfilingSubmissionAllowed } from './mioEfilingFlags.js'
import { EFILING_MODES, filingModeLabel, isServiceMode } from './mioEfilingModel.js'
import { mergeEfilingProfile, profileToDraftOverrides, draftToMatterProfilePatch, draftToFirmDefaultsPatch, efilingProfileExceptions, matterParties, isPlaceholderTylerIdentifier, EFILING_DOCUMENT_CLASSIFICATIONS } from './mioEfilingProfile.js'
import MioEfilingStatusHistory from './MioEfilingStatusHistory.jsx'
import MioEfilingHistoryDashboard from './MioEfilingHistoryDashboard.jsx'
import './mioEfiling.css'

function findDocument(documents, documentId) {
  return (documents || []).find((document) => String(document.id || document.documentId) === String(documentId)) || null
}

export default function MioEfilingPanel({
  matter = {},
  documents = [],
  filer = {},
  settings = {},
  flags = {},
  provider = null,
  repository = null,
  historyRepository = null,
  profileRepository = null,
  ownerId = '',
  onSaved = null,
}) {
  const safeDocuments = useMemo(() => (Array.isArray(documents) ? documents : []), [documents])
  const [draft, setDraft] = useState(() => autoFillEfilingDraft({ matter, filer, settings }))
  const [validation, setValidation] = useState(() => validateEfilingDraft(autoFillEfilingDraft({ matter, filer, settings }), matter, null))
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [filingCodes, setFilingCodes] = useState([])
  const [courts, setCourts] = useState([])
  const [serviceInfo, setServiceInfo] = useState({ contacts: [] })
  const [paymentAccounts, setPaymentAccounts] = useState([])
  const [feeResult, setFeeResult] = useState(null)
  const [savedDrafts, setSavedDrafts] = useState([])
  const [matterProfile, setMatterProfile] = useState(null)
  const [firmDefaults, setFirmDefaults] = useState(null)
  const [profileExceptions, setProfileExceptions] = useState([])
  const [firmEditorOpen, setFirmEditorOpen] = useState(false)

  const readiness = useMemo(() => assessSubmitReadiness(flags, settings), [flags, settings])
  const selectedDocument = useMemo(() => findDocument(safeDocuments, draft.documentId), [safeDocuments, draft.documentId])
  const parties = useMemo(() => matterParties(matter), [matter])

  function rebuildDraft(document) {
    setDraft((current) => {
      const next = autoFillEfilingDraft({ matter, document, filer, settings })
      if (current && current.id) {
        next.id = current.id
        next.filingMode = current.filingMode
        next.filingCode = current.filingCode
        next.filingCodeId = current.filingCodeId
        next.filingDescription = current.filingDescription || next.filingDescription
        next.paymentAccountId = current.paymentAccountId
        next.paymentAccountLabel = current.paymentAccountLabel
        next.target = current.target
        next.feeWaiver = current.feeWaiver
        next.initialFiling = current.initialFiling
        next.documentSecurity = current.documentSecurity
        next.serviceContacts = current.serviceContacts && current.serviceContacts.length ? current.serviceContacts : next.serviceContacts
      }
      return next
    })
  }

  function patchDraft(patch) {
    setDraft((current) => ({ ...current, ...patch, updatedAt: new Date().toISOString() }))
  }

  useEffect(() => {
    if (provider?.mode !== 'mock') return
    let cancelled = false
    Promise.allSettled([
      provider.getCourts(settings.jurisdictionState || 'TX'),
      provider.getFilingCodes(draft.courtLocationId, draft.caseType),
      provider.getServiceInformation(draft.caseId),
      provider.getPaymentAccounts(''),
    ]).then(([courtsResult, codesResult, serviceResult, accountsResult]) => {
      if (cancelled) return
      if (courtsResult.status === 'fulfilled') setCourts(courtsResult.value)
      if (codesResult.status === 'fulfilled') setFilingCodes(codesResult.value)
      if (serviceResult.status === 'fulfilled') setServiceInfo(serviceResult.value)
      if (accountsResult.status === 'fulfilled') setPaymentAccounts(accountsResult.value)
    })
    return () => { cancelled = true }
  }, [provider, settings.jurisdictionState, draft.courtLocationId, draft.caseType, draft.caseId])

  useEffect(() => {
    if (!repository || !ownerId || !matter.id) return
    let cancelled = false
    repository.listDrafts(ownerId, matter.id).then((rows) => {
      if (!cancelled) setSavedDrafts(Array.isArray(rows) ? rows : [])
    }).catch(() => {
      if (!cancelled) setSavedDrafts([])
    })
    return () => { cancelled = true }
  }, [repository, ownerId, matter.id])

  // Load the persistent matter profile + firm defaults once and pre-fill the
  // review from them, so the user does not re-enter court/party/attorney/contact
  // or payment selections on every filing.
  useEffect(() => {
    const repo = profileRepository || historyRepository
    if (!repo || !ownerId || !matter.id) return
    let cancelled = false
    Promise.allSettled([repo.getFirmDefaults(ownerId), repo.getMatterProfile(ownerId, matter.id)]).then(([firmResult, matterResult]) => {
      if (cancelled) return
      const firm = firmResult.status === 'fulfilled' && firmResult.value ? firmResult.value : {}
      const matterP = matterResult.status === 'fulfilled' && matterResult.value ? matterResult.value : {}
      setFirmDefaults(firm)
      setMatterProfile(matterP)
      const profile = mergeEfilingProfile({ firmDefaults: firm, matterProfile: matterP })
      setProfileExceptions(efilingProfileExceptions({ profile, filingMode: matterP.filingMode || firm.defaultFilingMode }))
      setDraft((current) => ({ ...current, ...profileToDraftOverrides(profile), updatedAt: new Date().toISOString() }))
    })
    return () => { cancelled = true }
  }, [profileRepository, historyRepository, ownerId, matter.id])

  function handleSelectDocument(event) {
    const document = findDocument(safeDocuments, event.target.value)
    rebuildDraft(document)
    setFeeResult(null)
    setNotice('')
    setError('')
  }

  function handleModeChange(mode) {
    patchDraft({ filingMode: mode })
  }

  function handleFieldChange(field, value) {
    patchDraft({ [field]: value })
  }

  function runValidation() {
    const result = validateEfilingDraft(draft, matter, selectedDocument)
    setValidation(result)
    return result
  }

  async function handleSaveDraft() {
    const result = runValidation()
    if (!result.ready) {
      setError('Resolve the blocking issues before marking this draft ready. Saving an in-progress draft is still allowed.')
    }
    if (!repository) {
      setNotice('Draft prepared locally (no repository configured).')
      return
    }
    setBusy('saving')
    setError('')
    try {
      const payload = { ...draft, validationStatus: result.status, validationIssues: [...result.blockingIssues, ...result.warnings] }
      const saved = await repository.saveDraft(ownerId, payload, 'efiling_draft_saved')
      setDraft((current) => ({ ...current, id: saved?.id || current.id, revision: saved?.revision ?? current.revision }))
      await repository.recordEvent(ownerId, matter.id, saved?.id || draft.id, 'efiling_draft_validated', { status: result.status })
      setNotice('E-filing draft saved.')
      if (onSaved) onSaved(saved)
      const rows = await repository.listDrafts(ownerId, matter.id)
      setSavedDrafts(Array.isArray(rows) ? rows : [])
    } catch (saveError) {
      setError(saveError?.message || 'E-filing draft save failed.')
    } finally {
      setBusy('')
    }
  }

  async function handleCalculateFees() {
    if (!provider) return
    setBusy('fees')
    setError('')
    try {
      const result = await provider.calculateFees(draft)
      setFeeResult(result)
      patchDraft({
        feeCalculationStatus: result.status,
        estimatedFees: result.estimatedFees,
        feeBreakdown: result.feeBreakdown || [],
      })
    } catch (feeError) {
      setError(feeError?.message || 'Fee calculation failed.')
    } finally {
      setBusy('')
    }
  }

  async function handleSubmit(target) {
    if (!provider) return
    setBusy('submitting')
    setError('')
    try {
      assertEfilingSubmissionAllowed(target, flags, settings)
      const result = await provider.submitFiling(draft)
      patchDraft({
        target,
        tylerEnvelopeId: result.tylerEnvelopeId || '',
        tylerFilingId: result.tylerFilingId || '',
        tylerStatus: result.tylerStatus || 'submitted',
        tylerStatusLastCheckedAt: result.tylerStatusLastCheckedAt || new Date().toISOString(),
        submittedAt: result.submittedAt || new Date().toISOString(),
        receiptUrl: result.receiptUrl || '',
      })
      if (repository) await repository.recordEvent(ownerId, matter.id, draft.id, 'efiling_ready', { target, envelopeId: result.tylerEnvelopeId })
      setNotice(`Mock submission prepared. Envelope ${result.tylerEnvelopeId || ''} (no live filing occurred).`)
    } catch (submitError) {
      setError(submitError?.message || 'Submission blocked.')
    } finally {
      setBusy('')
    }
  }

  async function handleSaveDefaults() {
    const repo = profileRepository || historyRepository
    if (!repo || !ownerId || !matter.id) {
      setError('No profile repository is configured for this matter.')
      return
    }
    setBusy('saving-defaults')
    setError('')
    try {
      const patch = draftToMatterProfilePatch(draft, matterProfile || {})
      await repo.saveMatterProfile(ownerId, matter.id, patch)
      setMatterProfile(patch)
      const profile = mergeEfilingProfile({ firmDefaults: firmDefaults || {}, matterProfile: patch })
      setProfileExceptions(efilingProfileExceptions({ profile, filingMode: patch.filingMode }))
      setNotice('Matter e-filing defaults saved.')
    } catch (saveError) {
      setError(saveError?.message || 'Failed to save matter defaults.')
    } finally {
      setBusy('')
    }
  }

  function handleFirmFieldChange(field, value) {
    setFirmDefaults((current) => ({ ...(current || {}), [field]: value }))
  }

  function handleSeedFirmFromDraft() {
    setFirmDefaults((current) => draftToFirmDefaultsPatch(draft, current || {}))
  }

  function updateFilingCodeMappings(updater) {
    setFirmDefaults((current) => {
      const mappings = Array.isArray(current?.filingCodeMappings) ? current.filingCodeMappings : []
      return { ...(current || {}), filingCodeMappings: updater(mappings) }
    })
  }

  function handleAddMapping() {
    updateFilingCodeMappings((mappings) => [...mappings, { documentClassification: 'motion', filingCode: '', filingCodeId: '', filingDescription: '' }])
  }

  function handleRemoveMapping(index) {
    updateFilingCodeMappings((mappings) => mappings.filter((_, i) => i !== index))
  }

  function handleMappingFieldChange(index, field, value) {
    updateFilingCodeMappings((mappings) => mappings.map((m, i) => (i === index ? { ...m, [field]: value } : m)))
  }

  async function handleSaveFirmDefaults() {
    const repo = profileRepository || historyRepository
    if (!repo || !ownerId) {
      setError('No profile repository is configured.')
      return
    }
    setBusy('saving-firm')
    setError('')
    try {
      const patch = { ...(firmDefaults || {}), schemaVersion: 'efiling-firm-defaults-v1' }
      await repo.saveFirmDefaults(ownerId, patch)
      setFirmDefaults(patch)
      setNotice('Firm e-filing defaults saved.')
    } catch (saveError) {
      setError(saveError?.message || 'Failed to save firm defaults.')
    } finally {
      setBusy('')
    }
  }

  const blockingFields = validation.blockingIssues.map((item) => item.field)
  const canSubmitMock = validation.ready && readiness.allowed.mock
  const badgeClass = validation.status === 'valid' ? 'mio-efiling-badge--valid' : validation.status === 'blocked' ? 'mio-efiling-badge--blocked' : 'mio-efiling-badge--mock'
  const badgeLabel = validation.status === 'valid' ? 'Ready' : validation.status === 'blocked' ? 'Action needed' : 'Needs review'

  return (
    <section className="mio-efiling-panel" aria-label="E-Filing Draft Review">
      <h2>
        E-Filing Draft Review
        <span className={`mio-efiling-badge ${badgeClass}`}>{badgeLabel}</span>
      </h2>

      <div className={`mio-efiling-badge ${provider?.mode === 'mock' ? 'mio-efiling-badge--mock' : 'mio-efiling-badge--blocked'}`}>
        {provider ? provider.label : 'No provider configured'}
      </div>

      <div className="mio-efiling-row">
        <label className="mio-efiling-field">
          <strong>Document</strong>
          <select value={draft.documentId} onChange={handleSelectDocument} aria-label="Document" aria-invalid={blockingFields.includes('documentId')}>
            <option value="">Select a document…</option>
            {safeDocuments.map((document) => (
              <option key={document.id || document.documentId} value={document.id || document.documentId}>
                {document.file_name || document.name || document.fileName || document.id}
              </option>
            ))}
          </select>
        </label>
        <label className="mio-efiling-field">
          <strong>Filing mode</strong>
          <select value={draft.filingMode} onChange={(event) => handleModeChange(event.target.value)} aria-label="Filing mode" aria-invalid={blockingFields.includes('filingMode')}>
            <option value="">Choose a mode…</option>
            {Object.values(EFILING_MODES).map((mode) => (
              <option key={mode.value} value={mode.value}>{mode.label}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="mio-efiling-modes">
        {Object.values(EFILING_MODES).map((mode) => (
          <button key={mode.value} type="button" className="mio-efiling-mode" aria-pressed={draft.filingMode === mode.value} onClick={() => handleModeChange(mode.value)}>
            {mode.label}
          </button>
        ))}
      </div>

      <div className="mio-efiling-row">
        <label className="mio-efiling-field">
          <strong>County</strong>
          <input value={draft.county} onChange={(event) => handleFieldChange('county', event.target.value)} aria-invalid={blockingFields.includes('county')} />
        </label>
        <label className="mio-efiling-field">
          <strong>Court</strong>
          {courts.length ? (
            <select value={draft.court} onChange={(event) => {
              const court = courts.find((item) => item.name === event.target.value)
              handleFieldChange('court', event.target.value)
              handleFieldChange('courtLocationId', court?.locationId || court?.id || '')
              handleFieldChange('county', court?.county || draft.county)
            }} aria-invalid={blockingFields.includes('court')}>
              <option value="">Select a court…</option>
              {courts.map((court) => (
                <option key={court.id} value={court.name}>{court.name} — {court.county}</option>
              ))}
            </select>
          ) : (
            <input value={draft.court} onChange={(event) => handleFieldChange('court', event.target.value)} aria-invalid={blockingFields.includes('court')} />
          )}
        </label>
        <label className="mio-efiling-field">
          <strong>Cause number</strong>
          <input value={draft.causeNumber} onChange={(event) => handleFieldChange('causeNumber', event.target.value)} aria-invalid={blockingFields.includes('causeNumber')} />
        </label>
        <label className="mio-efiling-field">
          <strong>Case type</strong>
          <input value={draft.caseType} onChange={(event) => handleFieldChange('caseType', event.target.value)} />
        </label>
      </div>

      <div className="mio-efiling-row">
        <label className="mio-efiling-field">
          <strong>Filing party</strong>
          {parties.length ? (
            <select value={draft.filingPartyName} onChange={(event) => {
              const party = parties.find((item) => item.name === event.target.value)
              handleFieldChange('filingPartyName', event.target.value)
              handleFieldChange('filingPartyParticipantId', party?.id || '')
            }}>
              <option value="">Select a party…</option>
              {parties.map((party) => (
                <option key={party.id} value={party.name}>{party.name}{party.role ? ` (${party.role})` : ''}</option>
              ))}
            </select>
          ) : (
            <input value={draft.filingPartyName} onChange={(event) => handleFieldChange('filingPartyName', event.target.value)} />
          )}
          {draft.filingPartyParticipantId && isPlaceholderTylerIdentifier(draft.filingPartyParticipantId) && (
            <span className="mio-efiling-muted" style={{ marginTop: 4 }}>⚠ mock ID</span>
          )}
        </label>
        <label className="mio-efiling-field">
          <strong>Filing attorney</strong>
          <input value={draft.filingAttorneyName} onChange={(event) => handleFieldChange('filingAttorneyName', event.target.value)} aria-invalid={blockingFields.includes('filingAttorneyId')} />
        </label>
        <label className="mio-efiling-field">
          <strong>Bar number</strong>
          <input value={draft.filingAttorneyBarNumber} onChange={(event) => handleFieldChange('filingAttorneyBarNumber', event.target.value)} />
        </label>
        <label className="mio-efiling-field">
          <strong>Filing code</strong>
          {filingCodes.length ? (
            <select value={draft.filingCode} onChange={(event) => handleFieldChange('filingCode', event.target.value)}>
              <option value="">Select a filing code…</option>
              {filingCodes.map((code) => (
                <option key={code.id} value={code.filingCode}>{code.filingDescription || code.filingCode}</option>
              ))}
            </select>
          ) : (
            <input value={draft.filingCode} onChange={(event) => handleFieldChange('filingCode', event.target.value)} />
          )}
        </label>
        <label className="mio-efiling-field">
          <strong>Filing description</strong>
          <input value={draft.filingDescription} onChange={(event) => handleFieldChange('filingDescription', event.target.value)} />
        </label>
      </div>

      <div className="mio-efiling-row">
        <label className="mio-efiling-field">
          <strong>Document security</strong>
          <select value={draft.documentSecurity} onChange={(event) => handleFieldChange('documentSecurity', event.target.value)}>
            <option value="public">Public</option>
            <option value="sensitive">Sensitive data document</option>
            <option value="confidential">Confidential / sealed</option>
          </select>
        </label>
        <label className="mio-efiling-field">
          <strong>Payment account</strong>
          {paymentAccounts.length ? (
            <select value={draft.paymentAccountId} onChange={(event) => {
              const account = paymentAccounts.find((item) => item.id === event.target.value)
              handleFieldChange('paymentAccountId', event.target.value)
              handleFieldChange('paymentAccountLabel', account?.label || '')
            }}>
              <option value="">Select a payment account…</option>
              {paymentAccounts.map((account) => (
                <option key={account.id} value={account.id}>{account.label}</option>
              ))}
            </select>
          ) : (
            <input value={draft.paymentAccountLabel} onChange={(event) => handleFieldChange('paymentAccountLabel', event.target.value)} />
          )}
        </label>
      </div>

      {isServiceMode(draft.filingMode) && (
        <div>
          <h3>Service contacts</h3>
          <div className="mio-efiling-muted">
            {(serviceInfo.contacts && serviceInfo.contacts.length ? serviceInfo.contacts : draft.serviceContacts).map((contact) => (
              <div key={contact.id} className="mio-efiling-issue mio-efiling-issue--warning" style={{ marginBottom: 6 }}>
                <span>{contact.selected === false ? '☐' : '☑'}</span>
                <span>{contact.name}{contact.email ? ` — ${contact.email}` : ''}{contact.firm ? ` (${contact.firm})` : ''}</span>
              </div>
            ))}
            {(!serviceInfo.contacts || !serviceInfo.contacts.length) && !draft.serviceContacts.length && (
              <div className="mio-efiling-issue mio-efiling-issue--blocking">No service contacts found. Add opposing counsel or party contacts to this matter.</div>
            )}
          </div>
        </div>
      )}

      <div>
        <h3>Matter E-Filing Profile</h3>
        {provider?.mode === 'mock' && (
          <div className="mio-efiling-issue mio-efiling-issue--warning" style={{ marginBottom: 8 }}>
            ⚠️ Mock provider is active — court, case, party, account, and service identifiers shown here are placeholders, not real Tyler identifiers.
          </div>
        )}
        <div className="mio-efiling-muted">
          {profileExceptions.length === 0 ? (
            <div className="mio-efiling-notice">Matter profile is complete — saved defaults are reused for each filing.</div>
          ) : (
            profileExceptions.map((ex) => (
              <div key={ex.field} className={`mio-efiling-issue ${ex.severity === 'blocking' ? 'mio-efiling-issue--blocking' : 'mio-efiling-issue--warning'}`}>
                <span>{ex.severity === 'blocking' ? '⛔' : '⚠️'}</span>
                <span><strong>{ex.field}:</strong> {ex.message}{ex.fix ? ` ${ex.fix}` : ''}</span>
              </div>
            ))
          )}
          <button type="button" onClick={handleSaveDefaults} disabled={Boolean(busy) || !(profileRepository || historyRepository) || !ownerId}>
            {busy === 'saving-defaults' ? 'Saving…' : 'Save current values as matter defaults'}
          </button>
        </div>
      </div>

      <div>
        <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          Firm E-Filing Defaults
          <button type="button" onClick={() => setFirmEditorOpen((open) => !open)}>{firmEditorOpen ? 'Hide' : 'Edit'}</button>
        </h3>
        {firmEditorOpen && (
          <div className="mio-efiling-muted">
            <div className="mio-efiling-row">
              <label className="mio-efiling-field">
                <strong>Default attorney name</strong>
                <input value={firmDefaults?.filingAttorneyName || ''} onChange={(e) => handleFirmFieldChange('filingAttorneyName', e.target.value)} />
              </label>
              <label className="mio-efiling-field">
                <strong>Bar number</strong>
                <input value={firmDefaults?.filingAttorneyBarNumber || ''} onChange={(e) => handleFirmFieldChange('filingAttorneyBarNumber', e.target.value)} />
              </label>
              <label className="mio-efiling-field">
                <strong>Attorney participant ID</strong>
                <input value={firmDefaults?.filingAttorneyParticipantId || ''} onChange={(e) => handleFirmFieldChange('filingAttorneyParticipantId', e.target.value)} placeholder="Tyler participant ID" />
              </label>
            </div>
            <div className="mio-efiling-row">
              <label className="mio-efiling-field">
                <strong>Default filing mode</strong>
                <select value={firmDefaults?.defaultFilingMode || ''} onChange={(e) => handleFirmFieldChange('defaultFilingMode', e.target.value)}>
                  <option value="">Choose…</option>
                  {Object.values(EFILING_MODES).map((mode) => (
                    <option key={mode.value} value={mode.value}>{mode.label}</option>
                  ))}
                </select>
              </label>
              <label className="mio-efiling-field">
                <strong>Payment account ID</strong>
                <input value={firmDefaults?.paymentAccountId || ''} onChange={(e) => handleFirmFieldChange('paymentAccountId', e.target.value)} placeholder="Tyler PaymentID" />
              </label>
              <label className="mio-efiling-field">
                <strong>Payment account label</strong>
                <input value={firmDefaults?.paymentAccountLabel || ''} onChange={(e) => handleFirmFieldChange('paymentAccountLabel', e.target.value)} />
              </label>
            </div>
            <div className="mio-efiling-row">
              <label className="mio-efiling-field">
                <strong>Default filing party name</strong>
                <input value={firmDefaults?.filingPartyName || ''} onChange={(e) => handleFirmFieldChange('filingPartyName', e.target.value)} />
              </label>
              <label className="mio-efiling-field">
                <strong>Party participant ID</strong>
                <input value={firmDefaults?.filingPartyParticipantId || ''} onChange={(e) => handleFirmFieldChange('filingPartyParticipantId', e.target.value)} placeholder="Tyler participant ID" />
              </label>
            </div>
            <div style={{ marginTop: 8 }}>
              <strong>Filing-code mapping rules</strong>
              {(firmDefaults?.filingCodeMappings || []).map((mapping, index) => (
                <div key={index} style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  <select value={mapping.documentClassification || ''} onChange={(e) => handleMappingFieldChange(index, 'documentClassification', e.target.value)} aria-label="Classification">
                    {EFILING_DOCUMENT_CLASSIFICATIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <input value={mapping.filingCode || ''} onChange={(e) => handleMappingFieldChange(index, 'filingCode', e.target.value)} placeholder="Filing code" />
                  <input value={mapping.filingCodeId || ''} onChange={(e) => handleMappingFieldChange(index, 'filingCodeId', e.target.value)} placeholder="Tyler FilingCodeID" />
                  <input value={mapping.courtLocationId || ''} onChange={(e) => handleMappingFieldChange(index, 'courtLocationId', e.target.value)} placeholder="Court ID (optional)" />
                  <button type="button" onClick={() => handleRemoveMapping(index)}>Remove</button>
                </div>
              ))}
              <button type="button" onClick={handleAddMapping} style={{ marginTop: 6 }}>Add mapping rule</button>
            </div>
            <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
              <button type="button" onClick={handleSeedFirmFromDraft}>Use current draft values</button>
              <button type="button" className="mio-efiling-primary" onClick={handleSaveFirmDefaults} disabled={Boolean(busy) || !(profileRepository || historyRepository) || !ownerId}>
                {busy === 'saving-firm' ? 'Saving…' : 'Save firm defaults'}
              </button>
            </div>
          </div>
        )}
      </div>

      <div>
        <h3>Validation</h3>
        <div className="mio-efiling-issues">
          {!validation.blockingIssues.length && !validation.warnings.length && (
            <div className="mio-efiling-notice">All required fields are complete.</div>
          )}
          {validation.blockingIssues.map((item) => (
            <div key={item.code} className="mio-efiling-issue mio-efiling-issue--blocking">
              <span>⛔</span><span><strong>{item.field}:</strong> {item.message}{item.fix ? ` ${item.fix}` : ''}</span>
            </div>
          ))}
          {validation.warnings.map((item) => (
            <div key={item.code} className="mio-efiling-issue mio-efiling-issue--warning">
              <span>⚠️</span><span><strong>{item.field}:</strong> {item.message}{item.fix ? ` ${item.fix}` : ''}</span>
            </div>
          ))}
        </div>
      </div>

      {feeResult && (
        <div>
          <h3>Estimated fees (mock)</h3>
          <div className="mio-efiling-muted">
            {(feeResult.feeBreakdown || []).map((fee) => (
              <div key={fee.label}>{fee.label}: ${fee.amount}</div>
            ))}
            <div><strong>Total: ${feeResult.estimatedFees}</strong></div>
          </div>
        </div>
      )}

      <div className="mio-efiling-actions">
        <button type="button" onClick={runValidation} disabled={Boolean(busy)}>Validate draft</button>
        <button type="button" onClick={handleCalculateFees} disabled={Boolean(busy) || !provider}>{busy === 'fees' ? 'Calculating…' : 'Calculate fees (mock)'}</button>
        <button type="button" className="mio-efiling-primary" onClick={handleSaveDraft} disabled={Boolean(busy) || !repository}>{busy === 'saving' ? 'Saving…' : 'Save draft'}</button>
        <button type="button" className="mio-efiling-danger" onClick={() => handleSubmit('mock')} disabled={!canSubmitMock || Boolean(busy)} title={readiness.reasons.join(' ')}>
          {busy === 'submitting' ? 'Submitting…' : 'Submit (mock)'}
        </button>
        <button type="button" onClick={() => handleSubmit('stage')} disabled title={readiness.reasons.join(' ')}>Submit to Stage</button>
        <button type="button" onClick={() => handleSubmit('production')} disabled title={readiness.reasons.join(' ')}>Submit to Production</button>
      </div>

      {readiness.reasons.length > 0 && (
        <div className="mio-efiling-muted">
          {readiness.reasons.map((reason) => <div key={reason}>• {reason}</div>)}
        </div>
      )}

      {savedDrafts.length > 0 && (
        <div>
          <h3>Saved drafts</h3>
          <div className="mio-efiling-muted">
            {savedDrafts.map((saved) => (
              <div key={saved.id}>{saved.selectedDocumentName || 'Draft'} — {filingModeLabel(saved.filingMode)} — {saved.validationStatus || 'draft'}</div>
            ))}
          </div>
        </div>
      )}

      <MioEfilingHistoryDashboard provider={provider} matter={matter} matters={[matter]} ownerId={ownerId} />

      <MioEfilingStatusHistory repository={historyRepository} ownerId={ownerId} matterId={matter.id} />

      {notice && <div className="mio-efiling-notice">{notice}</div>}
      {error && <div className="mio-efiling-error">{error}</div>}
    </section>
  )
}





