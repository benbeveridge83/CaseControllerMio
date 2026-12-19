// Read-only reporting. Monetary results are integer cents; accounting dates are Central time.
const id = x => String(x ?? '').trim()
const lower = x => id(x).toLowerCase()
const obj = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {}
const num = x => Number.isFinite(Number(x)) ? Number(x) : 0
const cents = x => Math.round(num(x) * 100)
const dateFormat = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'})
export function reportDate(value) {
 if (!value) return ''
 if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
  const d = new Date(value+'T12:00:00Z')
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===value ? value : ''
 }
 const d = new Date(value)
 return Number.isFinite(d.getTime()) ? dateFormat.format(d) : ''
}
const utc = d => new Date(d+'T12:00:00Z')
const iso = d => d.toISOString().slice(0,10)
const addDays = (d,n) => { const x=utc(d);x.setUTCDate(x.getUTCDate()+n);return iso(x) }
export function reportPeriod(unit,anchor) {
 const date=reportDate(anchor)||reportDate(new Date()), d=utc(date)
 let from=date,to=date
 if(unit==='week'){from=addDays(date,-((d.getUTCDay()+6)%7));to=addDays(from,6)}
 if(unit==='month'){from=date.slice(0,7)+'-01';to=iso(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0,12)))}
 if(unit==='year'){from=date.slice(0,4)+'-01-01';to=date.slice(0,4)+'-12-31'}
 return {from,to}
}
export function moveReportPeriod(unit,anchor,direction) {
 const {from,to}=reportPeriod(unit,anchor)
 return direction<0?addDays(from,-1):addDays(to,1)
}
const operating = x => ['operating','echeck_operating'].includes(lower(x))
const trust = x => ['trust','echeck_trust','clientcredit_trust'].includes(lower(x))
const completed = x => ['completed','complete','settled','succeeded','success','paid','captured'].includes(lower(x))
const out = x => ['refund','reversal','chargeback','credit'].includes(lower(x))
const providerId = tx => id(tx.gateway_transaction_id || tx.transaction_id || tx.id)
const raw = tx => obj(tx.raw)
function uniqueMap(rows,key) {
 const result=new Map(), ambiguous=new Set()
 for(const row of rows){const k=id(key(row));if(!k||ambiguous.has(k))continue;if(result.has(k)&&result.get(k)!==row){result.delete(k);ambiguous.add(k)}else result.set(k,row)}
 return result
}
function dedupe(rows,key) {
 const seen=new Set()
 return rows.filter(row=>{const k=id(key(row));if(!k||seen.has(k))return false;seen.add(k);return true})
}
const freshTotals = () => ({hours:0,billed:0,trustOut:0,trustReversed:0,directIn:0,directRefund:0,review:0})
function addTo(t,row) { for(const key of Object.keys(t)) t[key]+=num(row[key]);return t }

export function buildPerformanceRecords({entries=[],trustRows=[],invoices=[],requests=[],transactions=[],events=[]}={}) {
 const records=[]
 const add = (date,row) => { if(date)records.push({date,...row}) }
 const review = (date,label,amount=0,matterId='') => add(date,{kind:'review',label,review:1,amount,matterId})
 const invoiceById=uniqueMap(invoices,i=>i.id), invoiceByNumber=uniqueMap(invoices,i=>i.invoice_number), invoiceByRequest=uniqueMap(invoices,i=>i.payment_request_id)
 const requestById=uniqueMap(requests,r=>r.id),requestByGateway=uniqueMap(requests,r=>r.gateway_transaction_id)
 const service = i => i && lower(i.invoice_type)==='services' && lower(i.status)!=='draft'
 const txs=dedupe(transactions,providerId),txById=new Map(txs.map(t=>[providerId(t),t]))
 const eventByProvider=new Map()
 for(const e of events){
  const d=obj(e.details), p=id(d.provider_transaction_id || e.provider_event_id)
  // Only explicit classification evidence, not legacy aggregate reconciliation events.
  if(!p || !['lawpay_payment_recorded','lawpay_payment_reversed'].includes(e.event_type) || !d.account_key)continue
  const list=eventByProvider.get(p)||[];list.push(e);eventByProvider.set(p,list)
 }
 function invoiceEvidence(tx) {
  const r=raw(tx),data=obj(r.data),custom=obj(data.custom_fields)
  const requestId=id(tx.payment_request_id||tx.request_id||r.mio_payment_request_id||r.payment_request_id||data.mio_payment_request_id)
  const request=requestById.get(requestId)||requestByGateway.get(providerId(tx))
  const candidates=[invoiceById.get(id(tx.invoice_id||r.mio_invoice_id||r.invoice_id)),invoiceByRequest.get(requestId),invoiceByRequest.get(id(request?.id)),
   invoiceByNumber.get(id(tx.invoice_number||r.mio_invoice_number||r.invoice_number||custom.Invoice||custom.invoice)),
   invoiceByNumber.get(id(request?.invoice_number)),invoiceByNumber.get(id(tx.reference)),
   ...(eventByProvider.get(providerId(tx))||[]).map(e=>invoiceById.get(id(e.invoice_id)))].filter(Boolean)
  const ids=new Set(candidates.map(i=>id(i.id)))
  if(ids.size!==1)return {invoice:null,ambiguous:ids.size>1}
  const invoice=candidates[0], matterIds=[tx.matter_id,r.mio_matter_id,r.matter_id,request?.matter_id].map(id).filter(Boolean)
  return matterIds.some(m=>m!==id(invoice.matter_id))?{invoice:null,ambiguous:true}:{invoice,ambiguous:false}
 }
 function accountEvidence(tx) {
  const keys=[tx.account_key,tx.resolved_account_key,...(eventByProvider.get(providerId(tx))||[]).map(e=>obj(e.details).account_key)].map(id).filter(Boolean)
  const families=new Set(keys.map(k=>operating(k)?'operating':trust(k)?'trust':'unknown'))
  return families.size===1?[...families][0]:families.size?'conflict':'unknown'
 }
 for(const e of dedupe(entries,x=>x.id||x.payload?.id)){
  const p=obj(e.payload)
  if(e.do_not_bill||p.do_not_bill||p.non_billable||e.non_billable||p.deleted_at||e.deleted_at||['void','deleted'].includes(lower(e.status||p.status))||['pending','failed'].includes(lower(p.dashboard_save_state)))continue
  if(lower(p.entry_type||e.entry_type)==='expense')continue
  const date=reportDate(e.entry_date||p.date||e.date),hours=Math.max(0,num(e.billing_time??p.billing_time)), amount=Math.max(0,cents(e.amount??p.amount??hours*num(e.rate??p.rate)))
  add(date,{kind:'billing',hours,billed:amount,amount,matterId:id(e.matter_id||p.matter_id),memberId:id(e.user_member_id||p.user_id||e.user_id),label:'Billable time'})
 }
 const ledger=dedupe(trustRows,r=>r.id), transfers=new Map()
 for(const row of ledger){
  if(lower(row.transaction_type)!=='operating_transfer'||lower(row.direction)!=='out')continue
  const amount=cents(row.amount),date=reportDate(row.date||row.occurred_at||row.created_at)
  if(amount<=0||!date)continue
  transfers.set(id(row.id),{row,amount})
  add(date,{kind:'transfer',trustOut:amount,amount,matterId:id(row.matter_id),label:'Trust → operating (recorded)',reference:id(row.reference)})
 }
 const reversed=new Map()
 for(const row of ledger){
  const original=transfers.get(id(row.reverses_transaction_id))
  if(!original||lower(row.direction)!=='in')continue
  const date=reportDate(row.date||row.occurred_at||row.created_at)
  const amount=Math.min(cents(row.amount),original.amount-(reversed.get(id(row.reverses_transaction_id))||0))
  if(amount<=0||!date)continue
  reversed.set(id(row.reverses_transaction_id),(reversed.get(id(row.reverses_transaction_id))||0)+amount)
  add(date,{kind:'transfer',trustReversed:amount,amount:-amount,matterId:id(original.row.matter_id),label:'Trust transfer reversal',reference:id(original.row.reference)})
 }
 const invoicesByCharge=new Map(),includedCharges=new Map(),refundByCharge=new Map()
 for(const tx of txs){
  const type=lower(tx.transaction_type||tx.type),date=reportDate(tx.occurred_at||tx.created_at),amount=Math.abs(Math.round(num(tx.amount_cents)))
  if(out(type)||!date||!amount||lower(tx.currency||'USD')!=='usd')continue
  if(!completed(tx.status)) {
   // A fully refunded completed charge may no longer have a completed status.
   if(!(lower(tx.status)==='refunded' && (num(tx.amount_refunded_cents)>0||raw(tx).completion_timestamp)))continue
  }
  const account=accountEvidence(tx), evidence=invoiceEvidence(tx), invoice=evidence.invoice
  if(account==='trust')continue
  if(account!=='operating'||!service(invoice)){
   if(account==='operating'||service(invoice))review(date,account==='operating'?'Operating receipt not linked to a service invoice':'Invoice receipt: deposit account not confirmed',amount,invoice?.matter_id)
   continue
  }
  const p=providerId(tx);invoicesByCharge.set(p,invoice);includedCharges.set(p,tx)
  add(date,{kind:'direct',directIn:amount,amount,matterId:id(invoice.matter_id),label:'Direct LawPay invoice payment',reference:id(invoice.invoice_number)})
 }
 for(const tx of txs){
  if(!out(tx.transaction_type||tx.type)||!completed(tx.status)||lower(tx.currency||'USD')!=='usd')continue
  const date=reportDate(tx.occurred_at||tx.created_at),amount=Math.abs(Math.round(num(tx.amount_cents)))
  if(!date||!amount)continue
  const r=raw(tx),parentId=id(tx.original_transaction_id||r.mio_original_transaction_id||r.charge_id||r.refunded_transaction_id),parent=txById.get(parentId)
  const parentInvoice=invoicesByCharge.get(parentId),evidence=invoiceEvidence(tx)
  const invoice=evidence.invoice||parentInvoice,account=accountEvidence(tx),parentAccount=parent?accountEvidence(parent):'unknown'
  if(account==='trust'||(account==='unknown'&&parentAccount==='trust'))continue
  if(evidence.ambiguous||(parentInvoice&&evidence.invoice&&id(parentInvoice.id)!==id(evidence.invoice.id))||
     !(account==='operating'||(account==='unknown'&&parentAccount==='operating'))||!service(invoice)){
   if(account==='operating'||parentInvoice||service(invoice))review(date,'Operating refund not reliably linked',amount,invoice?.matter_id)
   continue
  }
  add(date,{kind:'direct',directRefund:amount,amount:-amount,matterId:id(invoice.matter_id),label:'Direct invoice refund / reversal',reference:id(invoice.invoice_number)})
  if(parentId)refundByCharge.set(parentId,(refundByCharge.get(parentId)||0)+amount)
 }
 // Do not assign an undated refund to the original receipt date or double-subtract it.
 for(const [p,tx] of includedCharges){
  const difference=Math.abs(Math.round(num(tx.amount_refunded_cents)))-(refundByCharge.get(p)||0)
  if(difference>0)review(reportDate(tx.occurred_at||tx.created_at),'Receipt has refund amount without a matched dated refund',difference,invoicesByCharge.get(p)?.matter_id)
 }
 // Manual outside payments are distinct from trust payments. Provider audit events
 // are never added on top of provider transactions.
 for(const e of dedupe(events,x=>x.provider_event_id||x.id)){
  if(!['outside_payment_recorded','client_payment_recorded','outside_payment_reversed','client_payment_reversed'].includes(e.event_type))continue
  const d=obj(e.details),invoice=invoiceById.get(id(e.invoice_id)),date=reportDate(d.payment_date||e.occurred_at)
  if(!service(invoice)||!date||trust(d.account_key)||d.source==='lawpay_classification_v323')continue
  if([e.provider_event_id,d.provider_transaction_id,...(Array.isArray(d.transaction_ids)?d.transaction_ids:[])].some(x=>txById.has(id(x))))continue
  const amount=Math.abs(cents(e.amount))
  if(!amount)continue
  const refund=e.event_type.endsWith('_reversed')
  add(date,{kind:'direct',...(refund?{directRefund:amount}:{directIn:amount}),amount:refund?-amount:amount,matterId:id(invoice.matter_id),label:refund?'Outside invoice payment reversal':'Outside invoice payment',reference:id(invoice.invoice_number)})
 }
 return records
}

export function summarizePerformance(records,unit,anchor,member='all') {
 const {from,to}=reportPeriod(unit,anchor), rows=new Map(),totals=freshTotals()
 if(unit==='year'){
  for(let month=1;month<=12;month++){const key=from.slice(0,4)+'-'+String(month).padStart(2,'0');rows.set(key,{key,...freshTotals()})}
 }else{
  for(let day=from;day<=to;day=addDays(day,1))rows.set(day,{key:day,...freshTotals()})
 }
 const details=[]
 for(const r of records){
  if(r.date<from||r.date>to||(r.kind==='billing'&&member!=='all'&&id(r.memberId)!==id(member)))continue
  const key=unit==='year'?r.date.slice(0,7):r.date
  if(!rows.has(key))continue
  addTo(rows.get(key),r);addTo(totals,r);details.push(r)
 }
 return {from,to,totals,rows:[...rows.values()],details:details.sort((a,b)=>b.date.localeCompare(a.date))}
}
