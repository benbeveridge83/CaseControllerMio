  const [replenishmentReview,setReplenishmentReview]=useState({open:false,loading:false,rows:[],message:'',error:''})
  const [replenishmentSettingsOpen,setReplenishmentSettingsOpen]=useState(false)
  const replenishmentSendingRef=useRef(false)
  const [financeSyncReport,setFinanceSyncReport]=useState({state:'unchecked',message:'LawPay has not been checked in this session.'})
  const [lawPayAttributionEditor,setLawPayAttributionEditor]=useState(null)

  useEffect(()=>{
    if(!session?.user?.id)return
    const visible=page==='billing'||page==='lawpay'||(page==='tasks'&&['finances','accounting'].includes(clientDashboardTab))
    if(!visible)return
    const check=()=>{if(document.visibilityState==='visible')refreshLawPayFinancialData({silent:true}).catch(()=>{})}
    check()
    const timer=window.setInterval(check,120000)
    window.addEventListener('focus',check)
    return()=>{window.clearInterval(timer);window.removeEventListener('focus',check)}
  },[page,billingTab,clientDashboardTab,session?.user?.id])

  useEffect(()=>{
    if(!session?.user?.id||page!=='withdrawals')return
    // Withdrawal rows show the same trust balance Bulk billing shows, so load the same
    // read-only records as soon as this page opens and whenever it regains focus. The
    // LawPay gateway sync stays on Billing and LawPay; this page never posts money, and
    // it must never present a balance calculated from records it did not load.
    const load=()=>{if(document.visibilityState==='visible')refreshMioFinancialGraphData().catch(()=>{})}
    load()
    const timer=window.setInterval(load,120000)
    window.addEventListener('focus',load)
    return()=>{window.clearInterval(timer);window.removeEventListener('focus',load)}
  },[page,session?.user?.id])

  function relatedReplenishmentMatterIds(primary,cfg={}) {
    const ids=new Set([String(primary.id)])
    for(const id of cfg.covered_matter_ids||[]){
      const related=matters.find(m=>String(m.id)===String(id))
      if(related&&primary.client_id&&String(related.client_id)===String(primary.client_id)
        &&related.is_active!==false)ids.add(String(id))
    }
    return ids
  }
  async function changeReplenishmentSetting(id,patch) {
    if(!session?.user?.id)throw new Error('Sign in before changing replenishment settings.')
    const saved=await saveReplenishmentSettings(supabase,session.user.id,id,patch)
    updateReplenishmentRow(id,patch)
    return saved
  }
  async function setReplenishmentEligibility(id,enabled) {
    try {
      await changeReplenishmentSetting(id,{replenishment_enabled:enabled})
      if(!enabled)updateReplenishmentRow(id,{included:false})
    }catch(error){alert('Could not save the permanent exclusion. '+(error?.message||error))}
  }
  async function setReplenishmentLimits(id,patch) {
    try {
      const saved=await changeReplenishmentSetting(id,patch)
      setReplenishmentReview(current=>({
        ...current,
        rows:current.rows.map(row=>{
          if(row.id!==id)return row
          const target=Number(saved.target_trust??row.target_trust),
            minimum=Number(saved.minimum_trust??row.minimum_trust),
            trust=Number(row.current_trust),
            previous=(row.prior_trust_invoices||[]).reduce((sum,i)=>sum+Math.max(0,Number(i.remaining_balance||0)),0)
          const newAmount=Number.isFinite(target)&&Number.isFinite(trust)
            ?Math.max(0,Math.round(target*100)-Math.round(trust*100)-Math.round(previous*100))/100:0
          return {...row,minimum_trust:minimum,target_trust:target,amount:String(newAmount),
            included:row.included&&trust<minimum,send_status:trust>=minimum?'blocked':'ready'}
        }),
        message:'Trust limits saved and amounts recalculated. Mio will recheck live balances and invoices again before sending.'
      }))
    }catch(error){alert('Could not save trust limits. '+(error?.message||error))}
  }
  async function flagReplenishmentWithdrawal(id,flagged) {
    try{await changeReplenishmentSetting(id,{withdrawal_flagged:flagged})
    }catch(error){alert('Could not save withdrawal-review flag. '+(error?.message||error))}
  }
  function updateReplenishmentRow(id,patch) {
    setReplenishmentReview(current=>({...current,rows:current.rows.map(row=>{
      if(row.id!==id)return row
      const next={...row,...patch}
      if(Object.hasOwn(patch,'included')&&row.review_tab!=='eligible'){
        next.manual_override=patch.included===true
        // One-off selection is a review-run choice, never a persistent change.
        if(patch.included===true&&!row.one_off_allowed)return row
      }
      // Do not unlock an unsent draft or an uncertain delivery by checking a box.
      if(patch.send_status===undefined&&row.send_status==='error')next.send_status='ready'
      return next
    })}))
  }
  async function readFinanceInvoicesForReview() {
    const [rows,events]=await Promise.all([
      loadAllSupabasePages(()=>supabase.from('mio_invoices').select('*').order('created_at',{ascending:false}).order('id',{ascending:true})),
      loadAllSupabasePages(()=>supabase.from('mio_invoice_events').select('invoice_id,event_type,details,occurred_at').eq('user_id',session.user.id).in('event_type',['invoice_created','invoice_approved']).order('occurred_at',{ascending:true}))
    ])
    const snapshots=new Map()
    for(const event of events){
      const n=event?.details?.trust_at_issue
      if(n!==null&&n!==undefined&&Number.isFinite(Number(n))&&!snapshots.has(String(event.invoice_id)))
        snapshots.set(String(event.invoice_id),Number(n))
    }
    return rows.map(row=>({...invoiceFromDatabaseRow(row),trust_at_issue:snapshots.get(String(row.id))??null}))
  }
  async function replenishSelectedMatters(matterIds,{afterWeekly=false}={}) {
    if(replenishmentSendingRef.current)return
    const ids=[...new Set((matterIds||[]).map(String))]
    if(!ids.length)return alert('Check at least one matter first.')
    setReplenishmentReview({open:true,loading:true,rows:[],message:'',error:''})
    setBulkBillingBusy(true)
    let handoffWarning=''
    try {
      if(afterWeekly){
        // A failed global LawPay audit must not hide the READ-ONLY review.
        // It still blocks issuance until payments and balances are verified.
        try {
          const reconciliation=await refreshLawPayFinancialData({silent:false})
          if(!reconciliation?.ok) {
            handoffWarning='LawPay refresh incomplete: '+(reconciliation?.error||'The complete transaction check could not be confirmed.')
          } else if(reconciliation.audit?.issues?.length) {
            const issues=reconciliation.audit.issues
            const sample=issues.slice(0,3).map(i=>[i.invoiceNumber||i.id||'transaction',i.reason||i.kind||'needs review'].join(' — ')).join('; ')
            handoffWarning=issues.length+' LawPay invoice discrepancy(ies) require reconciliation before sending. '+sample
          }
        } catch(error) {
          handoffWarning='LawPay refresh failed: '+(error?.message||error)
        }
        try {
          await refreshMioFinancialGraphData()
        } catch(error) {
          handoffWarning+=(handoffWarning?' ':'')+'Financial graph refresh failed: '+(error?.message||error)
        }
        // Atomic posting writes the invoice payment and trust deduction together.
        // Stale local entries may still be reviewed but must NEVER authorize sends.
        try {
          await assertCurrentTrustLedger(supabase,session.user.id,mioTrustTransactions)
        } catch(error) {
          handoffWarning+=(handoffWarning?' ':'')+'Trust ledger verification: '+(error?.message||error)
        }
      }
      const [invoices,settings,weeklyRecord,withdrawalResult]=await Promise.all([
        readFinanceInvoicesForReview(),
        loadReplenishmentSettings(supabase,session.user.id),
        supabase.from('case_mio_user_state').select('json_value,raw_value').eq('user_id',session.user.id)
          .eq('key','mioWeeklyBillingSettingsV1').maybeSingle(),
        supabase.from('mio_withdrawal_workflows').select('matter_id,state').eq('owner_id',session.user.id)
      ])
      if(weeklyRecord.error)throw weeklyRecord.error
      if(withdrawalResult.error)throw withdrawalResult.error
      const withdrawalStatuses=new Map((withdrawalResult.data||[]).map(w=>[String(w.matter_id),String(w.state?.status||'').toLowerCase()]))
      const weekly=weeklyRecord.data?.json_value||JSON.parse(weeklyRecord.data?.raw_value||'{}')
      const weeklyOverrides=weekly?.matters||{}
      const rows=ids.map(id=>{
        const matter=matters.find(m=>String(m.id)===id)
        if(!matter)return null
        const eligibility=sectionAReplenishmentEligibility(matter,matters,weeklyOverrides,settings)
        const pref=settings[id]||{}
        const canOverride=overrideAllowed({matter,weeklyOverride:weeklyOverrides[id]||{},eligibility})
        // Existing finance numbers are in-memory, not the stale Clio historical report.
        const finance=clientFinanceNumbers(matter,invoices)
        const rawBalance=finance.trust,rawMinimum=pref.minimum_trust??finance.minimumBalance
        const rawTarget=pref.target_trust??matterRetainerTarget(matter)
        const balance=Number(rawBalance),minimum=Number(rawMinimum),target=Number(rawTarget)
        const verified=finance.financialSnapshotResolved===true &&
          rawBalance!=null&&rawMinimum!=null&&rawTarget!=null&&
          [balance,minimum,target].every(Number.isFinite)
        // Keep numerically identifiable low-trust matters visible when their
        // source is stale/unreconciled. They are informational and cannot send.
        // Unknown balances cannot safely be assigned to either threshold tab.
        if(![balance,minimum,target].every(Number.isFinite)||rawBalance==null||rawMinimum==null||rawTarget==null)return null
        const plan=replenishmentPlan(id,invoices,{trust:balance,target})
        const category=verified
          ?classifyReplenishmentMatter({balance,minimum,eligibility,financialVerified:true,draftBlocked:plan.blocked})
          :{tab:balance<minimum?'excluded':'above',reason:'Trust balance requires current reconciliation'}
        if(!category.tab)return null
        const candidate=plan.additional>0&&!plan.blocked?{blocked:false,amount:plan.additional,invoice:null}:{
          blocked:plan.blocked,amount:0,invoice:null,reason:plan.reason||'No new invoice is needed. Previous unpaid requests remain due.'
        }
        const invoice=null
        const prior=plan.previouslyIssued||[]
        const relatedIds=relatedReplenishmentMatterIds(matter,pref)
        const work=invoices.filter(i=>relatedIds.has(String(i.matter_id))&&i.invoice_type==='services'
          &&!['paid','void','draft'].includes(i.status)&&Number(i.balance||0)>0)
        const template=renderBillingTemplate(invoices.some(i=>String(i.matter_id)===id&&i.invoice_type==='trust_request')?'replenishment':'initial_trust',{
          client_name:matterClientName(matter)||'Client',matter_name:matter.name||'',invoice_number:'[invoice number]',amount:'[amount]',
          trust_balance:money(clientFinanceNumbers(matter,invoices).trust),minimum_balance:money(clientFinanceNumbers(matter,invoices).minimumBalance),retainer_target:money(matterRetainerTarget(matter)),due_date:'10 days after issue',payment_link:'[secure LawPay link below]'
        })
        return {id,matter_id:id,review_tab:category.tab,exclusion_reason:category.reason,
          one_off_allowed:canOverride&&verified&&!plan.blocked,manual_override:false,financial_verified:verified,case_status:matter.case_status||'',matter_status:matter.matter_status||'',case_type:matter.matter_type||matter.case_type||'',client_name:matterClientName(matter)||'Client',matter_name:matter.name||'',matter_number:billingMatterNumber(matter),invoice, current_trust:balance,minimum_trust:minimum,target_trust:target,
          replenishment_enabled:pref.replenishment_enabled!==false,
          withdrawal_flagged:pref.withdrawal_flagged===true||['active','withdrawing','pending','requested'].includes(withdrawalStatuses.get(id)),
          appointed_status_unknown:false,non_appointed_confirmed:true,
          prior_trust_invoices:prior.map(i=>({id:i.id,invoice_number:i.invoice_number,amount:Number(i.total||0),paid_amount:Number(i.amount_paid||0),remaining_balance:Number(i.balance||0),payment_url:i.payment_url,issued_at:i.issue_date,sent_at:i.emailed_at,created_at:i.created_at,trust_at_issue:i.trust_at_issue})),
          unpaid_work_invoices:work.map(i=>({id:i.id,invoice_number:i.invoice_number,amount:Number(i.total||0),paid_amount:Number(i.amount_paid||0),remaining_balance:Number(i.balance||0),payment_url:i.payment_url,issued_at:i.issue_date,sent_at:i.emailed_at})),
          prepared_id:invoice?.id||crypto.randomUUID(),amount:String(plan.additional>0?plan.additional:0),included:category.tab==='eligible'&&!candidate.blocked&&verified,
          recipient_email:invoice?.recipient_email||matterClientEmail(matter)||clientEmailForMatter(matter)||'',sender_email:DEFAULT_BILLING_SENDER_EMAIL,
          subject:Number(candidate.amount||0)>0?(template.subject||'Trust replenishment request'):'Reminder: outstanding invoices and trust replenishment',message:Number(candidate.amount||0)>0?(template.body||'Please replenish your trust account by [amount].'):'Please review your previously issued unpaid invoices. No additional trust replenishment invoice is being created.',
          reason:!verified?category.reason:candidate.reason||category.reason||'',send_status:!verified||candidate.blocked?'blocked':'ready',send_error:''}
      }).filter(Boolean)
      setReplenishmentReview({open:true,loading:false,rows,
        message:handoffWarning
          ?'REVIEW ONLY — Sending is disabled until reconciliation is resolved. '+handoffWarning
          :'No emails have been sent. Approve individual requests or selected requests in this tab.',
        sendingDisabledReason:handoffWarning,error:''})
    } catch(error){setReplenishmentReview(current=>({...current,loading:false,error:`Could not prepare review: ${error?.message||error}`}))
      if(afterWeekly)throw error
    }
    finally {setBulkBillingBusy(false)}
  }
  async function previewReplenishmentPdf(row) {
    const matter=matters.find(m=>String(m.id)===row.matter_id)
    const amount=Number(row.amount),date=firmDate()
    if(!Number.isFinite(amount)||amount<=0)return alert('Enter a positive request amount.')
    await openInvoicePdf({...row.invoice,id:row.prepared_id,invoice_number:row.invoice?.invoice_number||'PREVIEW - NOT ISSUED',invoice_type:'trust_request',matter_id:row.matter_id,client_name:row.client_name,matter_name:row.matter_name,issue_date:date,total:amount,subtotal:amount,balance:amount,amount_paid:0,line_items:[{date,description:'Trust / IOLTA retainer replenishment',amount}]},'open')
  }
  async function recheckReplenishmentLawPay() {
    if(replenishmentSendingRef.current||bulkBillingBusy)return
    setBulkBillingBusy(true)
    setReplenishmentReview(current=>({...current,message:'Connecting to LawPay and checking live transactions…',recheckStatus:'checking'}))
    try {
      const result=await refreshLawPayFinancialData({silent:false})
      if(!result?.ok) {
        const reason=result?.error||'The LawPay Edge Function could not be reached. This is a connection problem, not proof of two accounting discrepancies.'
        setReplenishmentReview(current=>({...current,recheckStatus:'connection_error',
          message:'LawPay connection could not be refreshed. No invoices were sent. '+reason,
          sendingDisabledReason:reason}))
        return
      }
      const issues=result.audit?.issues||[]
      if(issues.length) {
        const description=issues.map(i=>(i.invoiceNumber||i.kind||i.id||'Transaction')+': '+(i.reason||'Requires review')).join(' | ')
        setReplenishmentReview(current=>({...current,recheckStatus:'discrepancy',
          message:issues.length+' current LawPay reconciliation issue(s): '+description+'. No requests sent.',
          sendingDisabledReason:description}))
        return
      }
      setReplenishmentReview(current=>({...current,recheckStatus:'passed',
        message:'Fresh LawPay reconciliation passed. No invoices were sent by this check. Review and reselect matters before approving.',
        sendingDisabledReason:'',
        rows:current.rows.map(row=>
          row.send_status==='error'&&/LawPay|reconciliation|within five minutes/i.test(String(row.send_error||''))
           ?{...row,send_status:'ready',send_error:'',included:false}
           :row)}))
    } catch(error) {
      const reason=error?.message||String(error)
      setReplenishmentReview(current=>({...current,recheckStatus:'connection_error',
        message:'LawPay verification could not complete: '+reason,
        sendingDisabledReason:reason}))
    } finally {setBulkBillingBusy(false)}
  }
  function replenishmentInvoiceBalanceLink(invoice) {
    const url=new URL(String(invoice.payment_url||''))
    if(url.protocol!=='https:'||url.hostname!=='secure.lawpay.com'||
       !['/pages/beveridgelaw/trust','/pages/beveridgelaw/operating'].includes(url.pathname))
      throw new Error('Unverified LawPay payment link on invoice '+invoice.invoice_number)
    const expectedPath=invoice.invoice_type==='trust_request'?'/pages/beveridgelaw/trust':'/pages/beveridgelaw/operating'
    if(url.pathname!==expectedPath)throw new Error('Invoice '+invoice.invoice_number+' is linked to the wrong LawPay account.')
    const remaining=Number(invoice.balance)
    if(!Number.isFinite(remaining)||remaining<=0)throw new Error('Invoice balance must be positive.')
    url.searchParams.set('amount',remaining.toFixed(2))
    return url.toString()
  }
  function replenishmentInvoiceSection(label,items) {
    return [label,...items.map(i=>'Invoice '+(i.invoice_number||i.id)+': '+money(i.balance)+' due — '+replenishmentInvoiceBalanceLink(i))].join('\n')
  }
  async function sendReplenishmentReview(rowIds=null) {
    // Microsoft OAuth can navigate away and discard in-memory review state.
    // Never claim a send or create an invoice until email auth is confirmed.
    if(!serviceGraphAuth?.connected){
      setReplenishmentReview(current=>({...current,
        message:'No requests sent. Connect Microsoft email first, then reopen this review and approve a fresh selection.'}))
      return
    }
    if(replenishmentReview.sendingDisabledReason)
      return alert('Sending is disabled until reconciliation is resolved: '+replenishmentReview.sendingDisabledReason)
    if(replenishmentSendingRef.current)return
    const requested=Array.isArray(rowIds)?new Set(rowIds.map(String)):null
    const rows=replenishmentReview.rows.filter(row=>
      (requested?requested.has(String(row.id)):typeof rowIds==='string'?String(row.id)===rowIds:row.included)
      &&row.included&&!['sent','blocked','uncertain','sending'].includes(row.send_status))
    if(!rows.length)return
    replenishmentSendingRef.current=true;setBulkBillingBusy(true)
    let sentCount=0,failedCount=0
    try {
      // A connected badge can outlive the Microsoft access token. Check silent
      // refresh before a financial claim; redirecting after claiming strands it.
      try {await getMicrosoftGraphToken({allowInteractive:false})}
      catch(error){
        setReplenishmentReview(current=>({...current,
          message:'No requests sent. Microsoft email needs to be reconnected before approval. '+(error?.message||error)}))
        return
      }
      // Always request a fresh reconciliation at the time of approval. The
      // financeSyncReport state read by this handler is an earlier React
      // render and cannot prove whether a refresh just completed.
      const reconciliation=await refreshLawPayFinancialData({silent:false})
      if(!reconciliation?.ok){
        const reason=reconciliation?.error||'LawPay could not complete the transaction refresh.'
        setReplenishmentReview(current=>({...current,
          message:'No requests sent. LawPay verification was unsuccessful: '+reason,
          sendingDisabledReason:reason}))
        return
      }
      if(reconciliation.audit?.issues?.length){
        const issues=reconciliation.audit.issues
        const count=issues.length
        const detail=issues.slice(0,4).map(issue=>{
          const name=issue.invoiceNumber||issue.kind||'Transaction'
          return name+': '+(issue.reason||'Requires reconciliation')
        }).join(' | ')
        const reason=count+' LawPay reconciliation issue(s) prevent sending. '+detail+
          (count>4?' | Plus '+(count-4)+' additional issue(s).':'')+
          ' Review these transactions in Billing → LawPay reconciliation.'
        setReplenishmentReview(current=>({...current,
          message:'No requests sent. '+reason,
          sendingDisabledReason:reason}))
        return
      }
      // The ledger and each proposed amount are checked again below for
      // every matter before invoice creation or email delivery.
      for(const row of rows) {
        let sendStarted=false, sendClaim=null
        try {
          const amount=Number(row.amount)
          if(!Number.isFinite(amount)||amount<0)throw new Error('Enter a valid nonnegative amount.')
          if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.recipient_email.trim()))throw new Error('Enter a valid recipient email.')
          if(!row.subject.trim()||!row.message.trim())throw new Error('Complete the subject and message.')
          const matter=matters.find(m=>String(m.id)===row.matter_id)
          if(!matter)throw new Error('Matter no longer exists.')
          // Read Section A's saved appointment and billing participation settings
          // again immediately before approval; the review may be stale.
          const {data:weeklyRecord,error:weeklyError}=await supabase.from('case_mio_user_state')
            .select('json_value,raw_value').eq('user_id',session.user.id).eq('key','mioWeeklyBillingSettingsV1').maybeSingle()
          if(weeklyError)throw weeklyError
          const weekly=weeklyRecord?.json_value||JSON.parse(weeklyRecord?.raw_value||'{}')
          const preferences=await loadReplenishmentSettings(supabase,session.user.id)
          const eligible=sectionAReplenishmentEligibility(matter,matters,weekly?.matters||{},preferences)
          const manual=row.manual_override===true&&row.review_tab!=='eligible'
          const canOverride=overrideAllowed({matter,weeklyOverride:weekly?.matters?.[String(matter.id)]||{},eligibility:eligible})
          if(manual&&!canOverride)throw new Error('This matter cannot be manually replenished because it is appointed or closed.')
          if(!manual&&!eligible.eligible)throw new Error('Matter excluded from replenishment: '+eligible.reason)
          if(!weeklyRecord && row.non_appointed_confirmed!==true)
            throw new Error('Section A appointment settings are unavailable; stop for review.')
          const pref=preferences[row.matter_id]||{}
          if(!manual&&(pref.replenishment_enabled===false||pref.primary_replenishment_matter===false))
            throw new Error('Matter has been excluded or is not the primary replenishment matter.')
          // Withdrawal review is informational, not a prohibition on requesting
          // payment while representation and contractual obligations continue.
          // Closed matters and appointed matters remain excluded above.
          // Keep withdrawal shading in the review without blocking invoice sends.
          // Refresh both sides of the atomic posting before any invoice issuance.
          // A concurrent posting in another tab must invalidate this approval.
          await assertCurrentTrustLedger(supabase,session.user.id,mioTrustTransactions)
          const fresh=await readFinanceInvoicesForReview()
          const fin=clientFinanceNumbers(matter,fresh)
          const trust=Number(fin.trust),minimum=Number(pref.minimum_trust??fin.minimumBalance),
            target=Number(pref.target_trust??matterRetainerTarget(matter))
          if(fin.financialSnapshotResolved!==true||![trust,minimum,target].every(Number.isFinite))
            throw new Error('Current trust, minimum or target cannot be verified; reopen review.')
          if(!manual&&trust>=minimum)
            throw new Error('Trust is no longer below minimum. Reopen review to select a manual request.')
          const plan=replenishmentPlan(row.matter_id,fresh,{trust,target})
          if(plan.blocked)throw new Error(plan.reason)
          if(Math.round(plan.additional*100)!==Math.round(amount*100))throw new Error('Trust balance or outstanding invoices changed. Reopen review to recalculate.')
          const current=null
          const relatedIds=relatedReplenishmentMatterIds(matter,pref)
          const work=fresh.filter(i=>relatedIds.has(String(i.matter_id))&&i.invoice_type==='services'
            &&!['draft','paid','void'].includes(i.status)&&Number(i.balance||0)>0)
          const outstanding=[...work,...plan.previouslyIssued]
          if(outstanding.some(i=>!/^https:\/\/[^\s]+$/i.test(String(i.payment_url||''))))
            throw new Error('One or more unpaid invoices lack a verified HTTPS payment link. Resolve them before consolidated sending.')
          // LawPay reconciliation may take minutes; verify the Microsoft token
          // again immediately before reserving the decision.
          await getMicrosoftGraphToken({allowInteractive:false})
          const fingerprint=await replenishmentFingerprint({
            matterId:row.matter_id,kind:amount===0?'reminder':'new',amount,trust,target,
            invoices:fresh.filter(i=>String(i.matter_id)===String(row.matter_id)&&i.invoice_type==='trust_request')
          })
          const proposedClaim={userId:session.user.id,matterId:row.matter_id,fingerprint}
          await claimReplenishmentSend(supabase,{...proposedClaim,kind:amount===0?'reminder':'new'})
          sendClaim=proposedClaim
          if(amount===0){
            // Reminder-only: reuse an existing invoice and do not issue any new trust request.
            const reminderInvoice=plan.previouslyIssued[0]||work[0]
            if(!reminderInvoice)throw new Error('There is no outstanding invoice to remind the client about.')
            const section=replenishmentInvoiceSection
            const combined=[
              'Please review your outstanding invoices. No new trust replenishment invoice is being issued.','',
              section('1. Invoices for previous work performed',work),'',
              section('2. Previously issued trust replenishment invoices',plan.previouslyIssued),'',
              '3. New trust replenishment invoice: None.'
            ].join('\n')
            updateReplenishmentRow(row.id,{send_status:'sending',send_error:''})
            const reminderSent=await sendInvoiceDocumentEmail(matter,reminderInvoice,{
              recipient_email:row.recipient_email.trim(),sender_email:DEFAULT_BILLING_SENDER_EMAIL,
              subject:'Outstanding work invoices and trust replenishment reminder',message:combined,
              allowInteractive:false,
              onBeforeSend:async()=>{
                await finishReplenishmentClaim(supabase,{...sendClaim,status:'needs_review'})
                sendStarted=true
              }
            })
            await finishReplenishmentClaim(supabase,{...sendClaim,status:'sent',invoiceId:reminderSent.id})
            sentCount++;updateReplenishmentRow(row.id,{invoice:reminderSent,send_status:'sent',included:false,send_error:''})
            continue
          }
          updateReplenishmentRow(row.id,{send_status:'sending',send_error:''})
          const now=new Date(),date=firmDate(),due=new Date(`${date}T12:00:00Z`);due.setUTCDate(due.getUTCDate()+10)
          const invoiceNumber=current?.invoice_number||row.invoice?.invoice_number||await reserveMioInvoiceNumber()
          const approved=await persistMioInvoiceRecord({...current,id:row.prepared_id,invoice_number:invoiceNumber,invoice_type:'trust_request',matter_id:row.matter_id,client_id:matter.client_id||'',client_name:row.client_name,matter_name:row.matter_name,matter_number:row.matter_number,
            issue_date:current?.issue_date||date,due_date:current?.due_date||due.toISOString().slice(0,10),status:'outstanding',subtotal:amount,total:amount,amount_paid:0,balance:amount,
            line_items:[{date,description:'Trust / IOLTA retainer replenishment',amount}],recipient_email:row.recipient_email.trim(),sender_email:DEFAULT_BILLING_SENDER_EMAIL,
            created_at:current?.created_at||now.toISOString(),updated_at:now.toISOString()},current?'invoice_approved':'invoice_created',{source:'replenishment_review',approved_before_send:true,trust_at_issue:trust})
          updateReplenishmentRow(row.id,{invoice:approved,send_status:'sending'})
          const replaceTokens=text=>String(text||'')
            .replaceAll('[invoice number]',invoiceNumber)
            .replaceAll('[amount]',money(amount))
            .replace(/\{\{\s*minimum\s*balance\s*\}\}/gi,money(minimum))
            .replace(/\{\{\s*target\s*balance\s*\}\}/gi,money(target))
            .replaceAll('[minimum balance]',money(minimum))
            .replaceAll('[target balance]',money(target))
          const section=replenishmentInvoiceSection
          const combined=[
            replaceTokens(row.message),'',
            section('1. Invoices for previous work performed',work),'',
            section('2. Previously issued trust replenishment invoices',plan.previouslyIssued),'',
            '3. New trust replenishment invoice',
            'Invoice '+invoiceNumber+': '+money(amount)+' due. Your secure trust payment link is supplied with the attached invoice.'
          ].join('\n')
          // The invoice sender creates the new Trust/IOLTA checkout link itself.
          // Earlier invoice links must already be verified; never fabricate URLs.
          sendStarted=true
          const sent=await sendInvoiceDocumentEmail(matter,approved,{recipient_email:row.recipient_email.trim(),sender_email:DEFAULT_BILLING_SENDER_EMAIL,subject:replaceTokens(row.subject),message:combined,allowInteractive:false})
          await finishReplenishmentClaim(supabase,{...sendClaim,status:'sent',invoiceId:sent.id})
          sentCount++;updateReplenishmentRow(row.id,{invoice:sent,send_status:'sent',included:false,send_error:''})
        } catch(error) {
          if(sendClaim){
            try {
              if(sendStarted)await finishReplenishmentClaim(supabase,{...sendClaim,status:'needs_review'})
              else await releaseUnstartedReplenishmentClaim(supabase,sendClaim)
            } catch {/* Leave claim reserved if safe release cannot be verified. */}
          }
          failedCount++
          updateReplenishmentRow(row.id,{send_status:sendStarted?'uncertain':'error',send_error:`${error?.message||error}${sendStarted?' Sending did not finish cleanly. Check Sent Items and the invoice email history before retrying; Mio will not automatically send it again.':''}`})
        }
      }
      const message=`${sentCount} request(s) sent. ${failedCount?`${failedCount} need attention.`:'No other requests were sent.'}`
      setReplenishmentReview(current=>({...current,message}));setBulkBillingResult(message)
      await Promise.all([loadMioInvoicesFromDatabase({force:true}),loadMioInvoiceEventsFromDatabase({force:true})])
    } finally {replenishmentSendingRef.current=false;setBulkBillingBusy(false)}
  }
  function lawPayTransactionById(id) {
    return (lawPayTransactions||[]).find(transaction=>String(transaction?.gateway_transaction_id||transaction?.id||'')===String(id))||null
  }
  function attributionRecordFor(id) {
    return (lawPayAttribution||[]).find(record=>String(record?.gateway_transaction_id||'')===String(id))||null
  }
  function attributionMatterName(record) {
    const matter=(matters||[]).find(item=>String(item.id)===String(record?.matter_id||''))
    return matter?.name||record?.matter_name||''
  }
  // A PNC choice is offered only for matters actually in a PNC stage, and the recorded kind
  // comes from the matter status instead of being inferred from the payment amount.
  function attributionMatterChoices(editor) {
    const query=String(editor?.query||'').trim().toLowerCase(),pncOnly=editor?.decision==='pnc'
    return (matters||[]).map(matter=>({matter,pnc:pncStage(matter)})).filter(item=>!pncOnly||item.pnc)
      .filter(item=>!query||[matterClientName(item.matter),item.matter.name,item.matter.cause_number].filter(Boolean).join(' ').toLowerCase().includes(query))
      .sort((a,b)=>String(matterClientName(a.matter)).localeCompare(String(matterClientName(b.matter))))
  }
  async function latestStoredLawPayAttribution() {
    if(!session?.user?.id)return Array.isArray(lawPayAttribution)?[...lawPayAttribution]:[]
    const {data,error}=await supabase.from('case_mio_user_state').select('raw_value,json_value').eq('user_id',session.user.id).eq('key','caseMioLawPayAttribution').maybeSingle()
    if(error)throw new Error('Mio could not verify the saved attribution decisions. '+(error.message||error))
    if(Array.isArray(data?.json_value))return data.json_value
    if(data?.raw_value){try{const parsed=JSON.parse(data.raw_value);if(Array.isArray(parsed))return parsed}catch{}}
    return Array.isArray(lawPayAttribution)?[...lawPayAttribution]:[]
  }
  function openLawPayAttribution(issue) {
    const transaction=lawPayTransactionById(issue.id)
    setLawPayAttributionEditor({id:String(issue.id),payer:issue.payer||transaction?.payer_name||'',amount:issue.amount,account:String(transaction?.account_key||transaction?.raw?.account_key||'').trim().toLowerCase(),account_label:lawPayAccountLabel(transaction||issue),money_out:transaction?transactionMoneyOut(transaction):false,decision:'matter',matter_id:'',query:'',reason:'',busy:false,error:''})
  }
  async function saveLawPayAttribution() {
    const editor=lawPayAttributionEditor
    if(!editor||editor.busy)return
    const transaction=lawPayTransactionById(editor.id)
    if(!transaction){setLawPayAttributionEditor({...editor,error:'This charge is no longer in the loaded LawPay records. Check LawPay payments again before attributing it.'});return}
    const matter=['matter','pnc'].includes(editor.decision)?(matters||[]).find(item=>String(item.id)===String(editor.matter_id))||null:null
    const pnc=editor.decision==='pnc'&&matter?{id:matter.id,kind:pncStage(matter)||'consult'}:null
    const result=lawPayAttributionEntry({transaction,decision:editor.decision,matter,pnc,reason:editor.reason,actor:session?.user?.email||''})
    if(!result.ok){setLawPayAttributionEditor({...editor,error:result.error});return}
    setLawPayAttributionEditor({...editor,busy:true,error:''})
    let verifiedTrustRows=null
    try {
      if(result.entry) {
        const latestTrust=await latestStoredTrustTransactions()
        if(duplicateLawPayAttribution(latestTrust,transaction))throw new Error('This charge is already in the trust ledger, so Mio did not post it twice. Refresh the matter to see the recorded deposit.')
        const nextTrust=[result.entry,...latestTrust]
        await saveMioStateKeyNow('caseMioTrustTransactions',JSON.stringify(nextTrust),{throwOnError:true})
        const verified=await latestStoredTrustTransactions()
        if(!verified.some(row=>String(row?.id||'')===String(result.entry.id)))throw new Error('The trust-ledger entry could not be verified, so Mio recorded no attribution.')
        verifiedTrustRows=verified
      }
      const latestRecords=await latestStoredLawPayAttribution()
      const nextRecords=[result.record,...latestRecords.filter(record=>String(record?.gateway_transaction_id||'')!==String(result.record.gateway_transaction_id))]
      await saveMioStateKeyNow('caseMioLawPayAttribution',JSON.stringify(nextRecords),{throwOnError:true})
      const verifiedRecords=await latestStoredLawPayAttribution()
      if(!verifiedRecords.some(record=>String(record?.gateway_transaction_id||'')===String(result.record.gateway_transaction_id)))throw new Error('The attribution decision could not be verified.')
      if(verifiedTrustRows)setMioTrustTransactions(verifiedTrustRows)
      setLawPayAttribution(verifiedRecords)
      setLawPayAttributionEditor(null)
      setLawPayMessage(lawPayAttributionSummary(result.record,{matterName:matter?.name||'',pncLabel:matter?.name||''})+'. This charge no longer requires review.')
    } catch(error) {
      // Money never stays moved without a verified decision beside it.
      if(result.entry&&verifiedTrustRows) {
        const withoutEntry=verifiedTrustRows.filter(row=>String(row?.id||'')!==String(result.entry.id))
        try { await saveMioStateKeyNow('caseMioTrustTransactions',JSON.stringify(withoutEntry),{throwOnError:true});setMioTrustTransactions(withoutEntry) }
        catch(rollbackError) { setLawPayAttributionEditor({...editor,busy:false,error:`The attribution was not saved and the trust entry could not be removed. Review this matter's trust ledger before retrying. ${rollbackError?.message||rollbackError}`});return }
      }
      setLawPayAttributionEditor({...editor,busy:false,error:error?.message||String(error)})
    }
  }
  function renderLawPayAttributionEditor(editor) {
    return <div style={{border:'1px solid #94a3b8',borderRadius:8,padding:10,margin:'8px 0',background:'#f8fafc',display:'grid',gap:8,textAlign:'left'}}>
      <p><strong>Attribute {money(editor.amount)} from {editor.payer||'this charge'}</strong></p>
      <p>LawPay recorded the deposit account as <strong>{editor.account_label}</strong>. {editor.money_out?'This is a refund, reversal or chargeback, so trust money would leave the matter.':editor.account_label==='Account not reported'?'Mio could not resolve the deposit account, so it will not post this as a trust deposit until LawPay reports one.':'Mio never guesses a matter from the payer name.'}</p>
      <label>Decision<select aria-label="Attribution decision" value={editor.decision} onChange={event=>setLawPayAttributionEditor({...editor,decision:event.target.value,matter_id:'',error:''})}><option value="matter">Belongs to a matter</option><option value="pnc">PNC consultation / retainer payment</option><option value="neither">Neither - not a matter payment</option></select></label>
      {editor.decision!=='neither'&&<>
        <label>Find matter<input aria-label="Search matters for this payment" value={editor.query||''} onChange={event=>setLawPayAttributionEditor({...editor,query:event.target.value})} placeholder="Matter, client or cause #" /></label>
        <label>Matter<select aria-label="Matter for this payment" value={editor.matter_id} onChange={event=>setLawPayAttributionEditor({...editor,matter_id:event.target.value,error:''})}><option value="">{editor.decision==='pnc'?'Select the PNC matter':'Select the matter'}</option>{attributionMatterChoices(editor).map(item=><option key={item.matter.id} value={item.matter.id}>{matterClientName(item.matter)} - {item.matter.name}{item.pnc?` (PNC ${item.pnc})`:''}</option>)}</select></label>
      </>}
      {editor.decision==='neither'&&<label>Why this belongs to neither<textarea aria-label="Why this payment belongs to neither" value={editor.reason} onChange={event=>setLawPayAttributionEditor({...editor,reason:event.target.value})} /></label>}
      <p>{editor.decision==='neither'?'Nothing is posted to any trust or operating balance. The reason stays on the record.':accountKind(editor.account)==='trust'?(editor.money_out?'A refund takes this amount out of the selected matter trust ledger.':'This posts a trust deposit for the selected matter under the LawPay provider ID, so the same charge can never post twice.'):accountKind(editor.account)==='operating'?'The recorded account is operating, so this is saved for attribution and never changes a trust balance.':'Mio cannot tell trust money from operating money for this charge, so nothing will be posted. Confirm the charge in LawPay and rescan, then attribute it again.'}</p>
      {editor.error&&<p role="alert">{editor.error}</p>}
      <div style={{display:'flex',gap:8}}><button type="button" className="btnPrimary" disabled={editor.busy||(editor.decision!=='neither'&&!editor.matter_id)||(editor.decision==='neither'&&!String(editor.reason||'').trim())} onClick={saveLawPayAttribution}>{editor.busy?'Saving attribution...':'Save attribution'}</button><button type="button" disabled={editor.busy} onClick={()=>setLawPayAttributionEditor(null)}>Cancel</button></div>
    </div>
  }
  function renderFinanceSyncStatus() {
    const audit=auditLawPayRecords(lawPayTransactions.filter(tx=>String(tx.occurred_at||'')>=`${activeMioBillingCutoverDate}T00:00:00`),mioInvoices,mioInvoiceEvents,lawPayPaymentRequests)
    const syncMessage=financeSyncReport.checked_at?lawPayReconciliationMessage({processed:financeSyncReport.processed,pages:financeSyncReport.pages,openingDate:financeSyncReport.opening_date||activeMioBillingCutoverDate,checkedAtLabel:new Date(financeSyncReport.checked_at).toLocaleString()},audit):financeSyncReport.message
    return <details style={{border:'1px solid #cbd5e1',borderRadius:8,padding:10,margin:'10px 0'}}>
      <summary style={{cursor:'pointer',fontWeight:700}}>LawPay reconciliation - {financeSyncReport.state==='checking'?'checking...':financeSyncReport.state==='error'?'check incomplete':`${audit.issues.length} invoice issue(s), ${audit.unlinked.length} unlinked transaction(s)`}</summary>
      <p role="status">{syncMessage}</p>
      <button type="button" onClick={()=>refreshLawPayFinancialData({silent:false})} disabled={lawPayBusy||financeSyncReport.state==='checking'}>Check all LawPay payments since Mio opening</button>
      <p>{audit.matched} matched completed transaction(s) in the loaded records. Unlinked consultations and refunds require attribution, not automatic posting to a matter. The LawPay deposit account recorded for each charge is shown below.</p>
      {audit.issues.map(issue=><p key={issue.id}><strong>{issue.invoiceNumber||issue.payer||'Unlinked transaction'}: {money(issue.amount)}</strong> - <strong>{issue.account_label||lawPayAccountLabel(issue.account)}</strong> - {issue.reason}</p>)}
      {audit.unlinked.map(issue=>{
        const record=attributionRecordFor(issue.id),editor=String(lawPayAttributionEditor?.id||'')===String(issue.id)?lawPayAttributionEditor:null
        const accountLabel=issue.account_label||lawPayAccountLabel(issue.account)
        return <div key={issue.id} style={{borderTop:'1px solid #e2e8f0',paddingTop:8,marginTop:8,textAlign:'left'}}>
          <p><strong>{issue.payer||'Unlinked transaction'}: {money(issue.amount)}</strong> - <strong>{record?lawPayAttributionSummary(record,{matterName:attributionMatterName(record)}):accountLabel}</strong>{record?'':` - ${issue.reason}`}</p>
          <p>{record?'This charge has an attribution decision and no longer requires review.':`Deposit account recorded by LawPay: ${accountLabel}. Choose the matter, a PNC, or neither before Mio records anything.`}</p>
          {!editor&&<button type="button" aria-label={`Categorize the ${money(issue.amount)} LawPay charge from ${issue.payer||'this payer'}`} onClick={()=>openLawPayAttribution(issue)}>{record?'Review attribution again':'Categorize this payment'}</button>}
          {editor&&renderLawPayAttributionEditor(editor)}
        </div>
      })}
    </details>
  }
