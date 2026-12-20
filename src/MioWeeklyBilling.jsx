import React, {useEffect, useMemo, useState} from 'react'
import {createWeeklyBillingProposal, weeklyBillingDefaults, reconcileWeeklyBillingReview, possibleCrossMatterFunding, buildAtomicTrustPaymentPlan} from './mioWeeklyBillingModel.js'
import {loadWeeklyBillingReadOnly,prepareWeeklyInvoiceDrafts,validateWeeklyInvoiceSnapshot} from './mioWeeklyBillingData.js'
import {loadReplenishmentSettings,saveReplenishmentSettings} from './mioReplenishmentSettings.js'
const USD = n => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(n)||0)
const small={fontSize:12,color:'#64748b'}
const cell={padding:'8px 6px',textAlign:'left',borderBottom:'1px solid #e2e8f0'}
const button={padding:'7px 11px',border:'1px solid #94a3b8',borderRadius:7,background:'#fff',cursor:'pointer'}
const KEY='mioWeeklyBillingSettingsV1'
const normalized = value => String(value??'').trim().toLowerCase()
const uniqueLabels = values => [...new Set(values.map(value=>String(value??'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b))
function SettingsFilter({title,choices,selected,onChange}) {
  const all=selected===null
  return <details style={{border:'1px solid #cbd5e1',borderRadius:8,padding:'5px 8px',background:'#fff',minWidth:160}}>
    <summary style={{cursor:'pointer',fontWeight:700}}>{title}: {all?'All':`${selected.length} selected`}</summary>
    <div style={{display:'flex',gap:6,margin:'8px 0'}}><button type="button" onClick={()=>onChange(null)}>All</button><button type="button" onClick={()=>onChange([])}>None</button></div>
    <div style={{display:'grid',gap:5,maxHeight:220,overflowY:'auto'}}>{choices.map(({value,label})=><label key={value} style={{display:'flex',alignItems:'center',gap:6}}>
      <input type="checkbox" checked={all||selected.includes(value)} onChange={()=>{const current=all?choices.map(choice=>choice.value):selected;onChange(current.includes(value)?current.filter(item=>item!==value):[...current,value])}}/> {label}
    </label>)}</div>
  </details>
}
// Safely stage local preferences until a cloud-backed settings adapter is connected.
// No invoice creation, trust posting, or withdrawal mutations are exposed by this component.
export default function MioWeeklyBilling({matters=[],clients=[],filterOptions={},financeFor=()=>null,withdrawalStatusFor=()=>'',supabase=null,userId='',initialStep='wip',onOpenExistingWipReview=null,onPayOwnMatterTrust=null,onMarkWithdrawals=null,onOpenReplenishmentReview=null,onClose=()=>{},paralegalBillingReviewCount=0,onReviewParalegalBilling=null}) {
  const [step,setStep]=useState(initialStep)
  const [settingsTab,setSettingsTab]=useState('matters')
  const [primarySearch,setPrimarySearch]=useState('')
  const [settings,setSettings]=useState({})
  const [changes,setChanges]=useState({})
  const [approvals,setApprovals]=useState({})
  const [invoicePacket,setInvoicePacket]=useState(null)
  const [packetBusy,setPacketBusy]=useState(false)
  const [ownPaymentExcluded,setOwnPaymentExcluded]=useState([])
  const [ownPaymentBusy,setOwnPaymentBusy]=useState(false)
  const [withdrawSelected,setWithdrawSelected]=useState([])
  const [withdrawMarked,setWithdrawMarked]=useState([])
  const [withdrawBusy,setWithdrawBusy]=useState(false)
  const [selected,setSelected]=useState(null)
  const [notice,setNotice]=useState('')
  const [cloudReady,setCloudReady]=useState(false)
  const [cloudError,setCloudError]=useState('')
  const [savingBillingPreference,setSavingBillingPreference]=useState(false)
  const [financeSnapshot,setFinanceSnapshot]=useState(null)
  const [financeError,setFinanceError]=useState('')
  const [financeLoading,setFinanceLoading]=useState(true)
  const [atomicBusy,setAtomicBusy]=useState(false)
  const [atomicRunId,setAtomicRunId]=useState(()=>crypto.randomUUID())
  const [atomicNotice,setAtomicNotice]=useState('')
  const [atomicApprovals,setAtomicApprovals]=useState({})
  const [verifiedTrustSources,setVerifiedTrustSources]=useState({})
  const [postingAvailable,setPostingAvailable]=useState(false)
  const [caseStatusFilter,setCaseStatusFilter]=useState(['Open'])
  const [matterStatusFilter,setMatterStatusFilter]=useState(null)
  const [caseTypeFilter,setCaseTypeFilter]=useState(null)
  const [reviewCaseStatusFilter,setReviewCaseStatusFilter]=useState(['Open'])
  const [reviewMatterStatusFilter,setReviewMatterStatusFilter]=useState(null)
  const [reviewCaseTypeFilter,setReviewCaseTypeFilter]=useState(null)
  const [reviewShowAppointed,setReviewShowAppointed]=useState(false)
  const [wipSort,setWipSort]=useState({key:'wip',direction:'desc'})
  const [replenishmentSettings,setReplenishmentSettings]=useState({})
  const [replenishmentLoading,setReplenishmentLoading]=useState(true)
  const [replenishmentError,setReplenishmentError]=useState('')
  const [primaryNotice,setPrimaryNotice]=useState('')
  const [primarySaving,setPrimarySaving]=useState(false)
  const refreshFinancialSnapshot=async()=>{
    if(!supabase||!userId){setFinanceError('Login required to read financial records.');setFinanceLoading(false);return}
    setFinanceLoading(true);setFinanceError('')
    try {const current=await loadWeeklyBillingReadOnly(supabase,userId);setFinanceSnapshot(current);setVerifiedTrustSources({});setAtomicApprovals({});setAtomicRunId(crypto.randomUUID())}
    catch(error){setFinanceSnapshot(null);setFinanceError(error?.message||String(error))}
    finally{setFinanceLoading(false)}
  }
  useEffect(()=>{refreshFinancialSnapshot()},[supabase,userId])
  useEffect(()=>{
    if(!supabase||!userId){setPostingAvailable(false);return}
    let cancelled=false
    supabase.rpc('mio_weekly_trust_posting_available_v1').then(({data,error})=>{
      if(!cancelled)setPostingAvailable(!error&&data===true)
    }).catch(()=>{if(!cancelled)setPostingAvailable(false)})
    return()=>{cancelled=true}
  },[supabase,userId])
  useEffect(()=>{
    if(!supabase||!userId)return
    let cancelled=false
    loadReplenishmentSettings(supabase,userId).then(data=>{if(!cancelled)setReplenishmentSettings(data)})
      .catch(error=>{if(!cancelled)setReplenishmentError(error?.message||String(error))})
      .finally(()=>{if(!cancelled)setReplenishmentLoading(false)})
    return()=>{cancelled=true}
  },[supabase,userId])
  useEffect(()=>{
    if(!supabase||!userId){setCloudError('Cloud settings unavailable: sign in to persist preferences.');return}
    let cancelled=false
    setCloudReady(false)
    supabase.from('case_mio_user_state').select('json_value,updated_at').eq('user_id',userId).eq('key',KEY).maybeSingle()
      .then(({data,error})=>{
        if(cancelled)return
        if(error){setCloudError(error.message);return}
        setSettings(data?.json_value&&typeof data.json_value==='object'?data.json_value:{})
        setCloudReady(true)
      }).catch(error=>{if(!cancelled)setCloudError(error?.message||String(error))})
    return()=>{cancelled=true}
  },[supabase,userId])
  const minimum=Number(settings.minimumWip??150)
  const clientsById=useMemo(()=>new Map(clients.map(client=>[String(client.id),client])),[clients])
  const rows=useMemo(()=>matters.map(m=>{
    const defaults=weeklyBillingDefaults(m)
    const f=financeFor(m)||{}
    const override=changes[String(m.id)]||settings.matters?.[String(m.id)]||{}
    // Never represent unknown balances as verified, available funds.
    const trust=Number.isFinite(Number(f.availableTrust))?Number(f.availableTrust):0
    // Use the same cutover, opening-balance and invoice allocation calculations
    // displayed by Bulk Billing. Raw database entries alone are not current WIP.
    const wip=Math.max(0,Number(f.wip)||0)
    const workOB=Math.max(0,Number(f.workOB)||0)
    const clientId=String(m.client_id||m.client?.id||m.clients?.id||'')
    const client=clientsById.get(clientId)||m.client||m.clients||{}
    return {id:String(m.id),name:m.name||'Matter '+m.id,clientId,clientName:`${client.first_name||''} ${client.last_name||''}`.trim()||client.name||m.matter_client_name||m.client_name||'Client not listed',
      caseStatus:String(m.case_status||'').trim(),matterStatus:String(m.matter_status||'').trim(),caseType:String(m.matter_type||m.case_type||'').trim(),isActive:m.is_active!==false,
      withdrawalStatus:financeSnapshot?.withdrawalByMatter?.[String(m.id)]||'',matterWithdrawalStatus:withdrawalStatusFor(m),
      appointed:override.appointed??defaults.appointed, included:override.included??defaults.included,
      shareTrust:override.shareTrust??defaults.shareTrust,agreementAuthorized:override.agreementAuthorized===true,
      wip,workOB,availableTrust:trust,displayTrust:Math.max(0,Number(f.displayTrust)||0),oldestInvoiceDate:financeSnapshot?.oldestByMatter?.[String(m.id)]||'',unverified:!f.displayResolved}
  }),[matters,clientsById,financeFor,withdrawalStatusFor,changes,settings,financeSnapshot])
  const caseStatuses=useMemo(()=>uniqueLabels([...(filterOptions.caseStatuses||[]),...rows.map(m=>m.caseStatus),'Open']),[filterOptions.caseStatuses,rows])
  const matterStatuses=useMemo(()=>uniqueLabels([...(filterOptions.matterStatuses||[]),...rows.map(m=>m.matterStatus)]),[filterOptions.matterStatuses,rows])
  // Settings > Dropdown Options > Case Type is authoritative, as in Bulk Billing.
  const caseTypes=useMemo(()=>[...new Set((filterOptions.caseTypes||[]).map(value=>String(value||'').trim()).filter(Boolean))],[filterOptions.caseTypes])
  const matches=(selected,value)=>selected===null||selected.some(item=>normalized(item)===normalized(value))
  const effectiveCaseStatus=m=>!m.isActive&&(!m.caseStatus||normalized(m.caseStatus)==='open')?'Closed':m.caseStatus||'Open'
  const matchesMatterStatus=(selected,m)=>selected===null||selected.some(value=>value==='__blank__'?!m.matterStatus:normalized(value)===normalized(m.matterStatus))
  const visibleSettingsRows=rows.filter(m=>matches(caseStatusFilter,effectiveCaseStatus(m))&&matchesMatterStatus(matterStatusFilter,m)&&matches(caseTypeFilter,m.caseType))
  const settingsFilters=<div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'start',margin:'14px 0'}}>
    <SettingsFilter title="Case status" choices={caseStatuses.map(value=>({value,label:value}))} selected={caseStatusFilter} onChange={setCaseStatusFilter}/>
    <SettingsFilter title="Matter status" choices={[{value:'__blank__',label:'No Matter Status'},...matterStatuses.map(value=>({value,label:value}))]} selected={matterStatusFilter} onChange={setMatterStatusFilter}/>
    <SettingsFilter title="Case type" choices={caseTypes.map(value=>({value,label:value}))} selected={caseTypeFilter} onChange={setCaseTypeFilter}/>
    <span style={small}>{visibleSettingsRows.length} of {rows.length} matters shown</span>
  </div>
  const visibleReviewRows=rows.filter(m=>matches(reviewCaseStatusFilter,effectiveCaseStatus(m))&&matchesMatterStatus(reviewMatterStatusFilter,m)&&matches(reviewCaseTypeFilter,m.caseType)
    &&(reviewShowAppointed||(!m.appointed&&!/^dfps\b/i.test(m.caseType))))
  const inWithdrawal=m=>m?.matterWithdrawalStatus==='withdrawing'||m?.withdrawalStatus==='active'
  const withdrawalLabel=m=>inWithdrawal(m)?'In withdrawal':m?.withdrawalStatus==='released'?'Released':m?.withdrawalStatus==='complete'||m?.withdrawalStatus==='completed'?'Completed':'Not in withdrawal'
  const withdrawalRow=m=>({background:inWithdrawal(m)?'#fff1f2':undefined})
  const trustLabel=m=>m?.unverified?'—':USD(m?.displayTrust)
  const byId=new Map(rows.map(m=>[m.id,m]))
  const reviewFilters=<div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'start',margin:'12px 0'}}>
    <SettingsFilter title="Case status" choices={caseStatuses.map(value=>({value,label:value}))} selected={reviewCaseStatusFilter} onChange={setReviewCaseStatusFilter}/>
    <SettingsFilter title="Matter status" choices={[{value:'__blank__',label:'No Matter Status'},...matterStatuses.map(value=>({value,label:value}))]} selected={reviewMatterStatusFilter} onChange={setReviewMatterStatusFilter}/>
    <SettingsFilter title="Case type" choices={caseTypes.map(value=>({value,label:value}))} selected={reviewCaseTypeFilter} onChange={setReviewCaseTypeFilter}/>
    <label style={{fontSize:13,padding:8}}><input type="checkbox" checked={reviewShowAppointed} onChange={e=>setReviewShowAppointed(e.target.checked)}/> Show appointed / DFPS</label>
    <span style={small}>{visibleReviewRows.length} of {rows.length} matters shown</span>
  </div>
  const matterClientGroups=useMemo(()=>{
    const groups=new Map()
    for(const matter of matters){const id=String(matter.client_id||matter.client?.id||matter.clients?.id||'');if(id)groups.set(id,[...(groups.get(id)||[]),String(matter.id)])}
    return groups
  },[matters])
  const multipleMatterClients=useMemo(()=>[...matterClientGroups.entries()].filter(([,ids])=>ids.length>1).map(([clientId,ids])=>({
    clientId,clientName:rows.find(m=>m.clientId===clientId)?.clientName||'Client not listed',
    matters:ids.map(id=>rows.find(m=>m.id===id)).filter(Boolean).sort((a,b)=>a.name.localeCompare(b.name))
  })).sort((a,b)=>a.clientName.localeCompare(b.clientName)),[matterClientGroups,rows])
  const visiblePrimaryIds=new Set(visibleSettingsRows.map(m=>m.id))
  const visiblePrimaryGroups=multipleMatterClients.map(group=>({...group,matters:group.matters.filter(m=>visiblePrimaryIds.has(m.id))}))
    .filter(group=>group.matters.length>1&&`${group.clientName} ${group.matters.map(m=>m.name).join(' ')}`.toLowerCase().includes(primarySearch.trim().toLowerCase()))
  const primaryForClient=clientId=>{
    const ids=matterClientGroups.get(clientId)||[]
    if(ids.length===1)return ids[0]
    const selected=ids.filter(id=>replenishmentSettings[id]?.primary_replenishment_matter===true)
    return selected.length===1?selected[0]:''
  }
  const choosePrimary=async matter=>{
    if(!supabase||!userId||primarySaving||!matter.clientId)return
    setPrimarySaving(true);setReplenishmentError('');setPrimaryNotice('Saving primary matter…')
    try{
      const ids=matterClientGroups.get(matter.clientId)||[]
      const next={...replenishmentSettings}
      // Clear other source designations before selecting the new one.
      for(const id of ids.filter(id=>id!==matter.id))next[id]=await saveReplenishmentSettings(supabase,userId,id,{primary_replenishment_matter:false})
      next[matter.id]=await saveReplenishmentSettings(supabase,userId,matter.id,{primary_replenishment_matter:true})
      setReplenishmentSettings(next)
      setPrimaryNotice(matter.clientName+' — '+matter.name+' is now the primary replenishment matter.')
    }catch(error){
      setPrimaryNotice('')
      setReplenishmentError('Primary matter could not be saved: '+(error?.message||String(error)))
      try{setReplenishmentSettings(await loadReplenishmentSettings(supabase,userId))}catch{}
    }finally{setPrimarySaving(false)}
  }
  const first=visibleReviewRows.filter(r=>r.included&&r.wip>=minimum).map(r=>r.id)
  const visibleReviewIds=new Set(visibleReviewRows.map(r=>r.id))
  const chosen=(selected??first).filter(id=>visibleReviewIds.has(id)&&rows.some(m=>m.id===id&&m.included))
  const wipSortValue=m=>({invoice:Number(chosen.includes(m.id)),client:m.clientName,matter:m.name,wip:m.wip,workOB:m.workOB,trust:m.displayTrust,withdrawal:withdrawalLabel(m),controls:Number(m.included)*2+Number(m.shareTrust)})[wipSort.key]
  const sortedReviewRows=[...visibleReviewRows].sort((a,b)=>{
    const left=wipSortValue(a),right=wipSortValue(b)
    const compare=typeof left==='number'?left-right:String(left||'').localeCompare(String(right||''),undefined,{sensitivity:'base',numeric:true})
    return (wipSort.direction==='asc'?compare:-compare)||a.clientName.localeCompare(b.clientName)||a.name.localeCompare(b.name)
  })
  const wipHeader=(key,label)=><th key={key} style={cell}><button type="button" onClick={()=>setWipSort(current=>({key,direction:current.key===key&&current.direction==='asc'?'desc':'asc'}))} aria-label={'Sort by '+label} style={{border:0,background:'transparent',padding:0,font:'inherit',fontWeight:700,cursor:'pointer',textAlign:'left'}}>{label}{wipSort.key===key?(wipSort.direction==='asc'?' ▲':' ▼'):''}</button></th>
  const proposal=useMemo(()=>createWeeklyBillingProposal({matters:rows,minimumWip:minimum,selectedIds:chosen,authorizations:{}}),[rows,minimum,selected,reviewCaseStatusFilter,reviewMatterStatusFilter,reviewCaseTypeFilter,reviewShowAppointed])
  const setMatter=(id,field,value)=>setChanges(old=>({...old,[id]:{...(old[id]||settings.matters?.[id]||{}),[field]:value}}))
  const setBillingIncluded=async(id,value)=>{
    if(!cloudReady||!supabase||!userId){setNotice('Billing preference was not saved. Check the settings connection.');return}
    setMatter(id,'included',value)
    setSavingBillingPreference(true)
    setNotice('Saving Weekly Billing preference…')
    try{
      const {data:latest,error:readError}=await supabase.from('case_mio_user_state').select('json_value').eq('user_id',userId).eq('key',KEY).maybeSingle()
      if(readError)throw readError
      const remote=latest?.json_value&&typeof latest.json_value==='object'?latest.json_value:settings
      const override={...(remote.matters?.[id]||{}),...(changes[id]||{}),included:value}
      const next={...remote,matters:{...(remote.matters||{}),...changes,[id]:override}}
      const {error}=await supabase.from('case_mio_user_state').upsert({user_id:userId,key:KEY,json_value:next,raw_value:JSON.stringify(next),origin:'weekly_billing_review',updated_at:new Date().toISOString()},{onConflict:'user_id,key'})
      if(error)throw error
      setSettings(next);setChanges({});setNotice('Weekly Billing preference saved.')
    }catch(error){setNotice('Billing preference was not saved: '+(error?.message||String(error))+' Retry before leaving this page.')}
    finally{setSavingBillingPreference(false)}
  }
  const openSelectedInvoiceReview=()=>{
    if(!chosen.length){setNotice('Select a matter with WIP to review.');return}
    if(savingBillingPreference||Object.keys(changes).length){setNotice('Save pending Billing or Share changes before opening invoice review.');return}
    onOpenExistingWipReview?.(chosen)
  }
  const save=async()=>{
    if(!cloudReady||!supabase||!userId){setNotice('Settings not saved: cloud is unavailable.');return}
    if(settings.enableAtomicWeeklyTrustPosting===true&&!postingAvailable){setNotice('Atomic posting is not available in the database. Leave it off until release.');return}
    const next={...settings,matters:{...(settings.matters||{}),...changes}}
    setNotice('Saving...')
    const {error}=await supabase.from('case_mio_user_state').upsert({user_id:userId,key:KEY,json_value:next,raw_value:JSON.stringify(next),origin:'weekly_billing_review',updated_at:new Date().toISOString()},{onConflict:'user_id,key'})
    if(error){setNotice('Settings not saved: '+error.message);return}
    setSettings(next);setChanges({});setNotice('Billing preferences saved to Mio cloud settings.')
  }
  const preparePacket=async()=>{
    if(!financeSnapshot)throw new Error('Financial data unavailable')
    if(Object.keys(changes).length)throw new Error('Save or discard eligibility changes before preparing invoices.')
    const packet=prepareWeeklyInvoiceDrafts(financeSnapshot.entries,chosen)
    if(!packet.length){setNotice('No new WIP selected. Existing Work OB can still be reviewed for payment.')}
    setNotice('Rechecking all billing records...')
    const fresh=await loadWeeklyBillingReadOnly(supabase,userId)
    if(!validateWeeklyInvoiceSnapshot(packet,fresh.entries)){
      setFinanceSnapshot(fresh);setInvoicePacket(null)
      setNotice('Records changed since review. Review the updated entries before proceeding.');return
    }
    setFinanceSnapshot(fresh);setInvoicePacket(packet);setStep('payments')
    setNotice('Invoice approval packet prepared from fresh WIP records. No invoice was issued.')
  }
  // A previously checked matter drops out immediately when Billing is disabled.
  // Preserve the deliberate included override for appointed cases; the default
  // remains excluded, but the user's explicit eligibility choice takes priority.
  useEffect(()=>{setInvoicePacket(null)},[selected,changes,minimum,reviewCaseStatusFilter,reviewMatterStatusFilter,reviewCaseTypeFilter,reviewShowAppointed])
  const review=reconcileWeeklyBillingReview(proposal,Object.entries(approvals).filter(([,value])=>value===false).map(([id])=>id))
  const suggestions=possibleCrossMatterFunding(rows.map(m=>({...m,selectedWip:chosen.includes(m.id)?m.wip:0})))
  const atomicEnabled=postingAvailable&&settings.enableAtomicWeeklyTrustPosting===true
  // A displayed balance is an advisory figure. The attorney must affirm the
  // source's reconciled, unrestricted trust before it enters this run's plan.
  const atomicMatters=useMemo(()=>rows.map(m=>({...m,trustVerified:verifiedTrustSources[m.id]===true&&!m.unverified,unrestrictedFundsVerified:verifiedTrustSources[m.id]===true&&!m.unverified,verifiedAvailableTrust:Number(m.displayTrust)||0})),[rows,verifiedTrustSources])
  const atomicPlan=useMemo(()=>{
    if(!atomicEnabled||!financeSnapshot?.invoices)return {payments:[],totalCents:0}
    try{return buildAtomicTrustPaymentPlan({matters:atomicMatters,invoices:financeSnapshot.invoices,runId:atomicRunId||'preview'})}
    catch{return {payments:[],totalCents:0}}
  },[atomicEnabled,atomicMatters,financeSnapshot,atomicRunId])
  const postAtomicTrustPayments=async()=>{
    if(!supabase||!userId)throw new Error('Sign in to post trust payments.')
    if(!financeSnapshot?.invoices?.length||financeLoading||financeError)throw new Error('Refresh the invoice records before posting.')
    if(Object.keys(changes).length)throw new Error('Save or discard billing eligibility changes before posting.')
    const plan=buildAtomicTrustPaymentPlan({matters:atomicMatters,invoices:financeSnapshot.invoices,runId:atomicRunId})
    const toPost=plan.payments.filter(p=>atomicApprovals[`${p.invoiceId}:${p.sourceMatterId}:${p.amountCents}`]===true)
    if(!toPost.length)throw new Error('No approved payments to post.')
    const fresh=await loadWeeklyBillingReadOnly(supabase,userId)
    const original=new Map(financeSnapshot.invoices.map(invoice=>[String(invoice.id),invoice]))
    if(toPost.some(p=>{
      const before=original.get(String(p.invoiceId)),now=fresh.invoices.find(invoice=>String(invoice.id)===String(p.invoiceId))
      return !before||!now||before.updated_at!==now.updated_at||before.balance!==now.balance||before.amount_paid!==now.amount_paid||before.status!==now.status
    })){
      setFinanceSnapshot(fresh);setVerifiedTrustSources({});setAtomicApprovals({});setAtomicRunId(crypto.randomUUID())
      throw new Error('An invoice changed. Review current balances and approve a new plan.')
    }
    const total=toPost.reduce((sum,p)=>sum+p.amountCents,0)/100
    if(!window.confirm(`Post ${toPost.length} trust payment(s) totaling ${USD(total)}?\n\nThis records the trust-to-earned-fee allocation in Mio's ledger. It does not move bank funds; physical transfers are reconciled separately.`))return {cancelled:true}
    setAtomicBusy(true);setAtomicNotice('')
    try{
      const results=[]
      for(const p of toPost){
        const {data,error}=await supabase.rpc('mio_post_weekly_trust_payment_v1',{
          p_idempotency_key:p.idempotencyKey,
          p_source_matter_id:p.sourceMatterId,
          p_destination_matter_id:p.destinationMatterId,
          p_invoice_id:p.invoiceId,
          p_amount_cents:p.amountCents,
          p_expected_invoice_updated_at:p.expectedInvoiceUpdatedAt
        })
        if(error){results.push({status:'failed',message:error.message});break}
        results.push({status:data?.status||'unknown'})
      }
      const posted=results.filter(r=>r.status==='ledger_posted'||r.status==='already_posted').length
      const failed=results.filter(r=>r.status==='failed'||!['ledger_posted','already_posted'].includes(r.status)).length
      setAtomicNotice(`${posted} posted${failed?', posting stopped after an error; inspect the ledger before retrying':''}.`)
      await refreshFinancialSnapshot()
      if(posted&&onPayOwnMatterTrust)await onPayOwnMatterTrust()
      if(posted&&!failed)setStep('unpaid')
      return {posted,failed}
    }finally{setAtomicBusy(false)}
  }
  const stageForReview=async()=>{
    if(!supabase||!userId||!cloudReady||!invoicePacket)throw new Error('Verified invoice packet and authenticated cloud settings required')
    if(Object.keys(changes).length)throw new Error('Save the matter-eligibility changes before preparing the final review.')
    setPacketBusy(true)
    try {
      const fresh=await loadWeeklyBillingReadOnly(supabase,userId)
      if(!validateWeeklyInvoiceSnapshot(invoicePacket,fresh.entries)){
        setInvoicePacket(null);setFinanceSnapshot(fresh)
        throw new Error('WIP changed after review. Restart invoice approval.')
      }
      const included=new Set(rows.filter(m=>m.included).map(m=>m.id))
      if(invoicePacket.some(p=>!included.has(p.matterId)))
        throw new Error('A selected matter is excluded. Restart review.')
      const id=crypto.randomUUID(),now=new Date().toISOString()
      const packet={id,createdAt:now,status:'prepared_unposted',minimumWip:minimum,
        invoices:invoicePacket.map(p=>({matterId:p.matterId,entryIds:p.entryIds,totalCents:p.totalCents})),
        rejectedPaymentIds:Object.entries(approvals).filter(([,v])=>v===false).map(([id])=>id),
        proposalSummary:{workCents:Math.round(proposal.totalWip*100),paymentsCents:0,transfersAuthorized:false},
        financialTransfersEnabled:atomicEnabled}
      const {error}=await supabase.from('case_mio_user_state').upsert({
        user_id:userId,key:'mioWeeklyBillingPreparedReviewV1',json_value:packet,
        raw_value:JSON.stringify(packet),origin:'weekly_billing_review',
        updated_at:now},{onConflict:'user_id,key'})
      if(error)throw new Error(error.message)
      setNotice('Approval packet saved in Mio as PREPARED — NOT POSTED. No invoice, payment, or withdrawal was changed.')
      setStep('unpaid')
    }finally{setPacketBusy(false)}
  }
  const ownPaymentRows=rows.filter(m=>m.included&&m.workOB>0.005&&m.displayTrust>0.005)
  const selectedOwnPaymentRows=ownPaymentRows.filter(m=>!ownPaymentExcluded.includes(m.id))
  const paySelectedOwnMatterTrust=async()=>{
    if(ownPaymentBusy)return
    if(!postingAvailable||!supabase||!userId){setNotice('Atomic same-matter posting is unavailable. No payment was made.');return}
    if(financeLoading||financeError||!selectedOwnPaymentRows.length){setNotice('Select a matter with an outstanding invoice and displayed trust.');return}
    setOwnPaymentBusy(true)
    let posted=0
    try{
      const fresh=await loadWeeklyBillingReadOnly(supabase,userId)
      const requests=[]
      for(const matter of selectedOwnPaymentRows){
        let remaining=Math.round(Math.min(matter.displayTrust,matter.workOB)*100)
        const invoices=fresh.invoices.filter(invoice=>String(invoice.matter_id)===matter.id&&invoice.invoice_type==='services'&&['outstanding','partially_paid'].includes(invoice.status)&&Number(invoice.balance)>0)
          .sort((a,b)=>String(a.issue_date||'').localeCompare(String(b.issue_date||''))||String(a.id).localeCompare(String(b.id)))
        for(const invoice of invoices){
          const amountCents=Math.min(remaining,Math.round(Number(invoice.balance)*100))
          if(amountCents<=0)break
          requests.push({matter,invoice,amountCents,idempotencyKey:`weekly-own:${atomicRunId}:${invoice.id}:${amountCents}`})
          remaining-=amountCents
        }
      }
      if(!requests.length){setFinanceSnapshot(fresh);setNotice('These invoices are already paid or no longer eligible. No payment was made.');return}
      const total=requests.reduce((sum,request)=>sum+request.amountCents,0)/100
      if(!window.confirm(`Apply ${USD(total)} from trust to ${requests.length} invoice(s) in ${selectedOwnPaymentRows.length} selected matter(s)?\n\nMio will record each invoice payment and its trust deduction together. This does not move money between bank accounts.`))return
      let failed=''
      for(const request of requests){
        const {data,error}=await supabase.rpc('mio_post_weekly_trust_payment_v1',{
          p_idempotency_key:request.idempotencyKey,p_source_matter_id:request.matter.id,
          p_destination_matter_id:request.matter.id,p_invoice_id:request.invoice.id,
          p_amount_cents:request.amountCents,p_expected_invoice_updated_at:request.invoice.updated_at
        })
        if(error){failed=error.message||String(error);break}
        if(!['ledger_posted','already_posted'].includes(data?.status)){failed='Mio returned an unrecognized payment status. Review the ledger before retrying.';break}
        posted++
      }
      await refreshFinancialSnapshot()
      if(posted&&onPayOwnMatterTrust)await onPayOwnMatterTrust()
      setNotice(failed?`${posted} invoice payment(s) posted. The remaining payments stopped: ${failed} Review current balances before trying again.`:`${posted} invoice payment(s) posted and verified by Mio. Refresh bank transfer records separately.`)
      if(posted&&!failed)setStep('unpaid')
    }catch(error){setNotice(`${posted?`${posted} invoice payment(s) were posted. `:'No payment was confirmed. '}Refresh current invoices before taking another action: ${error?.message||error}`)}
    finally{setOwnPaymentBusy(false)}
  }
  return <div role="dialog" aria-label="Weekly Billing Review" style={{position:'fixed',inset:18,zIndex:100000,background:'#fff',color:'#13263d',border:'2px solid #94a3b8',borderRadius:12,boxShadow:'0 24px 70px #0005',overflow:'auto',padding:20}}>
    <header style={{display:'flex',gap:15,justifyContent:'space-between',alignItems:'center',flexWrap:'wrap'}}>
      <div><h2 style={{margin:'0 0 3px'}}>Weekly Billing — Review Workspace</h2><div style={small}>{atomicEnabled?'Cross-matter atomic posting enabled':'Review invoices, then confirm each same-matter trust payment'} · Accounting entries do not move bank funds · Appointed matters excluded by default</div></div>
      <div style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
        {step==='wip'&&onOpenExistingWipReview&&(chosen.length?<button type="button" style={{...button,background:'#1d4ed8',color:'#fff',fontSize:17,fontWeight:800,padding:'12px 18px'}} disabled={savingBillingPreference||!!Object.keys(changes).length} onClick={openSelectedInvoiceReview}>Next: Review {chosen.length} invoice{chosen.length===1?'':'s'} →</button>:<button type="button" style={{...button,background:'#1d4ed8',color:'#fff',fontSize:17,fontWeight:800,padding:'12px 18px'}} onClick={()=>setStep('payments')}>Next: Payment Preview →</button>)}
        {step==='payments'&&onPayOwnMatterTrust&&(selectedOwnPaymentRows.length?<button type="button" style={{...button,background:'#1d4ed8',color:'#fff',fontSize:17,fontWeight:800,padding:'12px 18px'}} disabled={ownPaymentBusy||!postingAvailable} onClick={paySelectedOwnMatterTrust}>Next: Review {selectedOwnPaymentRows.length} trust payment{selectedOwnPaymentRows.length===1?'':'s'} →</button>:<button type="button" style={{...button,background:'#1d4ed8',color:'#fff',fontSize:17,fontWeight:800,padding:'12px 18px'}} onClick={()=>setStep('unpaid')}>Next: Unpaid Balances →</button>)}
        <button style={button} onClick={onClose}>Close ×</button>
      </div>
    </header>
    {paralegalBillingReviewCount > 0 && <section style={{border:'1px solid #fca5a5',background:'#fef2f2',borderRadius:8,padding:'10px 12px',margin:'0 0 14px',display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,flexWrap:'wrap'}}>
      <span><strong>{paralegalBillingReviewCount}</strong> paralegal billing activit{paralegalBillingReviewCount === 1 ? 'y is' : 'ies are'} awaiting your approval. Approval is handled in the Paralegal page and posts a single billing entry — never duplicated here.</span>
      {onReviewParalegalBilling && <button type="button" onClick={onReviewParalegalBilling} style={{...button,background:'#2f6584',color:'#fff',fontWeight:800}}>Review in Paralegal</button>}
    </section>}
    <nav style={{display:'flex',gap:8,flexWrap:'wrap',margin:'18px 0'}}>
      {['wip','payments','unpaid','settings'].map((s,i)=><button key={s} style={{...button,background:step===s?'#dbeafe':'white',fontWeight:step===s?700:400}} onClick={()=>setStep(s)}>{i+1}. {({wip:'WIP Review',payments:'Payment Preview (after invoices)',unpaid:'Unpaid Balances',settings:'Settings'})[s]}</button>)}
    </nav>
    {financeLoading&&<p role="status">Loading recorded WIP and invoices…</p>}
    {financeError&&<p role="alert" style={{color:'#991b1b'}}>Financial records could not be loaded: {financeError}</p>}
    {financeSnapshot&&<p style={small}>Read-only records loaded: {financeSnapshot.recordCount.entries} billing entries; {financeSnapshot.recordCount.invoices} invoices. Trust remains unverified.</p>}
    {cloudError&&<p role="alert" style={{color:'#991b1b'}}>Settings connection: {cloudError}</p>}
    {notice&&<p role="status" style={{background:'#eff6ff',padding:8}}>{notice}</p>}
    {step==='wip'&&<>
      <h3>Work in progress — largest first</h3>
      <p style={small}>Open, non-appointed, non-DFPS matters appear by default. WIP, Work OB and trust use Bulk Billing's finance calculation. Trust shown is a displayed balance, not verified funds for payment.</p>
      {reviewFilters}
      <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',minWidth:1050}}><thead><tr>{[['invoice','Invoice'],['client','Client'],['matter','Matter'],['wip','WIP'],['workOB','Work OB'],['trust','Trust balance (displayed)'],['withdrawal','Withdrawal'],['controls','Small controls']].map(([key,label])=>wipHeader(key,label))}</tr></thead><tbody>
        {sortedReviewRows.map(m=><tr key={m.id} style={withdrawalRow(m)}>
          <td style={cell}><input type="checkbox" aria-label={'Select WIP '+m.clientName+' '+m.name} checked={m.included&&chosen.includes(m.id)} disabled={!m.included} onChange={e=>setSelected(old=>e.target.checked?[...new Set([...(old??first),m.id])]:(old??first).filter(x=>x!==m.id))}/></td>
          <td style={cell}>{m.clientName}</td><td style={cell}>{m.name}{m.appointed&&<span style={small}> · Appointed</span>}</td><td style={cell}>{USD(m.wip)}</td><td style={cell}>{USD(m.workOB)}</td><td style={cell}>{trustLabel(m)}</td><td style={cell}>{withdrawalLabel(m)}</td>
          <td style={cell}><label style={small}><input type="checkbox" checked={m.included} disabled={savingBillingPreference||!cloudReady} onChange={e=>setBillingIncluded(m.id,e.target.checked)}/> Billing</label> <label style={small}><input type="checkbox" checked={m.shareTrust} disabled={savingBillingPreference} onChange={e=>setMatter(m.id,'shareTrust',e.target.checked)}/> Share</label></td>
        </tr>)}
      </tbody></table></div><p><strong>Selected WIP: {USD(proposal.totalWip)}</strong></p>
      <p style={small}>Next opens Mio's invoice approval screen for the selected WIP. No invoice is created until you approve it there. Payment Preview follows invoice creation.</p>
      {!!Object.keys(changes).length&&<button type="button" style={{...button,background:'#fef3c7',fontWeight:700,marginRight:8}} disabled={savingBillingPreference||!cloudReady} onClick={save}>Save pending Billing / Share changes</button>}
      <button style={button} onClick={()=>{if(!savingBillingPreference&&(!Object.keys(changes).length||window.confirm('Reload Mio to get the latest billing and invoice balances? Unsaved weekly billing checkbox changes will be lost.')))window.location.reload()}} disabled={savingBillingPreference}>Reload Mio balances after billing</button>
    </>}
    {step==='payments'&&<>
      <h3>Invoice approval packet</h3>
      {invoicePacket&&<section style={{background:'#f1f5f9',padding:12,borderRadius:8}}>
        <strong>{invoicePacket.length} proposed invoice(s), unissued</strong>
        {invoicePacket.map(p=><div key={p.matterId} style={{padding:'7px 0',borderBottom:'1px solid #cbd5e1',...withdrawalRow(byId.get(p.matterId))}}>
          {byId.get(p.matterId)?.clientName} · {byId.get(p.matterId)?.name||p.matterId}: {USD(p.totalCents/100)} — {p.entryIds.length} WIP entries · Trust {trustLabel(byId.get(p.matterId))} · {withdrawalLabel(byId.get(p.matterId))}
        </div>)}
        <p style={small}>The packet is a verified review snapshot, not an invoice. Records must be checked again before an authorized invoice posting operation.</p>
      </section>}
      <h3>Proposed trust payments</h3>
      <p style={small}>Same-matter payments use one atomic database transaction per invoice. Cross-matter payments require the source matter's Share Trust setting and a verified fee agreement; those remain separately controlled in Settings.</p>
      {suggestions.length>0&&<section style={{border:'1px solid #d97706',background:'#fffbeb',padding:12,borderRadius:8,marginBottom:12}}>
        <strong>Possible cross-matter sharing — NOT authorized or payable yet</strong>
        <p style={small}>These amounts use displayed trust balances only. Funds, agreement authorization, and all outstanding obligations must be verified before any payout.</p>
        {suggestions.map(p=><div key={p.id} style={{marginBottom:8,background:inWithdrawal(byId.get(p.sourceMatterId))||inWithdrawal(byId.get(p.destinationMatterId))?'#fff1f2':undefined}}><strong>{p.sourceName}</strong> → {p.destinationName} · up to {USD(p.amount)} (unverified) · Source trust {trustLabel(byId.get(p.sourceMatterId))} · Source {withdrawalLabel(byId.get(p.sourceMatterId))} · Destination {withdrawalLabel(byId.get(p.destinationMatterId))}</div>)}
      </section>}
      <section style={{border:'1px solid #cbd5e1',borderRadius:8,padding:12,margin:'12px 0'}}>
        <strong>Same-matter trust payment approvals</strong>
        <p style={small}>Only existing outstanding invoices are eligible. These displayed balances are indications, not authorization. Mio will recalculate and ask you to confirm the actual amount before posting.</p>
        <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',minWidth:780}}><thead><tr>{['Pay','Client and matter','Work OB','Trust amount','Withdrawal'].map(label=><th key={label} style={{...cell,color:'#13263d',fontWeight:700}}>{label}</th>)}</tr></thead><tbody>
          {ownPaymentRows.map(m=><tr key={m.id} style={withdrawalRow(m)}>
            <td style={cell}><input aria-label={`Pay ${m.clientName} ${m.name} from trust`} type="checkbox" checked={!ownPaymentExcluded.includes(m.id)} onChange={e=>setOwnPaymentExcluded(previous=>e.target.checked?previous.filter(id=>id!==m.id):[...new Set([...previous,m.id])])}/></td>
            <td style={cell}>{m.clientName} · {m.name}</td>
            <td style={{...cell,fontWeight:700}}>{USD(m.workOB)}</td>
            <td style={{...cell,fontWeight:700}}>{trustLabel(m)}</td>
            <td style={cell}>{withdrawalLabel(m)}</td>
          </tr>)}
        </tbody></table></div>
        {!postingAvailable&&<p role="alert" style={{color:'#991b1b'}}>Atomic same-matter posting is unavailable. Do not use Bulk Billing's older trust payment action.</p>}
        <p style={small}>Cross-matter payments are NOT included in this action. Individual invoice-level payments remain available in Mio's invoice detail workflow.</p>
      </section>
      {atomicEnabled&&<section style={{border:'2px solid #b91c1c',background:'#fef2f2',padding:12,borderRadius:8,margin:'12px 0'}}>
        <strong>Atomic trust posting (enabled)</strong>
        <p style={small}><strong>This records an accounting allocation in Mio's ledger only — it does not move bank funds.</strong> The physical trust-to-operating transfer is reconciled separately. Verify each source's trust against the bank and restrictions for this run, then approve each proposed payment. The server checks the ledger and invoice again before posting.</p>
        {rows.filter(m=>m.included&&m.displayTrust>0.005).map(m=><label key={m.id} style={{display:'block',padding:5,...withdrawalRow(m)}}><input type="checkbox" disabled={m.unverified||atomicBusy} checked={verifiedTrustSources[m.id]===true} onChange={e=>{setVerifiedTrustSources(x=>({...x,[m.id]:e.target.checked}));setAtomicApprovals({})}}/> I verified unrestricted trust for {m.clientName} · {m.name} ({trustLabel(m)} displayed)</label>)}
        {atomicPlan.payments.length===0&&<p style={small}>No eligible invoice payments were found with the current advisory trust and invoice data.</p>}
        {atomicPlan.payments.map(p=>{
          const key=`${p.invoiceId}:${p.sourceMatterId}:${p.amountCents}`
          return <div key={key} style={{padding:7,borderBottom:'1px solid #fecaca',display:'flex',alignItems:'center',gap:10,background:inWithdrawal(byId.get(p.sourceMatterId))||inWithdrawal(byId.get(p.destinationMatterId))?'#fff1f2':undefined}}>
            <label><input type="checkbox" checked={atomicApprovals[key]===true} onChange={e=>setAtomicApprovals(x=>({...x,[key]:e.target.checked}))}/> Approve</label>
            <span>{byId.get(p.sourceMatterId)?.clientName} · {byId.get(p.sourceMatterId)?.name||p.sourceMatterId} → {p.destinationMatterId===p.sourceMatterId?'own invoice':'cross-matter invoice'} · {USD(p.amountCents/100)} · Trust {trustLabel(byId.get(p.sourceMatterId))} · Source {withdrawalLabel(byId.get(p.sourceMatterId))} · Destination {withdrawalLabel(byId.get(p.destinationMatterId))}</span>
          </div>
        })}
        <p><strong>Approved total: {USD(atomicPlan.payments.filter(p=>atomicApprovals[`${p.invoiceId}:${p.sourceMatterId}:${p.amountCents}`]===true).reduce((sum,p)=>sum+p.amountCents,0)/100)}</strong></p>
        <button style={button} disabled={atomicBusy||!atomicPlan.payments.some(p=>atomicApprovals[`${p.invoiceId}:${p.sourceMatterId}:${p.amountCents}`]===true)} onClick={()=>postAtomicTrustPayments().catch(error=>setAtomicNotice(error?.message||String(error)))}>Post approved trust payments (atomic)</button>
        {atomicNotice&&<p style={small}>{atomicNotice}</p>}
      </section>}
      {proposal.payments.map(p=><section key={p.id} style={{padding:10,margin:'9px 0',border:p.crossMatter?'2px solid #d97706':'1px solid #cbd5e1',borderRadius:8,background:inWithdrawal(byId.get(p.sourceMatterId))||inWithdrawal(byId.get(p.destinationMatterId))?'#fff1f2':undefined}}>
        <div><strong>{byId.get(p.destinationMatterId)?.clientName} · {p.destinationName} — {USD(p.amount)}</strong>{p.crossMatter&&<strong style={{color:'#a16207'}}> · CROSS-MATTER</strong>}</div>
        <div style={small}>Funds from {p.sourceName} → invoice of {p.destinationName} · Source trust {trustLabel(byId.get(p.sourceMatterId))} · Source {withdrawalLabel(byId.get(p.sourceMatterId))} · Destination {withdrawalLabel(byId.get(p.destinationMatterId))}</div>
        <label><input type="checkbox" checked={approvals[p.id]!==false} onChange={e=>setApprovals(x=>({...x,[p.id]:e.target.checked}))}/> Approve this payment for this run</label>
        <div style={{float:'right'}}>{[p.destinationMatterId,p.sourceMatterId].filter((x,i,a)=>a.indexOf(x)===i).map(id=>{
          const m=rows.find(x=>x.id===id)
          return <span key={id} style={{display:'inline-flex',gap:6,marginLeft:10}}><label style={small}><input type="checkbox" checked={m.included} onChange={e=>setMatter(id,'included',e.target.checked)}/> Billing</label><label style={small}><input type="checkbox" checked={m.shareTrust} onChange={e=>setMatter(id,'shareTrust',e.target.checked)}/> Share ({m.name})</label></span>
        })}</div><div style={{clear:'both'}}/>
      </section>)}
      {proposal.payments.length>0&&<p><strong>Separate proposal total: {USD(review.totalPayments)}</strong></p>}
      <button style={button} onClick={()=>stageForReview().catch(error=>setNotice('Could not save prepared review: '+(error?.message||error)))} disabled={packetBusy||!invoicePacket}>Save prepared review (no postings)</button>
      {onOpenExistingWipReview&&invoicePacket?.length>0&&<button style={{...button,background:'#dbeafe',fontWeight:700}} disabled={packetBusy} onClick={()=>stageForReview().then(()=>onOpenExistingWipReview(invoicePacket.map(x=>x.matterId))).catch(error=>setNotice('Invoice handoff stopped: '+(error?.message||error)))}>Save review & open Mio invoice approval</button>}
      <button style={button} onClick={()=>setStep('unpaid')}>Review projected unpaid balances →</button>
    </>}
    {step==='unpaid'&&<>
      <h3>Projected unpaid balances — manual review</h3>
      {onOpenReplenishmentReview&&<section style={{border:'1px solid #9ca3af',background:'#f8fafc',borderRadius:9,padding:12,margin:'12px 0'}}><strong>Next: Trust Replenishment Review</strong><p style={small}>After Section A invoices and trust payments have finished posting, refresh and review low-trust matters. Preparing a weekly billing packet is not proof that payments posted. No replenishment email is sent without your separate approval.</p><button type="button" style={{...button,background:'#dbeafe',fontWeight:700}} disabled={financeLoading||packetBusy||atomicBusy} onClick={async()=>{try{setNotice('Refreshing final financial records for replenishment…');await onOpenReplenishmentReview();}catch(error){setNotice('Replenishment handoff stopped: '+(error?.message||error))}}}>Continue to Trust Replenishment →</button></section>}
      <p style={small}>These projections include selected WIP that has not been invoiced. Withdrawal changes are not enabled in preview mode. No appointment-based withdrawal recommendation is made.</p>
      <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',minWidth:850}}><thead><tr><th style={cell}>Client</th><th style={cell}>Matter</th><th style={cell}>Projected unpaid</th><th style={cell}>Trust balance (displayed)</th><th style={cell}>Withdrawal status</th></tr></thead><tbody>{review.matters.filter(m=>m.included&&m.unpaid>0).map(m=>{
        const original=byId.get(m.id)
        const status=original?.withdrawalStatus
        return <tr key={m.id} style={withdrawalRow(original)}><td style={cell}>{original?.clientName}</td><td style={cell}><label><input type="checkbox" checked={withdrawSelected.includes(m.id)} disabled={m.appointed||inWithdrawal(original)||status==='released'||status==='complete'||withdrawMarked.includes(m.id)} onChange={e=>setWithdrawSelected(current=>e.target.checked?[...new Set([...current,m.id])]:current.filter(id=>id!==m.id))}/> {m.name}</label></td><td style={cell}>{USD(m.unpaid)}</td><td style={cell}>{trustLabel(original)}</td><td style={cell}>{withdrawMarked.includes(m.id)?'Marked for withdrawal (administrative)':inWithdrawal(original)?'Already in withdrawal':status==='released'?'Released — no active withdrawal':status==='complete'?'Completed':m.appointed?'Appointed — exempt':'Not in withdrawal — verify trust before marking'}</td></tr>
      })}</tbody></table></div>
      {onMarkWithdrawals&&<section style={{marginTop:12,padding:12,border:'1px solid #cbd5e1',borderRadius:8}}>
        <p style={small}>Check matters individually, then confirm. Mio will recheck unpaid invoices, trust funds, client identity, sharing eligibility, and current withdrawal status. Matters without verified records will be skipped. This does not terminate representation.</p>
        <button style={button} disabled={withdrawBusy||!withdrawSelected.length} onClick={async()=>{
          setWithdrawBusy(true)
          try {
            const result=await onMarkWithdrawals(withdrawSelected)
            if(result?.updated){
              setWithdrawMarked(old=>[...new Set([...old,...(result.updatedIds||[])])])
              setWithdrawSelected([])
              setNotice(result.updated+' verified matter(s) flagged for withdrawal.'+(result.skipped?.length?' '+result.skipped.length+' skipped.':''))
            } else setNotice(result?.cancelled?'Withdrawal marking canceled.':'No withdrawal flags were changed.')
          }catch(error){setNotice('Withdrawal marking stopped: '+(error?.message||error))}
          finally{setWithdrawBusy(false)}
        }}>Mark selected matters for withdrawal</button>
      </section>}
    </>}
    {step==='settings'&&<>
      <h3>Weekly Billing Settings</h3>
      <div role="tablist" aria-label="Weekly Billing Settings sections" style={{display:'flex',gap:8,margin:'10px 0 16px'}}>
        <button type="button" role="tab" aria-selected={settingsTab==='matters'} style={{...button,background:settingsTab==='matters'?'#dbeafe':'#fff',fontWeight:settingsTab==='matters'?700:400}} onClick={()=>setSettingsTab('matters')}>Matter settings</button>
        <button type="button" role="tab" aria-selected={settingsTab==='primary'} style={{...button,background:settingsTab==='primary'?'#dbeafe':'#fff',fontWeight:settingsTab==='primary'?700:400}} onClick={()=>setSettingsTab('primary')}>Clients with multiple matters ({visiblePrimaryGroups.length})</button>
      </div>
      {settingsTab==='matters'&&<section role="tabpanel" aria-label="Matter settings">
      <label>Minimum WIP ($) <input type="number" min="0" value={settings.minimumWip??150} onChange={e=>setSettings(x=>({...x,minimumWip:e.target.value}))}/></label>
      <p style={small}>Appointed matters default to excluded. The filters below change which rows you see; they do not change saved billing preferences.</p>
      {settingsFilters}
      <div style={{margin:'10px 0',padding:10,border:'1px solid #b91c1c',borderRadius:8,background:'#fef2f2'}}>
        <label><input type="checkbox" disabled={!postingAvailable} checked={settings.enableAtomicWeeklyTrustPosting===true&&postingAvailable} onChange={e=>setSettings(x=>({...x,enableAtomicWeeklyTrustPosting:e.target.checked}))}/> <strong>Enable atomic trust posting {postingAvailable?'(requires financial review)':'(not released)'}</strong></label>
        <p style={small}>This records trust payments against earned-fee invoices, including separately authorized cross-matter payments. It does not transfer money between bank accounts. {postingAvailable?'Verify trust funds and applicable signed fee agreements before enabling.':'The database posting permission has not been released; this option will unlock only after the server is ready.'}</p>
      </div>
      <p style={small}>The other checkboxes save with “Save Billing Settings.” Use “Clients with multiple matters” to choose the primary trust replenishment matter.</p>
      <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',minWidth:1050}}><thead><tr>{['Client','Matter','Trust balance (displayed)','Withdrawal','Appointed','Weekly Billing','Share Trust','Cross-matter agreement verified'].map(x=><th style={cell} key={x}>{x}</th>)}</tr></thead><tbody>{visibleSettingsRows.map(m=><tr key={m.id} style={withdrawalRow(m)}>
        <td style={cell}>{m.clientName}</td><td style={cell}>{m.name}</td><td style={cell}>{trustLabel(m)}</td><td style={cell}>{withdrawalLabel(m)}</td>
        <td style={cell}><input aria-label={'Appointed '+m.name} type="checkbox" checked={m.appointed} onChange={e=>{setMatter(m.id,'appointed',e.target.checked);setChanges(prev=>({...prev,[m.id]:{...(prev[m.id]||{}),appointed:e.target.checked,included:!e.target.checked,shareTrust:!e.target.checked}}))}}/></td>
        <td style={cell}><input aria-label={'Billing '+m.name} type="checkbox" checked={m.included} onChange={e=>setMatter(m.id,'included',e.target.checked)}/></td>
        <td style={cell}><input aria-label={'Share trust '+m.name} type="checkbox" checked={m.shareTrust} onChange={e=>setMatter(m.id,'shareTrust',e.target.checked)}/></td>
        <td style={cell}><input aria-label={'Cross-matter fee agreement verified '+m.name} type="checkbox" checked={m.agreementAuthorized} onChange={e=>setMatter(m.id,'agreementAuthorized',e.target.checked)} title="Check only after reviewing the signed agreement and confirming it permits this matter's trust to pay another matter's earned fees."/></td>
      </tr>)}</tbody></table></div>
      <p><button style={button} onClick={save} disabled={!cloudReady}>Save Billing Settings</button></p>
      </section>}
      {settingsTab==='primary'&&<section role="tabpanel" aria-label="Clients with multiple matters">
        <p style={small}>Choose one primary matter for each client. Mio uses it for trust replenishment requests. This does not combine trust ledgers or authorize paying another matter's invoice. Each choice saves immediately.</p>
        {settingsFilters}
        <label>Find client or matter <input type="search" value={primarySearch} onChange={e=>setPrimarySearch(e.target.value)} style={{marginLeft:8,minWidth:250}}/></label>
        <span style={{...small,marginLeft:12}}>{visiblePrimaryGroups.length} clients with multiple matching matters</span>
        {replenishmentLoading&&<p role="status">Loading primary matter selections…</p>}
        {primaryNotice&&<p role="status" style={{color:'#166534'}}>{primaryNotice}</p>}
        {replenishmentError&&<p role="alert" style={{color:'#991b1b'}}>Primary matter settings: {replenishmentError} <button type="button" onClick={async()=>{setReplenishmentLoading(true);setReplenishmentError('');try{setReplenishmentSettings(await loadReplenishmentSettings(supabase,userId))}catch(error){setReplenishmentError(error?.message||String(error))}finally{setReplenishmentLoading(false)}}}>Retry loading</button></p>}
        {!replenishmentLoading&&visiblePrimaryGroups.map(group=><div key={group.clientId} style={{border:'1px solid #cbd5e1',borderRadius:8,margin:'12px 0',padding:12}}>
          <strong>{group.clientName}</strong> <span style={small}>· {group.matters.length} shown of {(matterClientGroups.get(group.clientId)||[]).length} matters{!primaryForClient(group.clientId)?' · Select a primary matter':!group.matters.some(m=>m.id===primaryForClient(group.clientId))?' · Primary matter hidden by filters':''}</span>
          <table style={{width:'100%',borderCollapse:'collapse',marginTop:8}}><thead><tr>{['Primary','Matter','Case status','Trust balance (displayed)','Withdrawal'].map(label=><th key={label} style={cell}>{label}</th>)}</tr></thead><tbody>
            {group.matters.map(m=><tr key={m.id} style={withdrawalRow(m)}><td style={cell}><input type="radio" name={'primary-trust-'+group.clientId} aria-label={'Primary trust matter for '+group.clientName+': '+m.name} checked={primaryForClient(group.clientId)===m.id} disabled={primarySaving||replenishmentLoading||!!replenishmentError} onChange={()=>choosePrimary(m)}/></td><td style={cell}>{m.name}</td><td style={cell}>{effectiveCaseStatus(m)}</td><td style={cell}>{trustLabel(m)}</td><td style={cell}>{withdrawalLabel(m)}</td></tr>)}
          </tbody></table>
        </div>)}
        {!visiblePrimaryGroups.length&&!replenishmentLoading&&<p>No clients with multiple matters match these filters.</p>}
      </section>}
    </>}
  </div>
}
