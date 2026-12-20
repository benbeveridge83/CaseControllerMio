import EmailAssignment from './EmailAssignment.jsx'
import EmailSignatureSettings from './EmailSignatureSettings.jsx'
import { createAssignmentClient } from './assignmentClient.js'
import { assignmentKey, clientMatterOptions, effectiveMatches, selectedSender } from './assignmentModel.js'
import { loadSignatures } from './signatureClient.js'
import EmailArchive from './EmailArchive.jsx'
// Email dashboard — Settings / Orders / General / By Matter views.
//
// Self-contained: it loads mailboxes, folders, messages, matters, resolutions,
// and AI categorizations itself. Messages keep their source identity across
// categories; resolution is tracked per (message, category).

import EmailBillingReview from './EmailBillingReview.jsx'
import { emailBillingProposals, mergeEmailBillingProposals, emailBillingStorageKey } from './billingReview.js'
import { emailSettingAlert, settingReviewMatches } from '../../lib/email/settingAlerts.js'
import { systemEmailSection, isVoicemailEmail } from '../../lib/email/systemEmails.js'
import FloatingContents, { contentsJump } from './FloatingContents.jsx'
import ReplyComposer from './ReplyComposer.jsx'
import FolderBrowser from './FolderBrowser.jsx'
import { REVIEW_VERSION, reviewFingerprint, fallbackReviews } from '../../lib/email/readSuggestions.js'
import { createPortal } from 'react-dom'
import { clientNameFor, mailboxLabel, emailTimeContext, readSuggestion, emailDocument } from './presentation.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { emailClient } from './emailClient.js'
import { supabase } from '../supabaseClient.js'
import { EMAIL_CATEGORIES, CATEGORY_LABELS, normalizeCategories, labelFor, keywordCategories } from '../../lib/email/categories.js'
import { loadCategories,saveCategories } from './categoryCache.js'
import { messageKey as emailMessageKey } from '../dashboard/model.js'
import { buildMatterIndex, matchMessageToMatters, matterDisplayName, matterContactEmails, senderRolesForMessage, isOpenEmailMatter, unmatchedEmailGroup } from '../../lib/email/matching.js'
import { categoryStatesFor, setResolved } from '../../lib/email/resolution.js'
import './emailDashboard.css'

const DEFAULT_MAILBOXES = ['ben@beveridgelawfirm.com', 'service@beveridgelawfirm.com', 'office@beveridgelawfirm.com', 'billing@beveridgelawfirm.com']
const VIEWS=['folders','configuration','settings','orders','drafts','service','general','clients','opposing','suggested','alerts','voicemails','system','bymatter']


export default function EmailDashboard({ userId, peopleFor = () => [], onAddCasePerson, archiveService, archiveDefaultsFor = () => '', onAddTime, onApproveBilling, billingDefaultsFor = () => ({}), scanSettingText, matterExtraInfoById = {}, attorneyDirectory = [] }) {
  const [assignments, setAssignments] = useState({}), [assignmentBusy, setAssignmentBusy] = useState({}), [assignmentErrors, setAssignmentErrors] = useState({})
  const assignmentLocks = useRef(new Set())
  const assignmentClient = useMemo(() => createAssignmentClient(supabase,userId),[userId])
  const [signatureLoaded,setSignatureLoaded] = useState(false), [signatureError,setSignatureError] = useState('')
  const [assignmentReady,setAssignmentReady] = useState(false)
  const [signatures,setSignatures] = useState({}), [showSignatureSettings,setShowSignatureSettings] = useState(false)
  useEffect(() => {
    let active=true
    const reload=()=>loadSignatures(supabase).then(data=>{if(active){setSignatures(data);setSignatureLoaded(true);setSignatureError('')}}).catch(e=>{if(active){setSignatureLoaded(false);setSignatureError(e.message);setError(e.message)}})
    reload(); window.addEventListener('mio-email-signatures-changed',reload)
    return()=>{active=false;window.removeEventListener('mio-email-signatures-changed',reload)}
  },[userId])
  async function assignEmail(message, patch) {
    const key=assignmentKey(message)
    if(assignmentLocks.current.has(key))return
    assignmentLocks.current.add(key);setAssignmentBusy(s=>({...s,[key]:true}));setAssignmentErrors(s=>({...s,[key]:''}))
    try {
      const existing=assignments[key] || {matter_mode:'auto',matter_id:null,sender_mode:'auto',sender_ref:''}
      const selected=patch.matter_id ? matchingMatters.find(m=>String(m.id)===String(patch.matter_id)) : null
      if(patch.matter_id&&!selected)throw new Error('Choose an open matter.')
      const saved=await assignmentClient.save(message,{...existing,...patch})
      setAssignments(s=>({...s,[key]:saved}))
      if ('matter_mode' in patch) {
        const detected=matchMessageToMatters(message,matchingMatters,matterIndex)
        const matches=effectiveMatches(message,detected,saved,matchingMatters,attorneyDirectory), nextId=matches.length===1?matches[0].matterId:''
        setBillingRows(rows=>rows.map(row=>row.status==='pending' && row.accountEmail===message.accountEmail && (row.sourceId===message.id || row.internetMessageId && message.internetMessageId && row.internetMessageId.toLowerCase()===message.internetMessageId.toLowerCase()) ? {...row,matches,matter_id:nextId,checked:!!nextId,rate:String(row.rate)===String(billingDefaultsFor(row.matter_id)?.rate)?billingDefaultsFor(nextId)?.rate??'':row.rate} : row))
      }
    } catch(e){setAssignmentErrors(s=>({...s,[key]:e.message}))}
    finally{assignmentLocks.current.delete(key);setAssignmentBusy(s=>({...s,[key]:false}))}
  }
  const [billingRows, setBillingRows] = useState(() => { try { const rows = JSON.parse(localStorage.getItem(emailBillingStorageKey(userId)) || '[]'); return Array.isArray(rows) ? rows : [] } catch { return [] } })
  const [archiveMessages, setArchiveMessages] = useState(null)
  const [archiveNotice, setArchiveNotice] = useState('')
  const [pendingFilings, setPendingFilings] = useState(() => { try { return JSON.parse(localStorage.getItem(`mio-email-pending-filings-v1:${userId}`) || '{}') } catch { return {} } })
  useEffect(() => { try { localStorage.setItem(`mio-email-pending-filings-v1:${userId}`, JSON.stringify(pendingFilings)) } catch {} }, [pendingFilings,userId])
  const archiveLocks = useRef(new Map())
  function openArchive(items) { setSelectedMessage(null); setArchiveMessages(items) }
  function pendingFilingKey(message,matterId) { return `${message.accountEmail}:${message.conversationId || message.internetMessageId || message.id}:${matterId}` }
  function retainFiling(message,matterId,error) {
    const key=pendingFilingKey(message,matterId)
    setPendingFilings(current => ({...current,[key]:{message:{id:message.id,accountEmail:message.accountEmail,conversationId:message.conversationId || '',internetMessageId:message.internetMessageId || '',subject:message.subject || ''},matterId,error:String(error)}}))
  }
  async function retryPendingFilings() {
    let failed=0
    for (const item of Object.values(pendingFilings)) {
      try { await syncConversation(item.message,item.matterId) }
      catch(error) { retainFiling(item.message,item.matterId,error.message); failed++ }
    }
    if (failed) setArchiveNotice(`${failed} conversation(s) still need a confirmed matter folder. You can retry filing later.`)
  }
  async function syncConversation(message, matterId = '') {
    if (!archiveService?.saveConversation) throw new Error('Email filing is unavailable. Retry after reconnecting Mio and OneDrive.')
    const id = matterId || (message.matches?.length === 1 ? String(message.matches[0].matterId) : '')
    const matter = matchingMatters.find(item => String(item.id) === String(id))
    if (!matter) throw new Error('Choose and confirm one open matter before filing this email.')
    const root = archiveDefaultsFor(id)
    if (!root) throw new Error('This matter needs an existing OneDrive folder. Set its E-file folder or save the conversation manually before moving the email.')
    const key = `${message.accountEmail}:${message.conversationId || message.id}:${id}`
    if (archiveLocks.current.has(key)) return archiveLocks.current.get(key)
    const task = archiveService.saveConversation({ ...message, archiveClientName: clientNameFor(matter) }, matter, root)
      .then(result => { setPendingFilings(current => {const next={...current};delete next[pendingFilingKey(message,id)];return next});setArchiveNotice(`${result.count} message(s) in this conversation filed to ${matter.name} (${result.saved} new).`); return result })
      .finally(() => archiveLocks.current.delete(key))
    archiveLocks.current.set(key, task)
    return task
  }
  function archivedEmail(message, matter, result) {
    if (!result.alreadySaved) {
      const proposals = emailBillingProposals([{ ...message, matches: [{ matterId: String(matter.id) }] }], 'save', billingDefaultsFor).map(row => ({ ...row, archiveId: result.record.id, savedToClientFile: true }))
      setBillingRows(current => mergeEmailBillingProposals(current, proposals)); setShowBillingReview(true)
    }
  }
  const [showBillingReview, setShowBillingReview] = useState(false)
  useEffect(() => { try { localStorage.setItem(emailBillingStorageKey(userId), JSON.stringify(billingRows)) } catch { setError('Email billing review could not be saved for later. Keep this page open until you approve or skip its entries.') } }, [billingRows, userId])
  function queueEmailBilling(items, action, eventKey = '') {
    const proposals = emailBillingProposals(items, action, billingDefaultsFor, eventKey)
    if (!proposals.length) return
    setBillingRows(current => mergeEmailBillingProposals(current, proposals)); setShowBillingReview(true)
  }
  const [settingReviews, setSettingReviews] = useState(() => { try { return JSON.parse(localStorage.getItem(`mio-email-setting-reviews-v1:${userId}`) || '{}') } catch { return {} } })
  const [includeReviewedSettings, setIncludeReviewedSettings] = useState(false)
  useEffect(() => { try { localStorage.setItem(`mio-email-setting-reviews-v1:${userId}`, JSON.stringify(settingReviews)) } catch {} }, [settingReviews, userId])
  function reviewSetting(message, reviewed) {
    const alert = message.settingAlert || emailSettingAlert(message, scanSettingText)
    if (!alert) return
    setSettingReviews(current => { const next = { ...current }; const key = emailMessageKey(message); if (reviewed) next[key] = { fingerprint: alert.fingerprint, reviewedAt: new Date().toISOString() }; else delete next[key]; return next })
  }
  const [view, setView] = useState('orders')
  const [status, setStatus] = useState({ accounts: [], available: [], categories: EMAIL_CATEGORIES })
  const [folders, setFolders] = useState([])
  const [settings, setSettings] = useState({})
  const [messages, setMessages] = useState([])
  const [resolutions, setResolutions] = useState({})
  const [matters, setMatters] = useState([])
  const [catCache, setCatCache] = useState(()=>loadCategories(userId))
  const [drafts, setDrafts] = useState(() => { try { return JSON.parse(localStorage.getItem(`mio-email-reply-drafts-v1:${userId}`) || '{}') } catch { return {} } })
  const [selectedMessage, setSelectedMessage] = useState(null)
  const [composing, setComposing] = useState(null)
  const [newEmailAccount, setNewEmailAccount] = useState(DEFAULT_MAILBOXES[0])
  const [responseIndex, setResponseIndex] = useState({})
  const [responseRevision, setResponseRevision] = useState(0)
  const [postReplyMove, setPostReplyMove] = useState(null)
  function openReply(message, replyAll = false, moveAfterSend = false, suggestReply = false) { ++openRef.current; setSelectedMessage(null); setComposing({ message, replyAll, moveAfterSend, suggestReply }) }
  const [filters, setFilters] = useState({ matter: '', client: '', counsel: '', mailbox: '' })
  const [loading, setLoading] = useState(true)
  const [classifying, setClassifying] = useState(false)
  const [error, setError] = useState(() => {
    const params = new URLSearchParams(window.location.hash.split('?')[1] || '')
    return params.get('error') || ''
  })
  const [warnings, setWarnings] = useState([])
  const [connecting, setConnecting] = useState(false)
  const classifyRef = useRef(null)
  const [selectedKeys, setSelectedKeys] = useState(new Set())
  const [moving, setMoving] = useState(false)
  const moveLock = useRef(false)
  const [notice, setNotice] = useState('')
  const [timeMessage, setTimeMessage] = useState(null)
  const openRef = useRef(0)
  const [drafting, setDrafting] = useState(false)
  const draftLock = useRef(false)
  const [readDestinations, setReadDestinations] = useState(() => { try { return JSON.parse(localStorage.getItem(`mio-email-read-destinations-v1:${userId}`) || '{}') } catch { return {} } })
  const [readFolderChoices, setReadFolderChoices] = useState({})
  useEffect(() => { try { localStorage.setItem(`mio-email-reply-drafts-v1:${userId}`, JSON.stringify(drafts)) } catch {} }, [drafts, userId])
  function saveReadDestination(account, folder) {
    const next = { ...readDestinations, [account]: folder }
    setReadDestinations(next)
    try { localStorage.setItem(`mio-email-read-destinations-v1:${userId}`, JSON.stringify(next)) } catch {}
    setReadFolderChoices(current => { const copy = { ...current }; delete copy[account]; return copy })
    setError(''); setNotice(`Read destination saved for ${mailboxLabel(account)}: ${folder.path}. Click Move selected to Read to retry the retained emails.`)
  }

  const [browserMessages, setBrowserMessages] = useState([])
  const [folderCount, setFolderCount] = useState(null)
  const [readReviews, setReadReviews] = useState(() => { try { return JSON.parse(localStorage.getItem(`mio-email-read-reviews-v2:${userId}`) || '{}') } catch { return {} } })
  const [reviewing, setReviewing] = useState(false)
  const reviewLock = useRef(false)
  const [reviewProgress, setReviewProgress] = useState('')
  const [reviewWarning, setReviewWarning] = useState('')


  function toggleSelected(message, checked) {
    setSelectedKeys(current => { const next = new Set(current); checked ? next.add(emailMessageKey(message)) : next.delete(emailMessageKey(message)); return next })
  }
  async function moveMessages(items, { bill = true } = {}) {
    if (moveLock.current || draftLock.current) return { blocked: true }
    moveLock.current = true; setMoving(true); setError(''); setNotice('')
    const unique = [...new Map(items.map(m => [emailMessageKey(m), m])).values()]
    const moved = new Set(), failures = [], filingWarnings = []
    for (const message of unique) {
      setNotice(`Moving ${moved.size + failures.length + 1} of ${unique.length} to Read…`)
      try {
        // Moving is independent of filing. Unassigned mail has no client file;
        // matched mail with a missing folder stays on the retry list.
        if (message.matches?.length === 1) {
          try { await syncConversation(message) }
          catch(error) { retainFiling(message,String(message.matches[0].matterId),error.message);filingWarnings.push(`${message.subject || '(no subject)'}: ${error.message}`) }
        } else if (message.matches?.length > 1) filingWarnings.push(`${message.subject || '(no subject)'}: choose a matter to file this conversation.`)
        await emailClient.moveToRead(message.id, message.accountEmail, readDestinations[message.accountEmail]?.id)
        const key = emailMessageKey(message); moved.add(key)
        if (browserMessages.some(item => emailMessageKey(item) === key)) setFolderCount(count => count == null ? null : Math.max(0, count - 1))
        setMessages(current => current.filter(m => emailMessageKey(m) !== key))
        setBrowserMessages(current => current.filter(m => emailMessageKey(m) !== key))
        setSelectedKeys(current => new Set([...current].filter(k => k !== key)))
        setSelectedMessage(current => current && emailMessageKey(current) === key ? null : current)
      } catch (err) {
        if (err.code === 'READ_FOLDER_AMBIGUOUS' && err.folders?.length) setReadFolderChoices(current => ({ ...current, [message.accountEmail]: err.folders }))
        failures.push(`${mailboxLabel(message.accountEmail)} — ${message.subject || '(no subject)'}: ${err.message}`)
      }
    }
    setNotice(`${moved.size} email${moved.size === 1 ? '' : 's'} moved to Read in their source mailbox${moved.size === 1 ? '' : 'es'}.${failures.length ? ` ${failures.length} could not be moved; failed selections are kept.` : ''}`)
    if (failures.length) setError(failures.join(' • '))
    if (filingWarnings.length) setArchiveNotice(`Moved mail can still need filing: ${filingWarnings.join(' • ')}`)
    moveLock.current = false; setMoving(false)
    if (bill) queueEmailBilling(unique.filter(message => moved.has(emailMessageKey(message))), 'move')
    return { moved, failures }
  }
  async function moveRepliedOriginal(message) {
    const result = await moveMessages([message], { bill: false })
    if (result?.moved?.has(emailMessageKey(message))) {
      setPostReplyMove(null); setShowBillingReview(true)
    }
  }
  function finishReplyWithoutMove() { setPostReplyMove(null); setShowBillingReview(true) }
  function handleReplySubmitted(result) {
    const composition = composing
    if (!composition) return
    const message = composition.message
    const sentMessage = message.composeNew ? {
      ...message, id: result?.draftKey || message.id, subject: result?.subject || '', bodyPreview: result?.bodyText || '',
      from: message.accountEmail, to: result?.to || [], cc: result?.cc || [],
      matches: matchMessageToMatters({ subject: result?.subject || '', body: result?.bodyText || '', from: message.accountEmail, to: result?.to || [], cc: result?.cc || [] }, matchingMatters, matterIndex),
    } : message
    queueEmailBilling([sentMessage], message.composeNew ? 'new' : 'reply', result?.draftKey || '')
    if (!message.composeNew) {
      void syncConversation(message).catch(error => setError(`Reply sent, but the conversation could not be filed: ${error.message}`))
      // Outlook may place the sent reply in Sent Items after the send API returns.
      setTimeout(() => void syncConversation(message).catch(error => setError(`The sent conversation still needs filing: ${error.message}`)), 12000)
    }
    setTimeout(() => setResponseRevision(value => value + 1), 2000)
    const key = emailMessageKey(message)
    setDrafts(current => { const next = { ...current }; delete next[key]; return next })
    setComposing(null)
    setNotice(`Email submitted to Outlook from ${message.accountEmail}. Check Sent Items for its status.`)
    if (!message.composeNew && !/(?:^|[\/])\s*read\s*$/i.test(message.folderName || '')) {
      setShowBillingReview(false); setPostReplyMove(message)
      if (composition.moveAfterSend) void moveRepliedOriginal(message)
    }
  }
  function addTime(message, matterId = '') {
    if(!assignmentReady){setError('Wait for saved email assignments to load before adding time.');return}
    const context = emailTimeContext(message, matterId)
    if (!context.matter_id) { setTimeMessage(message); return }
    void syncConversation(message, context.matter_id).catch(error => setError(`Time entry opened, but the conversation could not be filed: ${error.message}`))
    setSelectedMessage(null)
    onAddTime?.(context)
  }


  async function refresh() {
    if(assignmentLocks.current.size){setError('Wait for the current assignment save to finish, then refresh emails.');return}
    setLoading(true);setAssignmentReady(false)
    try {
      const savedAssignments=await assignmentClient.load().catch(e=>{throw new Error('Saved email assignments could not be loaded. Click Refresh emails to retry. '+e.message)})
      setAssignments(savedAssignments);setAssignmentReady(true)
      try {setSignatures(await loadSignatures(supabase));setSignatureLoaded(true);setSignatureError('')} catch(e){setSignatureLoaded(false);setSignatureError(e.message)}
      const [access, ...results] = await Promise.allSettled([
        emailClient.status(),
        emailClient.folders(), emailClient.getSettings(),
        emailClient.resolutions(), emailClient.messages(),
        supabase.from('matters').select('*, clients(id, first_name, last_name, email, is_active)')
          .order('created_at', { ascending: false }),
      ])
      if (access.status === 'rejected') throw access.reason
      const statusData = access.value
      setStatus(statusData)
      if (!(statusData.accounts || []).length) setView('configuration')
      const [folderData, settingsData, resolutionData, messageData, matterData] = results.map((result) => result.status === 'fulfilled' ? result.value : {})
      setFolders(folderData.folders || [])
      setSettings(settingsData.settings || {})
      setResolutions(resolutionData.resolutions || {})
      setMessages(messageData.messages || [])
      setMatters(matterData.data || [])
      setWarnings(messageData.warnings || [])
      const failures = results.filter((result) => result.status === 'rejected')
      if (failures.length) setError([...new Set(failures.map((result) => result.reason.message || 'Could not load email data.'))].join(' '))
    } catch (err) {
      setError(err.message || 'Could not load the email dashboard.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { refresh() }, [userId])

  const matchingMatters = useMemo(() => matters.map(m => ({ ...m, extra_info: { ...(matterExtraInfoById[m.id] || m.extra_info || m.extraInfo || {}), email_people: peopleFor(m.id) } })).filter(isOpenEmailMatter), [matters, matterExtraInfoById, peopleFor])
  const assignmentOptions = useMemo(() => clientMatterOptions(matchingMatters),[matchingMatters])
  const matterIndex = useMemo(() => buildMatterIndex(matchingMatters, attorneyDirectory), [matchingMatters, attorneyDirectory])

  const { dashboardMessages, browsedMessages } = useMemo(() => {
    const decorate = list => list.map((message) => {
      const entry = catCache[emailMessageKey(message)] || {}
      const assignment=assignments[assignmentKey(message)]
      const matches=effectiveMatches(message,matchMessageToMatters(message,matchingMatters,matterIndex),assignment,matchingMatters,attorneyDirectory)
      const assignedSender=selectedSender(message,matches.length===1?peopleFor(matches[0].matterId):[],assignment)
      const settingAlert = emailSettingAlert(message, scanSettingText)
      return {
        ...message,
        assignment, assignedSender,
        settingAlert, settingReviewed: settingReviewMatches(settingAlert, settingReviews[emailMessageKey(message)]),
        responseSentAt: responseIndex[emailMessageKey(message)]?.sentAt || message.responseSentAt || '',
        folderName: message.folderName || folders.find(f => f.accountEmail === message.accountEmail)?.folders?.find(f => f.id === message.folderId)?.name || (String(message.folderId || '').toLowerCase() === 'inbox' ? 'Inbox' : 'Unknown folder'),
        hasReplyDraft: Boolean(drafts[emailMessageKey(message)]),
        senderRoles: assignedSender ? { isClient: assignedSender.kind === 'client', isOpposingCounsel: assignedSender.kind === 'opposing_counsel' } : (assignment?.sender_mode === 'manual' || assignment?.matter_mode === 'manual') ? {isClient:false,isOpposingCounsel:false} : senderRolesForMessage(message, matterIndex),
        readReview: readReviews[emailMessageKey(message)]?.fingerprint === reviewFingerprint(message) ? readReviews[emailMessageKey(message)] : null,
        categories: normalizeCategories([...(entry.categories||keywordCategories(message.subject,message.bodyPreview)),...((message.isDraft || drafts[emailMessageKey(message)])?['drafts']:[])]),
        topics: entry.topics || {},
        matterHint: entry.matterHint || '',
        ai: Boolean(entry.ai),
        matches,
      }
    })
    return { dashboardMessages: decorate(messages), browsedMessages: decorate(browserMessages) }
  }, [messages, browserMessages, catCache, matters, matchingMatters, matterIndex, readReviews, folders, drafts, responseIndex, scanSettingText, settingReviews, assignments, peopleFor])
  const categorized = view === 'folders' ? browsedMessages : dashboardMessages
  const responseSources = view === 'folders' ? browserMessages : messages
  useEffect(() => {
    const items = responseSources.filter(message => !message.responseSentAt && message.internetMessageId).map(({ id, accountEmail, internetMessageId, receivedDateTime }) => ({ id, accountEmail, internetMessageId, receivedDateTime }))
    let active = true
    if (items.length && emailClient.responseStatus) emailClient.responseStatus(items).then(result => { if (active) setResponseIndex(current => ({ ...current, ...result.statuses })) }).catch(() => {})
    return () => { active = false }
  }, [responseSources, responseRevision])
  const composeContacts = matchingMatters.flatMap(matter => matterContactEmails(matter, attorneyDirectory).map(contact => ({ name: contact.name, email: contact.email, context: `${clientNameFor(matter)} — ${matterDisplayName(matter)}` }))).concat(messages.filter(message => message.from && message.fromName).map(message => ({ name: message.fromName, email: message.from, context: 'Email sender' })))

  async function reviewEmails(force = false) {
    if (reviewLock.current) return
    const pending = categorized.filter(m => force || !m.readReview || m.readReview.version !== REVIEW_VERSION)
    if (!pending.length) return
    reviewLock.current = true; setReviewing(true); setReviewWarning('')
    let reviewed = 0
    try {
      for (let i = 0; i < pending.length; i += 20) {
        const batch = pending.slice(i, i + 20)
        setReviewProgress(`Reviewing ${i + 1}–${Math.min(i + 20, pending.length)} of ${pending.length} emails…`)
        let result
        try { result = await emailClient.reviewRead(batch) }
        catch { result = { reviews: fallbackReviews(batch), warning: 'AI review could not be reached. Showing rule-based suggestions; review again to retry.' } }
        if (result.warning) setReviewWarning(result.warning)
        const updates = Object.fromEntries((result.reviews || []).map(r => [emailMessageKey(r), r]))
        setReadReviews(current => {
          const next = { ...current, ...updates }
          try { localStorage.setItem(`mio-email-read-reviews-v2:${userId}`, JSON.stringify(next)) } catch {}
          return next
        })
        reviewed += batch.length
      }
      setReviewProgress(`Reviewed ${reviewed} emails for Read. Suggestions use subject, sender and preview.`)
    } finally { reviewLock.current = false; setReviewing(false) }
  }
  const unreviewedCount = categorized.filter(m => !m.readReview || m.readReview.version !== REVIEW_VERSION).length
  useEffect(() => {
    if (view === 'suggested' && !loading && unreviewedCount && !reviewLock.current) reviewEmails()
  }, [view, loading, messages])

  async function classifyPending() {
    const pending = categorized.filter((m) => !catCache[emailMessageKey(m)])
    if (!pending.length) return
    setClassifying(true)
    const next = { ...catCache }
    for (const message of pending.slice(0, 8)) {
      try {
        const matterName = (message.matches && message.matches[0] && message.matches[0].matterName) || ''
        const result = await emailClient.classify(message, matterName)
        next[emailMessageKey(message)] = { categories: result.categories, topics: result.topics, matterHint: result.matterHint, ai: result.ai }
      } catch {
        next[emailMessageKey(message)] = { categories: keywordCategories(message.subject,message.bodyPreview), topics: { general: 'General' }, matterHint: '', ai: false }
      }
    }
    setCatCache(next)
    saveCategories(userId,next)
    setClassifying(false)
  }

  useEffect(() => {
    if (!messages.length || classifying) return
    if (classifyRef.current) return
    classifyRef.current = true
    classifyPending().finally(() => { classifyRef.current = false })
  }, [messages])

  async function openMessage(message) {
    const requestId = ++openRef.current
    setSelectedMessage({ ...message, loadingBody: true })
    setError('')
    try {
      const { message: full } = await emailClient.message(message.id, message.accountEmail)
      if (requestId === openRef.current) {
        const enrich = current => current.map(item => emailMessageKey(item) === emailMessageKey(message) ? { ...item, body: full.body || item.body, matchingText: full.matchingText || item.matchingText } : item)
        setMessages(enrich); setBrowserMessages(enrich)
        setSelectedMessage(current => current && emailMessageKey(current) === emailMessageKey(message) ? { ...message, ...full, folderName: full.folderName || message.folderName, loadingBody: false } : current)
      }
    } catch (err) {
      if (requestId === openRef.current) { setError(err.message || 'Could not open the message.'); setSelectedMessage(current => current && emailMessageKey(current) === emailMessageKey(message) ? { ...current, loadingBody: false, bodyError: err.message } : current) }
    }
  }

  async function draftReplies(items) {
    if (draftLock.current || moveLock.current) return
    draftLock.current = true; setDrafting(true); setError('')
    const unique = [...new Map(items.map(m => [emailMessageKey(m), m])).values()]
    let completed = 0
    const failures = []
    try {
      for (let i = 0; i < unique.length; i++) {
        const message = unique[i]
        setNotice(`Drafting reply ${i + 1} of ${unique.length}…`)
        try {
          const { message: full } = await emailClient.message(message.id, message.accountEmail)
          const matterName = message.matches?.length === 1 ? message.matches[0].matterName : ''
          const result = await emailClient.draft({ ...message, ...full }, matterName)
          if (!result.body?.trim()) throw new Error('No draft text was returned.')
          setDrafts(current => ({ ...current, [emailMessageKey(message)]: result.body }))
          completed++
        } catch (err) { failures.push(`${mailboxLabel(message.accountEmail)} — ${message.subject}: ${err.message}`) }
      }
      setNotice(`${completed} reply draft${completed === 1 ? '' : 's'} ready under Email drafted. Review and edit before sending.${failures.length ? ` ${failures.length} could not be drafted.` : ''}`)
      if (failures.length) setError(failures.join(' • '))
    } finally { draftLock.current = false; setDrafting(false) }
  }
  function draftFor(message) { return draftReplies([message]) }

  async function resolveCategory(message, category, resolved) {
    const prev = resolutions
    setResolutions(setResolved(prev, message.id, category, resolved))
    try {
      await emailClient.resolve(message.id, category, resolved)
    } catch (err) {
      setResolutions(prev)
      setError(err.message || 'Could not save the resolution.')
    }
  }

  async function connect(account) {
    setError('')
    setConnecting(true)
    try {
      const { url } = await emailClient.connectStart(account)
      window.location.assign(url)
    } catch (err) {
      setError(err.message || 'Could not start the connection.')
      setConnecting(false)
    }
  }

  async function disconnect(account) {
    setError('')
    try {
      await emailClient.disconnect(account)
      await refresh()
    } catch (err) {
      setError(err.message || 'Could not disconnect the mailbox.')
    }
  }

  async function saveFolderSelections(account, selections) {
    setError('')
    try {
      await emailClient.saveSettings(account, selections)
      await refresh()
    } catch (err) {
      setError(err.message || 'Could not save folder settings.')
    }
  }

  const filterOptions = useMemo(() => {
    const mattersList = matchingMatters.map((m) => ({ value: String(m.id), label: `${clientNameFor(m)} — ${matterDisplayName(m)}${m.cause_number ? ` · ${m.cause_number}` : ''}` }))
    const clients = new Set()
    const counsel = new Set()
    for (const matter of matchingMatters) {
      for (const contact of matterContactEmails(matter, attorneyDirectory)) {
        if (contact.kind === 'client' && contact.name) clients.add(contact.name)
        if (contact.kind.startsWith('opposing') && contact.name) counsel.add(contact.name)
      }
    }
    return {
      matters: mattersList,
      clients: [...clients].sort().map((c) => ({ value: c, label: c })),
      counsel: [...counsel].sort().map((c) => ({ value: c, label: c })),
    }
  }, [matchingMatters, attorneyDirectory])

  const filtered = useMemo(() => {
    return dashboardMessages.filter((m) => {
      if (filters.mailbox && m.accountEmail !== filters.mailbox) return false
      if (filters.matter && !(m.matches || []).some((match) => match.matterId === filters.matter)) return false
      if (filters.client && !(m.matches || []).some((match) => match.clientName && match.clientName.includes(filters.client))) return false
      if (filters.counsel && !(m.matches || []).some((match) => (match.contactNames || []).includes(filters.counsel))) return false
      return true
    })
  }, [dashboardMessages, filters])

  function messagesForCategory(category) {
    if (category === 'alerts') return filtered.filter(message => message.settingAlert && (includeReviewedSettings || !message.settingReviewed))
    if (category === 'voicemails') return filtered.filter(isVoicemailEmail)
    if (category === 'system') return filtered.filter(m => systemEmailSection(m))
    if (category === 'clients') return filtered.filter(m => m.senderRoles.isClient)
    if (category === 'opposing') return filtered.filter(m => m.senderRoles.isOpposingCounsel)
    if (category === 'suggested') return filtered.filter(m => readSuggestion(m, resolutions))
    return filtered.filter((m) => m.categories.includes(category))
  }

  const matterGroups = useMemo(() => {
    const groups = new Map()
    const add = (key, name, message, topic, clientName = '') => {
      if (!groups.has(key)) groups.set(key, { key, name, clientName, topics: new Map() })
      const group = groups.get(key)
      if (!group.topics.has(topic)) group.topics.set(topic, [])
      group.topics.get(topic).push(message)
    }
    for (const m of filtered) {
      if (!(m.matches || []).length) {
        const bucket = unmatchedEmailGroup(m)
        for (const category of m.categories) add(bucket.key, bucket.name, m, category === 'general' ? 'General' : labelFor(category), bucket.clientName)
        continue
      }
      for (const match of m.matches) {
        for (const category of m.categories) {
          add(match.matterId, match.matterName, m, category === 'general' ? 'General' : labelFor(category), match.clientName)
        }
      }
    }
    return [...groups.values()].sort((a, b) => Number(a.key.startsWith('__')) - Number(b.key.startsWith('__')) || (assignmentOptions.find(o=>o.value===a.key)?.label || a.clientName).localeCompare(assignmentOptions.find(o=>o.value===b.key)?.label || b.clientName) || a.name.localeCompare(b.name)).map((g) => ({ key: g.key, name: g.name, clientName: g.clientName, topics: [...g.topics.entries()].map(([topic, items]) => ({ topic, items })) }))
  }, [filtered, assignmentOptions])

  const visibleMessages = view === 'folders' ? categorized : view === 'bymatter' ? filtered : messagesForCategory(view)
  const visibleKeys = new Set(visibleMessages.map(emailMessageKey))
  const selectedMessages = categorized.filter(m => selectedKeys.has(emailMessageKey(m)))
  const selectionSummary = Object.entries(selectedMessages.reduce((out, m) => { const label = mailboxLabel(m.accountEmail); out[label] = (out[label] || 0) + 1; return out }, {})).map(([label, count]) => `${label}: ${count}`).join(' · ')
  const rowActions = { assignmentReady, assignmentOptions, peopleFor, onAssign: assignEmail, onAddPerson: onAddCasePerson, assignmentBusy, assignmentErrors, onArchive: m => openArchive([m]), onReviewSetting: reviewSetting, onReply: openReply, onMove: m => moveMessages([m]), onTime: addTime, moving: moving || drafting || !assignmentReady, drafting, onDraft: draftFor, selectedKeys, onSelect: toggleSelected }
  const pendingCount = categorized.filter((m) => !catCache[emailMessageKey(m)]).length

  function tabCount(tab) {
    if (tab === 'configuration') return null
    if (tab === 'folders') return folderCount ?? '…'
    return new Set((tab === 'bymatter' ? filtered : messagesForCategory(tab)).map(emailMessageKey)).size
  }

  const bulkControls = (
<div className="mio-email-bulk">
                <label><input type="checkbox" aria-label="Select all visible emails" disabled={moving || drafting || !visibleKeys.size} checked={!!visibleKeys.size && [...visibleKeys].every(k => selectedKeys.has(k))} onChange={e => setSelectedKeys(current => { const next = new Set(current); for (const key of visibleKeys) e.target.checked ? next.add(key) : next.delete(key); return next })} /> Select visible</label>
                <span>{selectedMessages.length} selected {selectionSummary && `(${selectionSummary})`}</span>
                <button disabled={!assignmentReady || moving || drafting || !selectedMessages.length} onClick={() => moveMessages(selectedMessages)}>Move selected to Read</button>
                <button disabled={!archiveService || !assignmentReady || moving || drafting || !selectedMessages.length} onClick={() => openArchive(selectedMessages)}>Save selected PDFs</button>
                <button disabled={!assignmentReady || moving || drafting || !selectedMessages.length} onClick={() => draftReplies(selectedMessages)}>{drafting ? 'Drafting replies…' : 'Draft replies to selected'}</button>
                {!!selectedKeys.size && <button disabled={moving || drafting} onClick={() => setSelectedKeys(new Set())}>Clear selection</button>}
                <small>Each selected copy moves to Read in its own mailbox.</small>
              </div>
  )

  return (
    <div className="mio-email-dashboard">
      <div className="mio-email-header">
        <h2>Email Dashboard</h2>
        <label className="mio-email-new-from">New email from <select aria-label="New email from" value={newEmailAccount} onChange={event => setNewEmailAccount(event.target.value)}>{DEFAULT_MAILBOXES.map(account => <option key={account} value={account}>{account}</option>)}</select></label><button onClick={() => { setSelectedMessage(null); setComposing({ message: { id: 'new', accountEmail: newEmailAccount, subject: '', composeNew: true }, replyAll: false }) }}>New email</button>
        <button onClick={() => { setError(''); refresh() }} disabled={loading}>Refresh emails</button>
        <button disabled={!archiveService} onClick={() => openArchive([])}>Saved email PDFs</button>
        <button onClick={() => setShowSignatureSettings(true)}>Email signatures</button>
        <div className="mio-email-tabs" role="tablist">
          {VIEWS.map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'active' : ''} title={v === 'configuration' ? 'Mailbox settings' : v === 'folders' ? 'Emails in the current browsed folder' : 'Loaded emails matching the current dashboard filters'} onClick={() => setView(v)}>
              {v === 'alerts' ? 'Hearing & setting alerts' : v === 'voicemails' ? 'Voicemails' : v === 'system' ? 'E-filing and Research' : v === 'clients' ? 'From clients' : v === 'opposing' ? 'From opposing counsel' : v === 'folders' ? 'Browse folders' : v === 'suggested' ? 'Suggested for Read' : v === 'bymatter' ? 'By Matter' : v==='configuration'?'Mailbox settings':v==='settings'?'Need to set':CATEGORY_LABELS[v] || v}{tabCount(v) != null && ` (${tabCount(v)})`}
            </button>
          ))}
        </div>
      </div>

      <p className="mio-email-note">Tab counts show loaded emails with the current dashboard filters. Browse folders shows the selected folder’s total.</p>
      {billingRows.some(row => row.status === 'pending') && <p><button onClick={() => setShowBillingReview(true)}>Review email billing ({billingRows.filter(row => row.status === 'pending').length})</button></p>}
      {error && <div className="mio-email-error" role="alert">{error}</div>}
      {!loading && (status.accounts || []).filter(a => (a.missingScopes || []).some(scope => scope.toLowerCase().startsWith('mail.readwrite'))).map(a => <div key={a.accountEmail} className="mio-email-connection">Enable Move to Read for {mailboxLabel(a.accountEmail)}: <button disabled={connecting} onClick={() => connect(a.accountEmail)}>Reconnect Outlook with move permission</button></div>)}
      {Object.entries(readFolderChoices).map(([account, choices]) => <ReadFolderChoice key={account} account={account} choices={choices} onSave={folder => saveReadDestination(account, folder)} />)}
      {Object.entries(readDestinations).map(([account, folder]) => <p key={account} className="mio-email-note">{mailboxLabel(account)} → {folder.path} <button onClick={() => { const next = { ...readDestinations }; delete next[account]; setReadDestinations(next); try { localStorage.setItem(`mio-email-read-destinations-v1:${userId}`, JSON.stringify(next)) } catch {} }}>Change Read destination</button></p>)}
      {dashboardMessages.some(message => message.settingAlert && !message.settingReviewed) && <section className="mio-email-settings-banner" role="status"><strong>⚠ {dashboardMessages.filter(message => message.settingAlert && !message.settingReviewed).length} hearing / setting emails need review.</strong><button onClick={() => { setFilters({ matter: '', client: '', counsel: '', mailbox: '' }); setIncludeReviewedSettings(false); setView('alerts') }}>Review hearing & setting alerts</button><small>Verify the notice and date before calendaring. Sending a reply does not clear these alerts.</small></section>}
      {notice && <div className="mio-email-notice" role="status">{notice}</div>}
      {archiveNotice && <div className="mio-email-notice" role="status">{archiveNotice}</div>}
      {Object.keys(pendingFilings).length > 0 && <div className="mio-email-notice" role="status">{Object.keys(pendingFilings).length} conversation(s) still need filing to a matter folder. <button onClick={retryPendingFilings}>Retry filing</button></div>}
      {warnings.map((warning, i) => <div key={i} className="mio-email-error" role="alert">{warning.accountEmail}: {warning.error}</div>)}
      {!loading && !(status.accounts || []).length && (
        <div className="mio-email-connection" role="status">
          <strong>Connect Outlook to load your emails</strong>
          <p>No Microsoft mailbox is connected to this dashboard yet. Sign in with ben@beveridgelawfirm.com to load your Inbox and any shared mailboxes you can access.</p>
          <button disabled={connecting} onClick={() => connect(DEFAULT_MAILBOXES[0])}>{connecting ? 'Opening Microsoft sign-in…' : 'Connect Outlook'}</button>
        </div>
      )}

      {loading ? (
        <p className="mio-email-loading">Loading email dashboard…</p>
      ) : (
        <>
          {view === 'configuration' ? (
            <SettingsView
              status={status}
              folders={folders}
              settings={settings}
              onConnect={connect}
              onDisconnect={disconnect}
              onSave={saveFolderSelections}
            />
          ) : view === 'folders' ? (
            <>{bulkControls}<FolderBrowser totalCount={folderCount} onCountChange={setFolderCount} accounts={DEFAULT_MAILBOXES} messages={browserMessages} onMessages={setBrowserMessages} onContextChange={() => setSelectedKeys(new Set())} renderRow={message => <MessageRow {...rowActions} key={emailMessageKey(message)} message={categorized.find(m => emailMessageKey(m) === emailMessageKey(message)) || { ...message, categories: [] }} showCategories={false} resolutions={resolutions} onOpen={openMessage} onToggle={resolveCategory} />} /></>
          ) : (
            <>
              {bulkControls}
              <div className="mio-email-filters">
                <select aria-label="Filter mailbox" value={filters.mailbox} onChange={e => setFilters(f => ({ ...f, mailbox: e.target.value }))}><option value="">All mailboxes</option>{DEFAULT_MAILBOXES.map(account => <option key={account} value={account}>{mailboxLabel(account)} — {account}</option>)}</select>
                <select value={filters.matter} onChange={(e) => setFilters((f) => ({ ...f, matter: e.target.value }))}>
                  <option value="">All matters</option>
                  {filterOptions.matters.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <select value={filters.client} onChange={(e) => setFilters((f) => ({ ...f, client: e.target.value }))}>
                  <option value="">All clients</option>
                  {filterOptions.clients.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <select value={filters.counsel} onChange={(e) => setFilters((f) => ({ ...f, counsel: e.target.value }))}>
                  <option value="">All opposing counsel</option>
                  {filterOptions.counsel.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <span className="mio-email-note">
                  {view === 'suggested' ? (reviewing ? reviewProgress : reviewProgress || (unreviewedCount ? `${unreviewedCount} emails not yet reviewed for Read` : 'All loaded emails reviewed for Read')) : !messages.length ? 'No emails loaded' : classifying ? 'Classifying…' : pendingCount ? `${pendingCount} not classified` : 'Email categories up to date'}
                </span>
              </div>

              {view === 'alerts' && <div className="mio-email-setting-help"><p>Review notices, proposed settings, and setting changes. Dates shown are quoted from the email; verify the year, time and attachments. No calendar event is created automatically.</p><label><input type="checkbox" checked={includeReviewedSettings} onChange={event => setIncludeReviewedSettings(event.target.checked)} /> Include reviewed alerts</label></div>}
              {view === 'suggested' && <div className="mio-email-read-review"><button disabled={reviewing || !categorized.length} onClick={() => reviewEmails(true)}>{reviewing ? 'Reviewing emails…' : 'Review emails again'}</button><p role="status">{reviewProgress || 'Checking which emails need no action.'}</p>{reviewWarning && <p className="mio-email-warn" role="status">{reviewWarning}</p>}</div>}
              {view === 'system' ? <SystemEmailView items={messagesForCategory('system')} rowActions={rowActions} resolutions={resolutions} onOpen={openMessage} onToggle={resolveCategory} /> : view === 'bymatter' ? (
                <ByMatterView groups={matterGroups} resolutions={resolutions} onOpen={openMessage} onToggle={resolveCategory} rowActions={rowActions} />
              ) : (
                <CategoryView
                  rowActions={rowActions}
                  reviewPending={reviewing}
                  category={view}
                  items={messagesForCategory(view)}
                  resolutions={resolutions}
                  onOpen={openMessage}
                  onToggle={resolveCategory}
                  drafts={drafts}
                  onDraft={draftFor}
                  onClassifyMore={() => classifyPending()}
                  pendingCount={['suggested', 'clients', 'opposing', 'voicemails', 'alerts'].includes(view) ? 0 : pendingCount}
                />
              )}
            </>
          )}
        </>
      )}

      {showSignatureSettings && <EmailSignatureSettings db={supabase} userId={userId} initialAccount={newEmailAccount} onClose={() => setShowSignatureSettings(false)} />}
      {composing && <ReplyComposer signatureLoaded={signatureLoaded} signatureError={signatureError} signature={signatures[composing.message.accountEmail]} key={`${composing.message.accountEmail}:${composing.message.id}`} suggestReply={!!composing.suggestReply} moveAfterSend={!!composing.moveAfterSend} contacts={composeContacts} composeNew={!!composing.message.composeNew} userId={userId} message={composing.message} replyAll={composing.replyAll} initialText={composing.moveAfterSend && !composing.suggestReply ? '' : drafts[emailMessageKey(composing.message)] || ''} onConnect={connect} onClose={() => setComposing(null)} onSubmitted={handleReplySubmitted} />}
      {postReplyMove && <PostReplyMove message={postReplyMove} moving={moving} error={error} choices={readFolderChoices[postReplyMove.accountEmail] || []} onSaveFolder={folder => saveReadDestination(postReplyMove.accountEmail, folder)} onMove={() => moveRepliedOriginal(postReplyMove)} onKeep={finishReplyWithoutMove} />}
      {showBillingReview && archiveMessages === null && !postReplyMove && <EmailBillingReview rows={billingRows} matters={matchingMatters} onChange={setBillingRows} onApprove={async context => {
        const result = await onApproveBilling(context)
        const source = [...messages, ...browserMessages].find(item => item.accountEmail === context.source_email_account && (item.id === context.source_email_message_id || item.internetMessageId && item.internetMessageId === context.source_email_internet_message_id))
        if (source) {
          try { await syncConversation(source, context.matter_id) }
          catch(error) { retainFiling(source,context.matter_id,error.message);setArchiveNotice(`Billing saved; conversation filing needs retry: ${error.message}`) }
        } else {
          const saved = await archiveService?.list().catch(() => [])
          if (!saved?.some(item => item.matter_id === context.matter_id && item.payload.accountEmail === context.source_email_account && item.payload.internetMessageId === String(context.source_email_internet_message_id || '').toLowerCase())) setArchiveNotice('Billing saved. The source email is no longer loaded; open it in Browse folders to file its conversation if it is not already on the filing retry list.')
        }
        return result
      }} defaultsFor={billingDefaultsFor} onClose={() => setShowBillingReview(false)} />}
      {archiveMessages !== null && archiveService && <EmailArchive messages={archiveMessages} matters={matchingMatters} service={archiveService} defaultsFor={archiveDefaultsFor} onSaved={archivedEmail} onClose={() => setArchiveMessages(null)} />}
      {timeMessage && <MatterTimePicker message={timeMessage} matters={matchingMatters} onClose={() => setTimeMessage(null)} onChoose={matterId => { addTime(timeMessage, matterId); setTimeMessage(null) }} />}
      {selectedMessage && (
        <MessageDetail
          assignmentControl={<EmailAssignment message={categorized.find(m => emailMessageKey(m) === emailMessageKey(selectedMessage)) || selectedMessage} options={assignmentOptions} peopleFor={peopleFor} onAssign={assignEmail} onAddPerson={onAddCasePerson} busy={!assignmentReady || assignmentBusy[assignmentKey(selectedMessage)]} error={assignmentErrors[assignmentKey(selectedMessage)]} />}
          onArchive={() => openArchive([categorized.find(m => emailMessageKey(m) === emailMessageKey(selectedMessage)) || selectedMessage])}
          message={selectedMessage}
          categorizedMessage={categorized.find((m) => emailMessageKey(m) === emailMessageKey(selectedMessage)) || selectedMessage}
          resolutions={resolutions}
          drafts={drafts}
          onReviewSetting={reviewSetting}
          onReply={openReply}
          onToggle={resolveCategory}
          onDraft={draftFor}
          onClose={() => { ++openRef.current; setSelectedMessage(null) }}
          onMove={() => moveMessages([selectedMessage])}
          onTime={() => addTime(categorized.find(m => emailMessageKey(m) === emailMessageKey(selectedMessage)) || selectedMessage)}
          moving={moving}
          actionError={error}
          onEditDraft={body => setDrafts(current => ({ ...current, [emailMessageKey(selectedMessage)]: body }))}
        />
      )}
    </div>
  )
}

function SettingsView({ status, folders, settings, onConnect, onDisconnect, onSave }) {
  const [draftSelections, setDraftSelections] = useState({})
  const connected = new Set((status.accounts || []).map((a) => a.accountEmail))

  function accountFolders(account) {
    const found = folders.find((f) => f.accountEmail === account)
    const list = [...((found && found.folders) || [])]
    const ids = new Set(list.map((f) => f.id))
    if (!ids.has('inbox')) list.unshift({ id: 'inbox', name: 'Inbox', childFolderCount: 0, accountEmail: account })
    return list
  }

  function isChecked(account, folderId) {
    const sel = draftSelections[account] !== undefined ? draftSelections[account] : (Object.hasOwn(settings, account) ? settings[account] : ['inbox'])
    return sel.includes(folderId)
  }

  function toggle(account, folderId) {
    const current = draftSelections[account] !== undefined ? draftSelections[account] : (Object.hasOwn(settings, account) ? settings[account] : ['inbox'])
    const next = current.includes(folderId) ? current.filter((id) => id !== folderId) : [...current, folderId]
    setDraftSelections((d) => ({ ...d, [account]: next }))
  }

  function save(account) {
    const sel = draftSelections[account] !== undefined ? draftSelections[account] : (Object.hasOwn(settings, account) ? settings[account] : ['inbox'])
    const selections = sel.map((folderId) => {
      const f = accountFolders(account).find((x) => x.id === folderId)
      return { folderId, folderName: f ? f.name : folderId, enabled: true }
    })
    onSave(account, selections)
  }

  return (
    <div className="mio-email-settings">
      <p className="mio-email-help">
        Connect the mailboxes that should feed the dashboard, then tick the inboxes and subfolders to include.
        Selected folders control which messages appear; none, one, or any combination is allowed.
      </p>
      {DEFAULT_MAILBOXES.map((account) => {
        const isConnected = connected.has(account)
        const missing = ((status.accounts || []).find((a) => a.accountEmail === account) || {}).missingScopes || []
        return (
          <div key={account} className="mio-email-mailbox">
            <div className="mio-email-mailbox-head">
              <span className="mio-email-mailbox-name">{account}</span>
              {isConnected ? (
                <>
                  <span className="mio-email-connected">Connected</span>
                  <button onClick={() => onDisconnect(account)}>Disconnect</button>
                </>
              ) : (
                <button onClick={() => onConnect(account)}>Connect</button>
              )}
            </div>
            {isConnected && missing.length > 0 && (
              <div className="mio-email-warn">
                Additional Outlook permissions needed: {missing.join(', ')}. <button onClick={() => onConnect(account)}>Reconnect</button>
              </div>
            )}
            {isConnected && (
              <div className="mio-email-folders">
                {accountFolders(account).map((folder) => (
                  <label key={folder.id} className="mio-email-folder">
                    <input type="checkbox" checked={isChecked(account, folder.id)} onChange={() => toggle(account, folder.id)} />
                    {folder.name}
                  </label>
                ))}
                <div className="mio-email-folder-actions">
                  <button onClick={() => save(account)}>Save folders</button>
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function CategoryView({ reviewPending, rowActions, category, items, resolutions, onOpen, onToggle, drafts, onDraft, onClassifyMore, pendingCount }) {
  return (
    <div className="mio-email-list">
      <div className="mio-email-list-head">
        <span>{category === 'alerts' ? 'Hearing & setting alerts' : category === 'voicemails' ? 'Voicemails' : category === 'clients' ? 'From clients' : category === 'opposing' ? 'From opposing counsel' : category === 'suggested' ? 'Suggested for Read' : CATEGORY_LABELS[category] || category} ({items.length})</span>
        {pendingCount > 0 && <button onClick={onClassifyMore}>Classify more…</button>}
      </div>
      {['clients', 'opposing'].includes(category) && <p className="mio-email-help">Matches the sender’s address to {category === 'clients' ? 'your clients' : 'opposing attorneys'} linked to your matters. Add missing addresses in the client record or Litigation Parties by Matter.</p>}
      {category === 'suggested' && <p className="mio-email-help">Read means no action needed. Review the reasons below; nothing moves until you choose Move to Read.</p>}
      {!items.length && <p className="mio-email-empty">{category === 'suggested' ? reviewPending ? 'Reviewing loaded emails for Read…' : 'No clear no-action candidates in the loaded emails. Use Review emails again to recheck.' : 'No messages in this section.'}</p>}
      {items.map((message) => (
        <MessageRow {...rowActions} key={emailMessageKey(message)} message={message} resolutions={resolutions} onOpen={onOpen} onToggle={onToggle} drafts={drafts} onDraft={onDraft} />
      ))}
    </div>
  )
}

function ByMatterView({ groups, resolutions, onOpen, onToggle, rowActions }) {
  if (!groups.length) return <p className="mio-email-empty">No messages to group by matter.</p>
  const idFor = key => `email-matter-${encodeURIComponent(key)}`
  return <div className="mio-email-matter-layout">
    <FloatingContents title="Matters" label="Email matter contents">
      {groups.map(group => <a key={group.key} href={`#${idFor(group.key)}`} onClick={e => { e.preventDefault(); document.getElementById(idFor(group.key))?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>
        <strong>{group.clientName || (group.key === '__unassigned__' ? 'Unassigned emails' : 'Client not linked')}</strong><span>{group.key === '__unassigned__' ? 'No matter matched' : group.name}</span><small>{new Set(group.topics.flatMap(t => t.items.map(emailMessageKey))).size} emails</small>
      </a>)}
    </FloatingContents>
    <div className="mio-email-bymatter">
      {groups.map(group => <section key={group.key} id={idFor(group.key)} className="mio-email-matter">
        <h3 className="mio-email-matter-name">{group.clientName && <strong>{group.clientName}</strong>}<span>{group.name}</span></h3>
        {group.topics.map(({ topic, items }) => <div key={topic} className="mio-email-topic">
          <h4 className="mio-email-topic-name">{topic} ({items.length})</h4>
          {items.map(message => <MessageRow {...rowActions} key={`${emailMessageKey(message)}:${topic}`} message={message} resolutions={resolutions} onOpen={onOpen} onToggle={onToggle} onTime={m => rowActions.onTime(m, group.key.startsWith('__') ? '' : group.key)} />)}
        </div>)}
      </section>)}
    </div>
  </div>
}

function CategoryBadges({ message, resolutions, onToggle }) {
  return (
    <div className="mio-email-badges">
      {message.categories.map((category) => {
        const state = categoryStatesFor(message, [category], resolutions)[0]
        return (
          <label key={category} className={`mio-email-badge ${state.resolved ? 'resolved' : 'open'}`}>
            <input type="checkbox" checked={Boolean(state.resolved)} onChange={(e) => onToggle(message, category, e.target.checked)} />
            {labelFor(category)}
            {message.topics && message.topics[category] ? ` — ${message.topics[category]}` : ''}
          </label>
        )
      })}
    </div>
  )
}

function messageDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value || '—' : date.toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' })
}

function MessageRow({ assignmentReady = true, assignmentOptions, peopleFor, onAssign, onAddPerson, assignmentBusy = {}, assignmentErrors = {}, onArchive, onReviewSetting, onReply, message, resolutions, onOpen, onToggle, onDraft, onMove, onTime, moving, selectedKeys, onSelect, showCategories = true }) {
  const reason = readSuggestion(message, resolutions)
  return <div className={`mio-email-row ${message.settingAlert && !message.settingReviewed ? 'mio-email-setting-flagged' : ''}`}>
    <input type="checkbox" className="mio-email-row-select" aria-label={`Select ${message.subject || '(no subject)'} in ${mailboxLabel(message.accountEmail)}`} checked={selectedKeys?.has(emailMessageKey(message)) || false} disabled={moving} onChange={e => onSelect(message, e.target.checked)} />
    <div className="mio-email-message-cell"><button className="mio-email-row-main" onClick={() => onOpen(message)}>
      <span className="mio-email-subject">{message.subject || '(no subject)'}</span>
      <span className="mio-email-meta">{message.from} · {messageDate(message.receivedDateTime)}</span>
      {message.bodyPreview && <span className="mio-email-preview">{message.bodyPreview}</span>}
      {message.matches?.length > 0 && <small className="mio-email-match">{message.matches.map(m => `${m.clientName} — ${m.matterName}${m.causeNumber ? ` · ${m.causeNumber}` : ''}`).join(' / ')}</small>}
      {message.settingAlert && <span className={`mio-email-setting-stamp ${message.settingReviewed ? 'reviewed' : message.settingAlert.level}`}><strong>⚠ {message.settingReviewed ? 'Setting alert reviewed' : message.settingAlert.title}</strong><span>{[...message.settingAlert.dates, ...message.settingAlert.times].join(' · ') || 'Date/time not clear — open the email and attachments.'}</span></span>}
      {message.responseSentAt && <span className="mio-email-response-stamp" aria-label={`Response sent on ${messageDate(message.responseSentAt)} Central`}>✓ Response sent on {messageDate(message.responseSentAt)} Central</span>}
      {message.hasReplyDraft && <small className="mio-email-suggestion">Reply drafted — open to review</small>}
      {reason && <small className="mio-email-suggestion">Suggested for Read: {reason}</small>}
    </button>
    {onAssign && <EmailAssignment message={message} options={assignmentOptions} peopleFor={peopleFor} onAssign={onAssign} onAddPerson={onAddPerson} busy={!assignmentReady || assignmentBusy[assignmentKey(message)]} error={assignmentErrors[assignmentKey(message)]} />}
    </div>
    <div className="mio-email-account-column"><small>Account</small><strong>{mailboxLabel(message.accountEmail)}</strong><span>{message.accountEmail}</span></div>
    <div className="mio-email-folder-column"><small>Folder</small><span>{message.folderName || (message.folderId?.toLowerCase() === 'inbox' ? 'Inbox' : 'Unknown folder')}</span></div>
    <div className="mio-email-row-actions">{message.settingAlert && <button className="mio-email-setting-review-button" onClick={() => onReviewSetting(message, !message.settingReviewed)}>{message.settingReviewed ? 'Reopen setting alert' : 'Mark setting reviewed'}</button>}
      {showCategories && <CategoryBadges message={message} resolutions={resolutions} onToggle={onToggle} />}
      <div className="mio-email-action-buttons">{onArchive && <button disabled={moving} onClick={() => onArchive(message)}>Save PDF</button>}<button disabled={moving} onClick={() => onReply(message)}>Reply</button><button disabled={moving} onClick={() => onReply(message, false, true)}>Reply and move to Read</button><button disabled={moving} onClick={() => onReply(message, false, true, true)}>Draft reply and move to Read</button><button disabled={moving} onClick={() => onMove(message)} title={`Move only this copy to ${message.accountEmail} → Read`}>Move to Read</button><button onClick={() => onTime(message)}>◷ Time</button>{onDraft && <button disabled={moving} onClick={() => onDraft(message)}>Draft reply</button>}</div>
    </div>
  </div>
}

function MessageDetail({ assignmentControl, onArchive, onReviewSetting, onReply, message, categorizedMessage, resolutions, drafts, onToggle, onDraft, onClose, onMove, onTime, moving, actionError, onEditDraft }) {
  const panel = useRef(null)
  const [downloading, setDownloading] = useState('')
  const [downloadError, setDownloadError] = useState('')
  async function downloadAttachment(attachment) {
    setDownloading(attachment.id); setDownloadError('')
    try {
      const blob = await emailClient.downloadAttachment(message.id, message.accountEmail, attachment.id)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url; link.download = attachment.name || 'attachment'
      document.body.appendChild(link); link.click(); link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (error) { setDownloadError(error.message || 'Could not download attachment.') }
    finally { setDownloading('') }
  }
  const doc = useMemo(() => message.body && (message.bodyType?.toLowerCase() === 'html' || /<\/?(?:html|div|p|table|br)\b/i.test(message.body)) ? emailDocument(message.body) : '', [message.body, message.bodyType])
  useEffect(() => {
    const previous = document.activeElement
    panel.current?.focus()
    const handler = e => {
      if (e.key === 'Escape' && !moving) onClose()
      if (e.key === 'Tab') {
        const nodes = [...panel.current.querySelectorAll('button:not(:disabled),a[href],iframe')]
        const first = nodes[0], last = nodes.at(-1)
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
      }
    }
    const oldOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', handler)
    return () => { document.removeEventListener('keydown', handler); document.body.style.overflow = oldOverflow; previous?.focus?.() }
  }, [onClose, moving])
  const draft = drafts[emailMessageKey(message)]
  return createPortal(<div className="mio-email-detail" onMouseDown={e => { if (e.target === e.currentTarget && !moving) onClose() }}>
    <section className="mio-email-reader" role="dialog" aria-modal="true" aria-label={message.subject || 'Email'} tabIndex={-1} ref={panel}>
      <header className="mio-email-reader-header"><div><span className="mio-email-mailbox-chip">{mailboxLabel(message.accountEmail)} mailbox</span><h2>{message.subject || '(no subject)'}</h2></div><button onClick={onClose}>Close</button></header>
      <div className="mio-email-reader-meta"><dl><dt>From</dt><dd>{message.from || '—'}</dd><dt>To</dt><dd>{(message.to || []).join(', ') || '—'}</dd>{message.cc?.length > 0 && <><dt>Cc</dt><dd>{message.cc.join(', ')}</dd></>}<dt>Received</dt><dd>{messageDate(message.receivedDateTime)} Central</dd><dt>Mailbox</dt><dd>{message.accountEmail}</dd><dt>Folder</dt><dd>{message.folderName || 'Unknown folder'}</dd></dl></div>
      <section className="mio-email-reader-attachments" aria-label="Attachments">
        <strong>Attachments</strong>
        {message.loadingBody ? <span>Loading attachments…</span> : message.attachmentError ? <span role="alert">{message.attachmentError}</span> : message.attachments?.length ? <ul>{message.attachments.map(file => <li key={file.id}><span>{file.name} {file.size ? `(${(file.size / 1024).toFixed(0)} KB)` : ''}</span><button disabled={Boolean(downloading)} onClick={() => downloadAttachment(file)}>{downloading === file.id ? 'Downloading…' : 'Download'}</button></li>)}</ul> : <span>{message.hasAttachments ? 'No downloadable attachments found.' : 'None'}</span>}
        {downloadError && <p role="alert">{downloadError}</p>}
      </section>
      <div className="mio-email-reader-content">
        {message.loadingBody ? <p role="status">Loading email…</p> : message.bodyError ? <p role="alert">Could not load the full email: {message.bodyError}</p> : doc ? <><p className="mio-email-note">External images are blocked.</p><iframe title="Email content" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={doc} /></> : <div className="mio-email-plain">{message.body || message.bodyPreview || '(no body)'}</div>}
        {draft && <section className="mio-email-reply"><h3>Suggested reply</h3><textarea aria-label="Edit suggested reply" value={draft} onChange={e => onEditDraft(e.target.value)} /></section>}
      {assignmentControl}
      {actionError && <p className="mio-email-error" role="alert">{actionError}</p>}
      {categorizedMessage.settingAlert && <section className={`mio-email-setting-detail ${categorizedMessage.settingReviewed ? 'reviewed' : categorizedMessage.settingAlert.level}`}><strong>⚠ {categorizedMessage.settingReviewed ? 'Setting alert reviewed' : categorizedMessage.settingAlert.title}</strong><p>{[...categorizedMessage.settingAlert.dates, ...categorizedMessage.settingAlert.times].join(' · ') || 'Date/time not clear. Review the email and any notice attachment.'}</p><p>{categorizedMessage.settingAlert.context}</p><small>{categorizedMessage.settingAlert.scope}</small><button onClick={() => onReviewSetting(categorizedMessage, !categorizedMessage.settingReviewed)}>{categorizedMessage.settingReviewed ? 'Reopen setting alert' : 'Mark setting reviewed'}</button></section>}
      <div className="mio-email-reader-tools">{onArchive && <button disabled={moving || message.loadingBody} onClick={onArchive}>Save PDF to client file</button>}<button disabled={message.loadingBody} onClick={() => onReply(message)}>Reply</button><button disabled={moving || message.loadingBody} onClick={() => onReply(message, false, true)}>Reply and move to Read</button><button disabled={moving || message.loadingBody} onClick={() => onReply(message, false, true, true)}>Draft reply and move to Read</button><button disabled={message.loadingBody} onClick={() => onReply(message, true)}>Reply all</button><button disabled={moving || message.loadingBody} onClick={() => onReply(message, true, true)}>Reply all and move to Read</button><button disabled={moving || message.loadingBody} onClick={onMove}>Move to Read · {mailboxLabel(message.accountEmail)}</button><button onClick={onTime}>◷ Add time</button><button onClick={() => onDraft(categorizedMessage)}>Suggest a reply</button></div>
      <div className="mio-email-reader-categories"><CategoryBadges message={{ ...categorizedMessage, categories: categorizedMessage.categories || [] }} resolutions={resolutions} onToggle={onToggle} /></div>
      </div>
    </section>
  </div>, document.body)
}

function MatterTimePicker({ message, matters, onClose, onChoose }) {
  const [matterId, setMatterId] = useState('')
  const matches = new Set((message.matches || []).map(m => m.matterId))
  const choices = [...matters].sort((a, b) => Number(matches.has(String(b.id))) - Number(matches.has(String(a.id))))
  return createPortal(<div className="mio-email-time-picker"><section role="dialog" aria-modal="true" aria-label="Choose matter for time"><h3>Add time for this email</h3><p>Choose the matter. The time form will start at 0.1 hours with “Respond to matter email”; both are editable.</p><label>Matter<select value={matterId} onChange={e => setMatterId(e.target.value)}><option value="">Choose a matter…</option>{choices.map(m => <option key={m.id} value={m.id}>{clientNameFor(m)} — {matterDisplayName(m)}</option>)}</select></label><button disabled={!matterId} onClick={() => onChoose(matterId)}>Continue to time entry</button><button onClick={onClose}>Cancel</button></section></div>, document.body)
}

function ReadFolderChoice({ account, choices, onSave }) {
  const [folderId, setFolderId] = useState('')
  return <section className="mio-email-read-destination" aria-label={`Choose Read folder for ${mailboxLabel(account)}`}><h3>Choose the Read folder for {mailboxLabel(account)}</h3><p>Several folders share this name. Choose the destination by its path; the failed emails remain selected.</p><select aria-label={`Read folder for ${mailboxLabel(account)}`} value={folderId} onChange={e => setFolderId(e.target.value)}><option value="">Choose a Read folder…</option>{choices.map(f => <option key={f.id} value={f.id}>{f.path}</option>)}</select><button disabled={!folderId} onClick={() => onSave(choices.find(f => f.id === folderId))}>Save Read destination</button></section>
}

function SystemEmailView({ items, rowActions, resolutions, onOpen, onToggle }) {
  const sections = [{ key: 'efile', title: 'E-file' }, { key: 'research', title: 'Research' }]
  return <div className="mio-email-system-layout"><FloatingContents title="E-filing and Research" label="E-filing and Research contents">
    {sections.map(section => <a key={section.key} href={`#email-system-${section.key}`} onClick={event => contentsJump(event, `email-system-${section.key}`)}><strong>{section.title}</strong><small>{items.filter(m => systemEmailSection(m) === section.key).length} emails</small></a>)}
  </FloatingContents><div>{sections.map(section => {
    const emails = items.filter(m => systemEmailSection(m) === section.key)
    return <section id={`email-system-${section.key}`} key={section.key} className="mio-email-system-section"><h3>{section.title} ({emails.length})</h3>{!emails.length && <p>No {section.title === 'E-file' ? 'e-filing notices' : 'research alerts'} in the selected dashboard folders.</p>}{emails.map(message => <MessageRow {...rowActions} key={emailMessageKey(message)} message={message} resolutions={resolutions} onOpen={onOpen} onToggle={onToggle} />)}</section>
  })}</div></div>
}

function PostReplyMove({ message, moving, error, choices, onSaveFolder, onMove, onKeep }) {
  const panel = useRef(null)
  useEffect(() => {
    const previous = document.activeElement, overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'; panel.current?.focus()
    function trap(event) {
      if (event.key !== 'Tab') return
      const controls = [...panel.current.querySelectorAll('button:not(:disabled),select:not(:disabled)')]
      if (!controls.length) { event.preventDefault(); return }
      if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === panel.current)) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus() }
    }
    const node = panel.current; node.addEventListener('keydown', trap)
    return () => { node.removeEventListener('keydown', trap); document.body.style.overflow = overflow; previous?.focus?.() }
  }, [])
  return createPortal(<div className="mio-email-post-reply"><section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Move original email after replying"><h2>Move the original email to Read?</h2><p>Your reply was submitted to Outlook. Move <strong>{message.subject || '(no subject)'}</strong> to Read in <strong>{message.accountEmail}</strong>?</p><p className="mio-email-note">Replying and moving together use one six-minute billing-review entry.</p>{moving && <p role="status">Moving the original email…</p>}{error && <p className="mio-email-error" role="alert">{error}</p>}{choices.length > 0 && <ReadFolderChoice account={message.accountEmail} choices={choices} onSave={onSaveFolder} />}<div><button disabled={moving || choices.length > 0} onClick={onMove}>Move original to Read</button><button disabled={moving} onClick={onKeep}>Keep in current folder</button></div></section></div>, document.body)
}
