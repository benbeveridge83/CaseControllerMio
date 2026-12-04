function once(code,from,to,label){if(code.split(from).length!==2)throw Error('V313 anchor changed: '+label);return code.replace(from,()=>to)}
export default function pncDailyTrust(){return {name:'mio-v313-pnc-daily-trust',enforce:'pre',transform(source,id){if(!id.split('?')[0].replaceAll('\\','/').endsWith('/src/App.jsx'))return null
 let code="import MioFormspree from './MioFormspree.jsx'\nimport {MioFormspreeSettings} from './MioFormspreeSettings.jsx'\nimport MioDashboardFeeAgreement from './MioDashboardFeeAgreement.jsx'\nimport MioDailyTrust from './MioDailyTrust.jsx'\nimport {dailyTrustSummary,firmDate} from './mioDailyTrust.js'\nimport {useMioPnc,MioPncRow,MioPncModal,MioPncSettings} from './MioPnc.jsx'\nimport {pncStage} from './mioPncModel.js'\n"+source
 const hook=`  const mioPnc = useMioPnc({session,enabled:page==='matters'||page==='settings',matters,clients,refreshMatters:fetchMatters,refreshClients:fetchClients,graphFetch,ensureEmailAccess:getMicrosoftGraphToken,emailAccount:serviceGraphAuth?.account?.username,supabase,onFinanceRefresh:()=>loadLawPayWorkspace({force:true}),onCalendarSaved:row=>setEvents(old=>[...old.filter(e=>e.id!==row.id),row]),intakeTemplates:draftingIntakeTemplates})
  const [dailyCoverageFinanceReady,setDailyCoverageFinanceReady]=useState(false)
  const [dailyCoverageFinanceError,setDailyCoverageFinanceError]=useState('')
  const [dailyCoverageScope,setDailyCoverageScope]=useState('me')
  async function refreshDailyCoverageFinanceState(){
    const {data,error}=await supabase.from('case_mio_user_state').select('key,raw_value,json_value').eq('user_id',session.user.id).in('key',['caseMioFinanceOpeningBalances','caseMioTrustTransactions'])
    if(error) throw error
    for(const row of data||[]){
      let value=row.json_value
      if(value===null||value===undefined){try{value=JSON.parse(row.raw_value||'null')}catch{value=null}}
      if(row.key==='caseMioFinanceOpeningBalances'&&value&&typeof value==='object'&&!Array.isArray(value)) setMioFinanceOpeningBalances(current=>JSON.stringify(current||{})===JSON.stringify(value)?current:value)
      if(row.key==='caseMioTrustTransactions'&&Array.isArray(value)) setMioTrustTransactions(current=>JSON.stringify(current||[])===JSON.stringify(value)?current:value)
    }
    return true
  }
  useEffect(()=>{
    if(!showDailyBillingWindow||!session?.user?.id){setDailyCoverageFinanceReady(false);setDailyCoverageFinanceError('');return}
    let cancelled=false
    setDailyCoverageFinanceReady(false);setDailyCoverageFinanceError('')
    ;(async()=>{
      await refreshDailyCoverageFinanceState()
      const [lawPayReady]=await Promise.all([
        loadLawPayWorkspace({force:true}),
        loadMioInvoicesFromDatabase({force:true}),
        loadBillingRelationalData(session.user.id,{force:true})
      ])
      if(lawPayReady===false) throw new Error('Mio could not refresh the recorded LawPay data.')
      if(!cancelled)setDailyCoverageFinanceReady(true)
    })().catch(error=>{if(!cancelled){setDailyCoverageFinanceReady(false);setDailyCoverageFinanceError(error?.message||String(error))}})
    return()=>{cancelled=true}
  },[showDailyBillingWindow,session?.user?.id])
  // Billing drafts must not recalculate trust coverage on every keystroke.
  const mioDailyCoverageValue=useMemo(()=>showDailyBillingWindow?mioDailyCoverage():null,[showDailyBillingWindow,dailyBillingDate,dailyCoverageScope,billingEntries,matters,bulkFinanceByMatterId,lawPayTransactions,lawPayPaymentRequests,lawPayAttribution,currentTeamMember,team,session])
  function mioDailyCoverage() { return dailyTrustSummary({date:dailyBillingDate,entries:(dailyCoverageScope==='me'?billingEntries.filter((entry)=>String(entry.user_id||'')===String(currentBillingUserId())):billingEntries),matters,pendingFor:pendingLawPayAmountForMatter,financeFor: matter => {
    const f=bulkFinanceByMatterId.get(String(matter.id))||clientFinanceNumbers(matter)
    const normalized=f.serviceInvoices.map(i=>({...i,balance:invoiceBalanceAmount(i),amount_paid:invoicePaidAmount(i)}))
    const unsettledManual=f.currentLedgerRows.filter(r=>r.source!=='LawPay'&&r.direction!=='out'&&/pending|processing|submitted|authorized/i.test(String(r.status||''))).reduce((v,r)=>v+Number(r.amount||0),0)
    const hasRefund=lawPayTransactionsForMatter(matter).some(t=>financeRowAfterSnapshot(t,f.snapshot)&&(/refund|chargeback|reversal/.test(String(t.transaction_type||'').toLowerCase())||Number(t.amount_refunded_cents)>0))
    return {...f,trust:Math.max(0,f.trust-unsettledManual),financialSnapshotResolved:f.financialSnapshotResolved&&!hasRefund,serviceInvoices:normalized,openingOutstanding:outstandingBreakdownForMatter(matter,f).openingBalance,obligationInvoices:normalized.filter(i=>!f.snapshot||financeRowAfterSnapshot(i,f.snapshot))}
  }}) }

`
 code=once(code,'  function renderDailyBillingModal() {',hook+'  function renderDailyBillingModal() {','hook and coverage')
 code=once(code,"const [dailyBillingDate, setDailyBillingDate] = useState(() => new Date().toISOString().slice(0, 10))","const [dailyBillingDate, setDailyBillingDate] = useState(() => firmDate())",'firm date')
 code=once(code,'function openDailyBillingWindow(dateValue = new Date().toISOString().slice(0, 10))','function openDailyBillingWindow(dateValue = firmDate())','open date')
 const start=code.indexOf('  function renderDailyBillingModal() {'),end=code.indexOf('\n  function ',start+10);let part=code.slice(start,end)
 part=once(part,'    const totals = billingTotals(entries)','    const coverage = mioDailyCoverageValue\n    const totals = {...billingTotals(entries),amount:coverage.total/100}','total same definition')
 part=part.replace('new Date(current || new Date().toISOString().slice(0, 10))',"new Date((current || firmDate())+'T12:00:00Z')").replace('d.setDate(d.getDate() + amount)','d.setUTCDate(d.getUTCDate() + amount)').replace('setDailyDateAndForm(new Date().toISOString().slice(0, 10))','setDailyDateAndForm(firmDate())')
 part=once(part,'        <section style={{ border:', '        <button type="button" onClick={() => setShowDailyBillingWindow(false)} style={{position:"absolute",right:25,top:20}}>Close</button>\n        <MioDailyTrust summary={coverage} date={dailyBillingDate} loading={!dailyCoverageFinanceReady&&!dailyCoverageFinanceError} error={dailyCoverageFinanceError} scope={dailyCoverageScope} onScopeChange={setDailyCoverageScope} />\n        <section style={{ border:','coverage card')
 code=code.slice(0,start)+part+code.slice(end)
 code=once(code,'        {renderDailyBillingModal()}','        {renderDailyBillingModal()}\n        <MioPncModal control={mioPnc} caseTypes={options(\'matter_type\')} />','global modal')
 code=once(code,'            <h1>Matters</h1>',`            <h1>Matters</h1>
            <button onClick={mioPnc.openNew} style={{marginRight:10,marginBottom:20}}>Add PNC</button>
            {mioPnc.error && <div role="alert" className="mio-pnc-error">PNC: {mioPnc.error} <button onClick={mioPnc.load}>Retry PNC load</button></div>}`,'add PNC')
 code=once(code,`                          <tr>
                            <MatterPageCells matter={matter} />
                          </tr>
                          {renderMatterStepsRow(matter)}`,`                          {pncStage(matter) ? <MioPncRow matter={matter} workflow={mioPnc.rows[matter.id]} control={mioPnc} onEdit={editMatter} colSpan={shownMatterColumns().length+2} /> : <><tr><MatterPageCells matter={matter} /></tr>{renderMatterStepsRow(matter)}</>}`,'special rows')
 code=once(code,"              <button onClick={() => setSettingsTab('drafting')}","              <button onClick={() => setSettingsTab('pnc')} style={{marginRight:10,fontWeight:settingsTab==='pnc'?'bold':'normal'}}>PNC workflow</button>\n              <button onClick={() => setSettingsTab('formspree_notifications')} style={{marginRight:10,fontWeight:settingsTab==='formspree_notifications'?'bold':'normal'}}>Formspree Notifications</button>\n              <button onClick={() => setSettingsTab('drafting')}",'settings tab')
 code=once(code,"            {settingsTab === 'drafting' && renderDraftingSettings()}","            {settingsTab === 'pnc' && <MioPncSettings control={mioPnc} />}\n            {settingsTab === 'formspree_notifications' && <MioFormspreeSettings userId={session?.user?.id} />}\n            {settingsTab === 'drafting' && renderDraftingSettings()}",'settings panel')
 const feeAgreementStart=code.indexOf('  function renderClientDashboardFeeAgreement(')
 const feeAgreementEnd=code.indexOf('  function renderClientDashboardMatterInformation(',feeAgreementStart)
 if(feeAgreementStart<0||feeAgreementEnd<feeAgreementStart)throw Error('V313 anchor changed: fee agreement dashboard')
 code=code.slice(0,feeAgreementStart)+code.slice(feeAgreementEnd)
 code=once(code,'renderClientDashboardFeeAgreement(selectedTemplateMatter())','<MioDashboardFeeAgreement matter={selectedTemplateMatter()} mioPnc={mioPnc} supabase={supabase} />','fee agreement dashboard')
 code=once(code,'Mio V312 (native matters + saved filters)','Mio V313 (daily trust + PNC workflow)','release')
 code=once(code,"  { value: 'service_inbox', label: 'Service Inbox' },","  { value: 'formspree', label: 'Formspree' },\n  { value: 'service_inbox', label: 'Service Inbox' },","Formspree navigation")
 code=once(code,"        {canOpenPage('service_inbox') && (","        {canOpenPage('formspree') && <a href=\"#formspree\" onClick={e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();setPage('formspree')}} style={{display:'block',marginBottom:10}}>Formspree</a>}\n        {canOpenPage('service_inbox') && (","Formspree navigation")
 code=once(code,"        {page === 'service_inbox' &&","        {page === 'formspree' && canOpenPage('formspree') && <MioFormspree userId={session?.user?.id} />}\n        {page === 'service_inbox' &&","Formspree navigation")
 code=once(code,"  function editMatter(matter) {","  useEffect(()=>{\n    const inbox=()=>setPage('formspree')\n    const matter=async e=>{const {data,error}=await supabase.from('matters').select('*,clients(*)').eq('id',e.detail).single();if(error){window.alert(error.message);return}setPage('matters');editMatter(data)}\n    window.addEventListener('mio-open-formspree',inbox)\n    window.addEventListener('mio-open-matter',matter)\n    return()=>{window.removeEventListener('mio-open-formspree',inbox);window.removeEventListener('mio-open-matter',matter)}\n  },[session?.user?.id])\n\n  function editMatter(matter) {","Formspree navigation")
 return {code,map:null}
}}}
