import fs from 'node:fs'
const app=fs.readFileSync(new URL('./src/mioFinanceReviewApp.inc',import.meta.url),'utf8')
function once(code,from,to,label){if(code.split(from).length!==2)throw Error(`V314 ${label}: source anchor not unique`);return code.replace(from,to)}
function editFunction(code,name,edit){const re=new RegExp('  (?:async )?function '+name+'\\('),match=re.exec(code);if(!match)throw Error(`V314 missing ${name}`);const start=match.index,next=/\n {2}(?:async )?function /.exec(code.slice(start+match[0].length));if(!next)throw Error(`V314 missing end ${name}`);const end=start+match[0].length+next.index;return code.slice(0,start)+edit(code.slice(start,end))+code.slice(end)}
export default function financeReview(){return {name:'mio-v314-finance-review',enforce:'pre',transform(source,id){if(!id.split('?')[0].replaceAll('\\','/').endsWith('/src/App.jsx'))return null
 let code="import {microsoftClient,microsoftRedirectResult} from './mioMicrosoftConnection.js'\nimport MioReplenishmentReview from './MioReplenishmentReview.jsx'\nimport MioReplenishmentMatterSettings from './MioReplenishmentMatterSettings.jsx'\nimport {loadReplenishmentSettings,saveReplenishmentSettings} from './mioReplenishmentSettings.js'\nimport {sectionAReplenishmentEligibility} from './mioReplenishmentHandoff.js'\nimport {classifyReplenishmentMatter,overrideAllowed,calculateReplenishmentCents} from './mioReplenishmentTabs.js'\nimport {assertCurrentTrustLedger} from './mioReplenishmentPostLedger.js'\nimport {replenishmentFingerprint,claimReplenishmentSend,finishReplenishmentClaim,releaseUnstartedReplenishmentClaim} from './mioReplenishmentClaims.js'\nimport {passesTrustMinimum,compareInvoiceRows,replenishmentCandidate,replenishmentPlan,operatingPaymentMarkers,scanLawPayPages,auditLawPayRecords,lawPayReconciliationMessage,bulkInvoiceActionEligibility,lawPayAccountLabel} from './mioFinanceReview.js'\nimport {lawPayAttributionEntry,lawPayAttributionState,lawPayAttributionSummary,duplicateLawPayAttribution,lawPayTransactionId,accountKind,transactionMoneyOut} from './mioLawPayAttribution.js'\n"+source
 code=once(code,"  const [serviceGraphAuth, setServiceGraphAuth] = useState(() => {\n    try { return JSON.parse(localStorage.getItem('caseMioServiceGraphAuth') || 'null') || { connected: false, account: null } }\n    catch { return { connected: false, account: null } }\n  })","  const [serviceGraphAuth, setServiceGraphAuth] = useState({ connected: false, account: null })\n  const [microsoftConnectionError, setMicrosoftConnectionError] = useState('')",'session-scoped Microsoft connection')
 code=once(code,"      caseMioServiceGraphAuth: { setter: setServiceGraphAuth, kind: 'object', fallback: { connected: false, account: null } },\n",'', 'do not hydrate Microsoft browser session from cloud')
 code=once(code,"  useEffect(() => {\n    try { saveMioStateKey('caseMioServiceGraphAuth', JSON.stringify(serviceGraphAuth)) } catch {}\n  }, [serviceGraphAuth])\n",'', 'do not cloud-save browser Microsoft session')
 code=editFunction(code,'getServiceMsalApp',()=>`  async function getServiceMsalApp() {
    const clientId = (serviceGraphConfig.clientId || '').trim()
    if (!clientId) throw new Error('Enter the Microsoft Application (client) ID in Service Email Settings first.')
    const config = { clientId, authority: serviceGraphAuthority(), redirectUri: serviceGraphRedirectUri() }
    return microsoftClient(config, async () => {
      const msalLib = await loadMicrosoftMsalScript()
      const app = new msalLib.PublicClientApplication({
        auth: { ...config, navigateToLoginRequestUrl: false },
        system: { allowNativeBroker: false },
        cache: { cacheLocation: 'sessionStorage', storeAuthStateInCookie: false }
      })
      await app.initialize()
      return app
    })
  }
`)
 const authStart=code.indexOf('useEffect(() => {\n  async function finishMicrosoftRedirectSignIn() {')
 const authEnd=code.indexOf(' async function connectMicrosoftGraph() {',authStart)
 if(authStart<0||authEnd<authStart)throw Error('V314 Microsoft redirect effects changed')
 code=code.slice(0,authStart)+`useEffect(() => {
  let cancelled = false
  async function restoreMicrosoftGraphConnection() {
    try {
      const clientId = (serviceGraphConfig.clientId || '').trim()
      if (!clientId) return
      const config = { clientId, authority: serviceGraphAuthority(), redirectUri: serviceGraphRedirectUri() }
      const app = await getServiceMsalApp()
      const {result} = await microsoftRedirectResult(config, () => app)
      const account = result?.account || app.getActiveAccount() || app.getAllAccounts()[0]
      if (cancelled) return
      if (!account) {
        if (sessionStorage.getItem('caseMioMicrosoftReturnHash')) throw new Error('Microsoft returned without an account. Please reconnect and choose the billing-enabled account.')
        return
      }
      app.setActiveAccount(account)
      // An account alone is insufficient: sending requires a usable Graph token.
      const token = result?.accessToken ? result : await app.acquireTokenSilent({ scopes: serviceGraphScopes, account })
      if (!token?.accessToken || cancelled) throw new Error('Microsoft did not provide an email access token.')
      setServiceGraphAuth({connected:true,account:{username:account.username||'',name:account.name||''},connected_at:new Date().toISOString()})
      setMicrosoftConnectionError('')
      setServiceGraphConfig(current=>({...current,mode:'live'}))
      const returnHash=sessionStorage.getItem('caseMioMicrosoftReturnHash')
      if(returnHash){
        sessionStorage.removeItem('caseMioMicrosoftReturnPage')
        sessionStorage.removeItem('caseMioMicrosoftReturnHash')
        window.history.replaceState(null,'',returnHash)
        setPage(returnHash.replace(/^#/,'').split('?')[0]||'service_inbox')
      }
      setServiceEmailScanNote('Connected to Microsoft as '+(account.username||account.name||'signed-in user')+'.')
    } catch(error) {
      if(cancelled)return
      console.error('Microsoft redirect sign-in failed:',error)
      setServiceGraphAuth({connected:false,account:null})
      setMicrosoftConnectionError('Microsoft sign-in failed: '+(error.message||error))
      setServiceEmailScanNote('Microsoft sign-in failed: '+(error.message||error))
    } finally { if(!cancelled)setServiceGraphBusy(false) }
  }
  restoreMicrosoftGraphConnection()
  return()=>{cancelled=true}
}, [])
`+code.slice(authEnd).replace(/^ async function connectMicrosoftGraph\(\)/,'  async function connectMicrosoftGraph()')
 code=editFunction(code,'connectMicrosoftGraph',part=>{
   part=once(part,'    clearLegacyMicrosoftMsalCache()\n    clearMicrosoftInteractionState()\n    const app = await getServiceMsalApp()',`    setMicrosoftConnectionError('')
    const clientId = (serviceGraphConfig.clientId || '').trim()
    const config = { clientId, authority: serviceGraphAuthority(), redirectUri: serviceGraphRedirectUri() }
    const app = await getServiceMsalApp()
    await microsoftRedirectResult(config, () => app)`,'complete previous redirect before login')
   return once(part,"    setServiceGraphAuth({ connected: false, account: null })\n    setServiceEmailScanNote(`Microsoft connection failed: ${error.message || error}`)","    setServiceGraphAuth({ connected: false, account: null })\n    setMicrosoftConnectionError(`Microsoft connection failed: ${error.message || error}`)\n    setServiceEmailScanNote(`Microsoft connection failed: ${error.message || error}`)",'show auth error')
 })
 code=editFunction(code,'getMicrosoftGraphToken',part=>{
   part=once(part,'    const app = await getServiceMsalApp()\n    await app.handleRedirectPromise().catch(() => null)',`    const clientId = (serviceGraphConfig.clientId || '').trim()
    const config = { clientId, authority: serviceGraphAuthority(), redirectUri: serviceGraphRedirectUri() }
    const app = await getServiceMsalApp()
    await microsoftRedirectResult(config, () => app)`,'share redirect result')
   part=part.replaceAll('      clearMicrosoftInteractionState()\n','')
   return once(part,"      if (!allowInteractive) {\n        throw new Error('Microsoft sign-in expired or needs consent. Click Connect / Reconnect Microsoft, finish Microsoft sign-in, then run the scan again.')", "      if (!allowInteractive) {\n        setServiceGraphAuth({connected:false,account:null})\n        setMicrosoftConnectionError('Microsoft sign-in expired or needs consent. Click Connect Microsoft and finish sign-in.')\n        throw new Error('Microsoft sign-in expired or needs consent. Click Connect / Reconnect Microsoft, finish Microsoft sign-in, then run the scan again.')",'expired token disconnects review')
 })
 code=once(code,'  const [bulkInvoiceLedgerOpen, setBulkInvoiceLedgerOpen] = useState(false)','  const [bulkInvoiceLedgerOpen, setBulkInvoiceLedgerOpen] = useState(false)\n  const [bulkInvoiceSelectedIds,setBulkInvoiceSelectedIds]=useState([])','invoice selection state')
 code=editFunction(code,'replenishSelectedMatters',()=>app.trimEnd()+'\n')
 code=editFunction(code,'sendInvoiceDocumentEmail',part=>once(part,"method: 'POST', allowInteractive: true,","method: 'POST', allowInteractive: options.allowInteractive !== false, beforeRequest: options.onBeforeSend,",'noninteractive replenishment send'))
 code=editFunction(code,'graphFetch',part=>{
   part=once(part,'const token = await getMicrosoftGraphToken({ allowInteractive: !!options.allowInteractive })','const token = await getMicrosoftGraphToken({ allowInteractive: !!options.allowInteractive })\n    if (typeof options.beforeRequest === \'function\') await options.beforeRequest()','send handoff after token')
   return once(part,'delete fetchOptions.allowInteractive','delete fetchOptions.allowInteractive\n    delete fetchOptions.beforeRequest','omit callback from fetch')
 })
 code=once(code,'        {renderDailyBillingModal()}',`        {renderDailyBillingModal()}
        <MioReplenishmentReview userId={session?.user?.id} review={replenishmentReview} busy={bulkBillingBusy} onClose={()=>setReplenishmentReview(current=>({...current,open:false}))} onUpdate={updateReplenishmentRow} onSend={sendReplenishmentReview} onRecheckLawPay={recheckReplenishmentLawPay} onPreview={previewReplenishmentPdf} onConnect={connectMicrosoftGraph} connected={!!serviceGraphAuth?.connected} connectionError={microsoftConnectionError} onSetEligibility={setReplenishmentEligibility} onFlagWithdrawal={flagReplenishmentWithdrawal} onUpdateLimits={setReplenishmentLimits} />`,'global review')
 code=editFunction(code,'renderClientDashboardFinances',part=>{
   const labels=['Pending LawPay','Minimum balance','Retainer replenishment target','Replenishment amount']
   const lines=part.split('\n'),cards=lines.filter(line=>labels.some(label=>line.includes(`label: '${label}'`)))
   if(cards.length!==4)throw Error('V314 finance settings cards changed')
   part=lines.filter(line=>!cards.includes(line)).join('\n')
   const pendingStart=part.indexOf('      {!!pendingLawPayPayments.length'),pendingEnd=part.indexOf('\n',pendingStart)
   if(pendingStart<0)throw Error('V314 missing pending notice')
   const pending=part.slice(pendingStart,pendingEnd)
   return part.slice(0,pendingStart)+`      <details key={matter.id} style={{border:'1px solid #cbd5e1',borderRadius:10,padding:12}}><summary style={{cursor:'pointer',fontWeight:800}}>Finances settings</summary><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(230px,1fr))',gap:12,marginTop:12}}>\n${cards.join('\n')}\n</div>\n${pending}\n</details>`+part.slice(pendingEnd)
 })
 code=editFunction(code,'accountingLedgerRows',part=>once(part,'    return [...historicalRows, ...openingRow, ...currentRows]',`    // Operating payments are display rows, never inputs to the trust calculation.
    const markers=operatingPaymentMarkers({matterId:String(matter.id),invoices:finance.invoices,events:mioInvoiceEvents,openingDate})
    const combined=[...currentRows,...markers].sort((a,b)=>String(a.accounting_at).localeCompare(String(b.accounting_at))||String(a.id).localeCompare(String(b.id)))
    let displayedTrust=finance.snapshot?finance.snapshotTrust:0
    const displayed=combined.map(row=>{
      if(row.direction==='operating'){
        const future=outstandingEvents.filter(event=>String(event.at)>row.accounting_at).reduce((sum,event)=>sum+financeNumber(event.delta),0)
        return {...row,running_balance:displayedTrust,ob_balance:Math.max(0,Number((finance.outstanding-future).toFixed(2)))}
      }
      displayedTrust=row.running_balance
      return row
    })
    return [...historicalRows,...openingRow,...displayed]`,'operating ledger'))
 code=editFunction(code,'renderClientFinanceTrustLedger',part=>{
   part=part.replace('Matter accounting — trust account','Matter accounting - trust and operating payments')
   part=once(part,"'Payer / payee','Funds out','Funds in','Trust balance'","'Payer / payee','Funds out','Funds in','Operating payment','Trust balance'",'operating column')
   const needle="{row.direction === 'in' || row.direction === 'opening' ? money(row.amount) : '—'}</td>"
   part=once(part,needle,needle+`<td style={{padding:9,textAlign:'right',fontWeight:800}}>{row.operating_payment!==undefined?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(row.operating_payment):'—'}</td>`,'operating amount')
   part=part.replaceAll('colSpan="9"','colSpan="10"').replaceAll('colSpan="7"','colSpan="8"')
   return part
 })
 code=editFunction(code,'renderBulkInvoiceLedger',part=>{
   const start=part.indexOf('    })).sort((left, right) => {'),end=part.indexOf('\n    const renderFilter',start)
   if(start<0||end<0)throw Error('V314 invoice sort anchors changed')
   part=part.slice(0,start)+`    })).sort((left,right)=>compareInvoiceRows(left,right,bulkInvoiceSort,valueFor))
    const toggleSort=(field,secondary=false)=>setBulkInvoiceSort(current=>secondary&&dateFields.has(field)?{...current,secondary:field,secondaryDirection:current.secondary===field&&current.secondaryDirection==='asc'?'desc':'asc'}:{...current,field,direction:current.field===field&&current.direction==='asc'?'desc':'asc'})
    const selectedRows=rows.filter(row=>bulkInvoiceSelectedIds.includes(String(row.invoice.id)))
    const selectedActionCounts=selectedRows.reduce((counts,row)=>{const eligible=bulkInvoiceActionEligibility(row.invoice);if(eligible.approve)counts.approve++;if(eligible.send)counts.send++;if(eligible.resend)counts.resend++;return counts},{approve:0,send:0,resend:0})
    const runBulkInvoiceAction=async action=>{
      const targets=selectedRows.filter(row=>bulkInvoiceActionEligibility(row.invoice)[action])
      if(!targets.length)return
      const verb=action==='approve'?'approve':action==='resend'?'resend':'send'
      if(!window.confirm((verb[0].toUpperCase()+verb.slice(1))+' '+targets.length+' selected invoice'+(targets.length===1?'':'s')+'?'+(action==='resend'?' This will email the client again.':action==='send'?' This will email the client.':'')))return
      setInvoiceDocumentBusy(true)
      let completed=0
      try{
        for(const row of targets){
          const invoice=row.invoice,matter=row.matter||billingInvoiceMatter(invoice)
          if(action==='approve'){
            const saved=await persistMioInvoiceRecord({...invoice,status:'outstanding',balance:invoiceBalanceAmount(invoice),updated_at:new Date().toISOString()},'invoice_approved',{source:'all_invoices_bulk_review'})
            setMioInvoices(current=>(current||[]).map(item=>String(item.id)===String(saved.id)?saved:item))
          }else{
            const recipient=invoice.recipient_email||matterClientEmail(matter)||clientEmailForMatter(matter)||''
            if(!recipient)throw new Error((invoice.invoice_number||'Invoice')+' has no client email address.')
            const sent=await sendInvoiceDocumentEmail(matter,invoice,{recipient_email:recipient,sender_email:DEFAULT_BILLING_SENDER_EMAIL,subject:invoice.email_subject||''})
            setMioInvoices(current=>(current||[]).map(item=>String(item.id)===String(sent.id)?sent:item))
          }
          completed++
        }
        setBulkInvoiceSelectedIds([])
        await Promise.all([loadMioInvoicesFromDatabase({force:true}),loadMioInvoiceEventsFromDatabase({force:true})])
        alert(completed+' invoice'+(completed===1?'':'s')+' '+(action==='approve'?'approved':action==='resend'?'resent':'sent')+'.')
      }catch(error){alert(completed+' completed before Mio stopped. '+(error?.message||error))}finally{setInvoiceDocumentBusy(false)}
    }`+part.slice(end)
   part=once(part,'onClick={() => toggleSort(column.key)}',"title=\"Click to sort; Shift-click a date header to use it as the secondary sort.\" onClick={event => toggleSort(column.key,event.shiftKey)}",'header sorting')
   part=once(part,"if (column.key === 'matter') return <td key={column.key} style={style}><strong>{row.invoice.client_name || matterClientName(row.matter) || 'Client'}</strong>","if (column.key === 'matter') return <td key={column.key} style={style}><label style={{display:'flex',gap:7,alignItems:'start'}}><input aria-label={`Select invoice ${row.invoiceLabel}`} type=\"checkbox\" checked={bulkInvoiceSelectedIds.includes(String(row.invoice.id))} onChange={event=>setBulkInvoiceSelectedIds(current=>event.target.checked?[...new Set([...current,String(row.invoice.id)])]:current.filter(id=>id!==String(row.invoice.id)))}/><span><strong>{row.invoice.client_name || matterClientName(row.matter) || 'Client'}</strong>",'row checkbox')
   part=once(part,"{(row.invoice.matter_number || row.matter?.cause_number) && <small style={{ color: '#64748b' }}>{row.invoice.matter_number || row.matter?.cause_number}</small>}</td>","{(row.invoice.matter_number || row.matter?.cause_number) && <small style={{ color: '#64748b' }}>{row.invoice.matter_number || row.matter?.cause_number}</small>}</span></label></td>",'row checkbox close')
   const control=`        <div style={{display:'flex',gap:12,alignItems:'end',flexWrap:'wrap',marginTop:12}}>
          <label>Sort by<select aria-label="Invoice primary sort" value={bulkInvoiceSort.field} onChange={e=>setBulkInvoiceSort(current=>({...current,field:e.target.value}))}>{BULK_INVOICE_COLUMNS.filter(c=>c.key!=='actions').map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
          <label>Order<select aria-label="Invoice primary order" value={bulkInvoiceSort.direction} onChange={e=>setBulkInvoiceSort(current=>({...current,direction:e.target.value}))}><option value="asc">Ascending / oldest first</option><option value="desc">Descending / newest first</option></select></label>
          <label>Then by date<select aria-label="Invoice secondary date" value={bulkInvoiceSort.secondary??'created'} onChange={e=>setBulkInvoiceSort(current=>({...current,secondary:e.target.value}))}><option value="">No secondary sort</option>{BULK_INVOICE_COLUMNS.filter(c=>dateFields.has(c.key)).map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
          <label>Date order<select aria-label="Invoice secondary order" value={bulkInvoiceSort.secondaryDirection||'asc'} onChange={e=>setBulkInvoiceSort(current=>({...current,secondaryDirection:e.target.value}))}><option value="asc">Oldest to newest</option><option value="desc">Newest to oldest</option></select></label>
          <button type="button" onClick={()=>{setBulkInvoiceFilters({...DEFAULT_BULK_INVOICE_FILTERS,status:'outstanding'});setBulkInvoiceSort({field:'created',direction:'asc',secondary:'',secondaryDirection:'asc'})}}>Outstanding: oldest first</button>
          <button type="button" onClick={()=>{setBulkInvoiceFilters({...DEFAULT_BULK_INVOICE_FILTERS,status:'paid'});setBulkInvoiceSort({field:'created',direction:'asc',secondary:'',secondaryDirection:'asc'})}}>Paid: oldest first</button>
        </div>
        <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',margin:'12px 0'}}>
          <label style={{display:'inline-flex',gap:6,alignItems:'center'}}><input type="checkbox" aria-label="Select all visible invoices" checked={!!rows.length&&rows.every(row=>bulkInvoiceSelectedIds.includes(String(row.invoice.id)))} onChange={event=>setBulkInvoiceSelectedIds(current=>event.target.checked?[...new Set([...current,...rows.map(row=>String(row.invoice.id))])]:current.filter(id=>!rows.some(row=>String(row.invoice.id)===id)))}/> Select all visible</label>
          <strong>{selectedRows.length} selected</strong>
          <button type="button" disabled={invoiceDocumentBusy||!selectedActionCounts.approve} onClick={()=>runBulkInvoiceAction('approve')}>Approve drafts ({selectedActionCounts.approve})</button>
          <button type="button" className="btnPrimary" disabled={invoiceDocumentBusy||!selectedActionCounts.send} onClick={()=>runBulkInvoiceAction('send')}>Send unsent ({selectedActionCounts.send})</button>
          <button type="button" disabled={invoiceDocumentBusy||!selectedActionCounts.resend} onClick={()=>runBulkInvoiceAction('resend')}>Resend sent ({selectedActionCounts.resend})</button>
          {!!selectedRows.length&&<button type="button" disabled={invoiceDocumentBusy} onClick={()=>setBulkInvoiceSelectedIds([])}>Clear selection</button>}
        </div>
`
   return once(part,"        <div style={{ margin: '12px 0'",control+"        <div style={{ margin: '12px 0'",'sort and action controls')
 })
 code=editFunction(code,'renderBulkBillingPanel',part=>{
   part=once(part,'      const matter = row.matter','      const matter = row.matter\n      if(!passesTrustMinimum(row.trust,bulkBillingFilters.min_trust))return false','trust filter predicate')
   // The bulk table is filtered by case status and type. Its Trust header
   // cannot stand in for the pooled bank balance when closed matters hold trust.
   const trustSummary=`    const allTrustRows = matters.map(matter=>({
      matter,
      matterName:matter.name||matter.matter_name||matterClientName(matter)||'Unnamed matter',
      trust:(bulkFinanceByMatterId.get(String(matter.id))||clientFinanceNumbers(matter)).trust
    }))
    const trustCents=trustRows=>trustRows.reduce((sum,row)=>sum+Math.round(financeNumber(row.trust)*100),0)
    const allMatterTrustCents=trustCents(allTrustRows)
    const filteredTrustCents=trustCents(rows)
    const visibleTrustIds=new Set(rows.map(row=>String(row.matter.id)))
    const hiddenTrustRows=allTrustRows.filter(row=>!visibleTrustIds.has(String(row.matter.id))&&Math.abs(financeNumber(row.trust))>=0.005)
    const closedTrustRows=allTrustRows.filter(row=>{
      const closedMatter=row.matter
      return (closedMatter.is_active===false||['closed','dismissed'].includes(String(closedMatter.case_status||closedMatter.status||'').trim().toLowerCase()))&&Math.abs(financeNumber(row.trust))>=0.005
    })
    const centsMoney=cents=>(cents/100).toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2})
`
   part=once(part,'    const bulkColumnTotal = (column) =>',trustSummary+'    const bulkColumnTotal = (column) =>','all-matter trust calculation')
   const trustSummaryPanel=`        <div style={{ marginTop: 10, border: '1px solid #93c5fd', borderRadius: 8, background: '#eff6ff', color: '#172554', padding: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 28px', alignItems: 'baseline' }}>
            <strong>All-matter trust (including closed): {centsMoney(allMatterTrustCents)}</strong>
            <span>Trust in current filters: {centsMoney(filteredTrustCents)}</span>
            <span>Trust outside current filters: {centsMoney(allMatterTrustCents-filteredTrustCents)}</span>
            <span>Closed or inactive matter trust: {centsMoney(trustCents(closedTrustRows))}</span>
          </div>
          <div style={{ fontSize: 12, marginTop: 5 }}>The Trust column below totals only filtered matters. Use the all-matter total when comparing Mio's pooled trust ledger to the bank.</div>
          {!!hiddenTrustRows.length && <details style={{ marginTop: 8 }}><summary style={{ cursor: 'pointer', fontWeight: 700 }}>Show {hiddenTrustRows.length} matters with trust outside the current filters</summary><div style={{ marginTop: 6, maxHeight: 240, overflowY: 'auto' }}>{hiddenTrustRows.map(row=><div key={row.matter.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderTop: '1px solid #bfdbfe', padding: '5px 2px' }}><span>{matterClientName(row.matter)||'Client'} — {row.matterName} ({row.matter.case_status||(row.matter.is_active===false?'Inactive':'Outside filters')})</span><strong>{centsMoney(Math.round(financeNumber(row.trust)*100))}</strong></div>)}</div></details>}
        </div>
`
   part=once(part,"        <div style={{ marginTop: 10, border: '1px solid #86efac'",trustSummaryPanel+"        <div style={{ marginTop: 10, border: '1px solid #86efac'",'all-matter trust panel')
   const field=`          <LabeledField label="Minimum trust amount"><input aria-label="Minimum trust amount" type="number" min="0" step="0.01" value={bulkBillingFilters.min_trust??''} onChange={event=>setBulkBillingFilters(current=>({...current,min_trust:event.target.value}))} placeholder="No minimum" title="Hide matters with less than this trust balance. Blank shows all." /></LabeledField>\n`
   part=once(part,'          <LabeledField label="Mio opening balance through">',field+'          <LabeledField label="Mio opening balance through">','trust filter control')
   return once(part,'      <section className="card" style={{ padding: 0',`      {renderFinanceSyncStatus()}
      <div style={{display:'flex',alignItems:'center',gap:12,margin:'12px 0'}}><button type="button" className="btnPrimary" disabled={bulkBillingBusy} onClick={()=>replenishSelectedMatters(matters.filter(m=>m.is_active!==false).map(m=>m.id))}>Review All Low Trust Matters</button><button type="button" onClick={()=>setReplenishmentSettingsOpen(current=>!current)}>{replenishmentSettingsOpen?'Hide Replenishment Settings':'Replenishment Settings'}</button><small>Standalone; not connected to weekly billing.</small></div>\n      {replenishmentSettingsOpen&&<MioReplenishmentMatterSettings matters={matters}/>}
      <section className="card" style={{ padding: 0`,'bulk audit')
 })
 code=once(code,'  const [clioHistoricalFinancialArchive, setClioHistoricalFinancialArchive] = useState([])',`  const [clioHistoricalFinancialArchive, setClioHistoricalFinancialArchive] = useState([])
  const [clioArchiveStatus, setClioArchiveStatus] = useState('idle')
  const clioArchiveLoadRef = useRef(null)
  const [firmBillingPage, setFirmBillingPage] = useState(0)`,'deferred Clio archive and Firm Billing paging state')
 code=once(code,`  useEffect(() => {
    if (session?.user?.id) loadClioHistoricalFinancialArchive()
    else setClioHistoricalFinancialArchive([])
  }, [session?.user?.id])`,`  useEffect(() => {
    if (!session?.user?.id || !userAccessChecked || clioArchiveStatus !== 'idle') return
    const historicalBilling = page === 'billing' && billingTab === 'historical_migration' && canOpenPage('billing')
    const historicalLedger = page === 'tasks' && selectedTemplateMatterId && canOpenPage('tasks') && (
      clientDashboardTab === 'accounting' ||
      (clientDashboardTab === 'finances' && ['trust', 'clio_history'].includes(clientFinanceView))
    )
    if (historicalBilling || historicalLedger) void loadClioHistoricalFinancialArchive()
  }, [page, billingTab, clientDashboardTab, clientFinanceView, selectedTemplateMatterId, session?.user?.id, userAccessChecked, clioArchiveStatus])`,'load archive only in historical views')
 code=editFunction(code,'loadClioHistoricalFinancialArchive',part=>{
   part=once(part,`    if (!session?.user?.id) return
    let data
    try {
      data = await loadAllSupabasePages`,`    const owner = session?.user?.id
    if (!owner || mioCloudStore.status().owner !== owner) return
    if (clioArchiveLoadRef.current) return clioArchiveLoadRef.current
    setClioArchiveStatus('loading')
    const promise = (async () => {
      try {
      const data = await loadAllSupabasePages`,'deduplicate archive reads')
   part=once(part,`    } catch (error) {
      if (!/does not exist|schema cache/i.test(error.message || '')) console.error('Clio historical archive load failed:', error)
      return
    }
    setClioHistoricalFinancialArchive(Array.isArray(data) ? data : [])
  }`,`        if (mioCloudStore.status().owner === owner) {
          setClioHistoricalFinancialArchive(Array.isArray(data) ? data : [])
          setClioArchiveStatus('ready')
        }
      } catch (error) {
        if (!/does not exist|schema cache/i.test(error.message || '')) console.error('Clio historical archive load failed:', error)
        if (mioCloudStore.status().owner === owner) setClioArchiveStatus('error')
      }
    })()
    clioArchiveLoadRef.current = promise
    try { await promise }
    finally { clioArchiveLoadRef.current = null }
  }

  function renderClioArchiveStatus() {
    if (clioArchiveStatus === 'ready') return null
    if (clioArchiveStatus === 'error') return <div role="status">Clio history could not be loaded. <button type="button" onClick={() => void loadClioHistoricalFinancialArchive()}>Retry Clio history</button></div>
    return <p role="status">Loading Clio history…</p>
  }`,'report history availability')
   return once(part,`      const data = await loadAllSupabasePages(() => supabase
        .from('clio_financial_history')
        .select('id,user_id,source,source_file,report_kind,source_row_number,matter_id,matter_name,client_name,clio_matter_number,date,invoice_number,amount,balance,description,imported_at')
        .eq('user_id', session.user.id)
        .order('date', { ascending: false, nullsFirst: false })
        .order('id', { ascending: true }))`,`        const data = await loadAllSupabasePages(() => supabase
          .from('clio_financial_history')
          .select('id,user_id,source,source_file,report_kind,source_row_number,matter_id,matter_name,client_name,clio_matter_number,date,invoice_number,amount,balance,description,imported_at')
          .eq('user_id', owner)
          .order('date', { ascending: false, nullsFirst: false })
          .order('id', { ascending: true }))`,'read the active account archive')
 })
 code=once(code,'  function renderClientFinanceClioHistory(matter) {',`  function renderClientFinanceClioHistory(matter) {
    if (clioArchiveStatus !== 'ready') return renderClioArchiveStatus()`,'show Clio history loading before rows')
 code=editFunction(code,'renderClientFinanceTrustLedger',part=>{
   part=once(part,"      </form>}\n      <div style={{ overflowX: 'auto', marginTop: 12 }}>", "      </form>}\n      {renderClioArchiveStatus()}\n      <div style={{ overflowX: 'auto', marginTop: 12 }}>",'show archive status beside current balances')
   return once(part,'{!rows.length && <tr>',"{clioArchiveStatus === 'ready' && !rows.length && <tr>",'avoid empty history before archive is ready')
 })
 code=once(code,'        <div><strong>Historical archive rows:</strong> {clioHistoricalFinancialArchive.length} ({archiveMatched} matched to matters)</div>',`        {clioArchiveStatus === 'ready' ? <div><strong>Historical archive rows:</strong> {clioHistoricalFinancialArchive.length} ({archiveMatched} matched to matters)</div> : renderClioArchiveStatus()}`,'avoid showing zero archive rows while loading')
 code=once(code,'    const entries = billingEntriesForFilters()\n    const tabButtonStyle',`    const entries = billingTab === 'firm_billing' ? billingEntriesForFilters() : []
    const tabButtonStyle`,'filter billing rows only for Firm Billing')
 code=once(code,'            {renderBillingEntryTable(entries)}','            {renderBillingEntryTable(entries, true, true, true, true)}','page Firm Billing rows')
 code=editFunction(code,'renderBillingEntryTable',part=>{
   part=once(part,'  function renderBillingEntryTable(entries, allowDelete = true, sortable = true, editable = true) {','  function renderBillingEntryTable(entries, allowDelete = true, sortable = true, editable = true, paged = false) {','opt-in Billing paging')
   part=once(part,'    const totals = billingTotals(entries)',`    const totals = billingTotals(entries)
    const pageSize = 50
    const pageCount = Math.max(1, Math.ceil(shownEntries.length / pageSize))
    const pageIndex = Math.min(firmBillingPage, pageCount - 1)
    const visibleEntries = paged ? shownEntries.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize) : shownEntries`,'keep totals across all filtered rows')
   part=once(part,'            {shownEntries.map((entry) => {','            {visibleEntries.map((entry) => {','render the current Billing page')
   return once(part,'        <table border="1" cellPadding="6"',`        {paged && pageCount > 1 && <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 8 }}>
          <button type="button" disabled={pageIndex === 0} onClick={() => setFirmBillingPage(pageIndex - 1)}>Previous</button>
          <span aria-live="polite">Page {pageIndex + 1} of {pageCount} · {shownEntries.length} entries</span>
          <button type="button" disabled={pageIndex === pageCount - 1} onClick={() => setFirmBillingPage(pageIndex + 1)}>Next</button>
        </div>}
        <table border="1" cellPadding="6"`,'Billing page controls')
 })
 code=editFunction(code,'loadLawPayWorkspace',part=>{
   part=once(part,"runSupabaseRequestWithAuthRetry(() => supabase.from('lawpay_payment_requests').select('*').order('created_at', { ascending: false }).limit(100), 'LawPay requests load')","loadAllSupabasePages(()=>supabase.from('lawpay_payment_requests').select('*').order('created_at',{ascending:false}).order('id',{ascending:true})).then(data=>({data}))",'all requests')
   part=once(part,"runSupabaseRequestWithAuthRetry(() => supabase.from('lawpay_transactions').select('*').order('occurred_at', { ascending: false }).limit(200), 'LawPay transactions load')","loadAllSupabasePages(()=>supabase.from('lawpay_transactions').select('*').order('occurred_at',{ascending:false}).order('id',{ascending:true})).then(data=>({data}))",'all transactions')
   return once(part,"        if (!requestsResult.error && !transactionsResult.error) await reconcileLawPayInvoicePayments(requestsResult.data || [], transactionsResult.data || [])","        // Only the authenticated gateway posts payments. Browser loading is read-only.",'read only financial loading')
 })
 code=editFunction(code,'refreshLawPayFinancialData',()=>fs.readFileSync(new URL('./src/mioFinanceRefresh.inc',import.meta.url),'utf8').trimEnd()+'\n')
 code=once(code,"const MIO_APP_VERSION = 'Mio V313 (daily trust + PNC workflow)'","const MIO_APP_VERSION = 'Mio V314 (finance review + payment audit)'",'release version')
 code="import InvoiceDownloads from './InvoiceDownloads.jsx'\n"+code
 code=editFunction(code,'renderClientFinanceInvoices',part=>{
   part=once(part,'const renderInvoiceTable = (invoices, emptyText)', 'const renderInvoiceTable = (invoices, emptyText, checkbox, selectLabel)', 'invoice selection arguments')
   part=once(part,"<thead><tr>{['Invoice'", `<thead><tr><th style={{padding:9,background:'#f8fafc'}}>{checkbox(invoices, selectLabel)}</th>{['Invoice'`, 'invoice group selection')
   part=once(part,'<td style={{ padding: 9, borderBottom: \'1px solid #eef2f7\', fontWeight: 800 }}><button', `<td style={{padding:9,borderBottom:'1px solid #eef2f7'}}>{checkbox([invoice], 'Select invoice ' + (invoice.invoice_number || invoice.id))}</td>
        <td style={{ padding: 9, borderBottom: '1px solid #eef2f7', fontWeight: 800 }}><button`, 'invoice row selection')
   part=once(part,'colSpan="10"', 'colSpan="11"', 'invoice empty row')
   const start='      <section style={{ marginTop: 16, border: \'2px solid #2563eb\''
   part=once(part,start,`      <InvoiceDownloads key={matter.id} matterId={matter.id} matterNumber={billingMatterNumber(matter)}
        invoices={[...draftInvoices, ...otherInvoices]} invoiceName={billingDocumentFileName} recordEvent={recordInvoiceEvent}
        renderPdf={async invoice => {
          if (!window.PDFLib) window.PDFLib = await import('pdf-lib')
          return buildInvoicePdfBytes(invoice, matter)
        }}>
       {checkbox => <>
`+start,'invoice batch actions')
   part=once(part,"'No saved draft invoices exist for this matter.')","'No saved draft invoices exist for this matter.', checkbox, 'Select all draft invoices')",'draft invoice selection')
   return once(part,"'No approved or paid invoices exist for this matter.')}</section>",`'No approved or paid invoices exist for this matter.', checkbox, 'Select all non-draft invoices')}</section>
       </>}
      </InvoiceDownloads>`,'issued invoice selection')
 })
 return {code,map:null}
}}}
