import React,{useEffect,useMemo,useState} from 'react'
import {loadFinancialPerformance} from './mioFinancialPerformanceData.js'
import {buildPerformanceRecords,reportDate,moveReportPeriod,summarizePerformance} from './mioFinancialPerformanceModel.js'
import './mioFinancialPerformance.css'

const money=n=>(n/100).toLocaleString('en-US',{style:'currency',currency:'USD'})
const hours=n=>n.toFixed(2)
const fmtDate=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'})
const fmtRow=(key,unit)=>unit==='year'?new Date(key+'-01T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long'}):new Date(key+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'})
const units=['day','week','month','year']
const trustNet=t=>t.trustOut-t.trustReversed
const directNet=t=>t.directIn-t.directRefund
function Metric({label,value,detail}){return <div className="mio-perf-metric"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>}
export default function MioFinancialPerformance({supabase,userId,billingUserId,matters=[],team=[]}){
 const [unit,setUnit]=useState('week'),[anchor,setAnchor]=useState(()=>reportDate(new Date()))
 const [member,setMember]=useState(billingUserId||'all'),[refresh,setRefresh]=useState(0)
 const [state,setState]=useState({loading:true,records:null,error:''})
 const [detailKey,setDetailKey]=useState('')
 useEffect(()=>{
  let active=true
  setState({loading:true,records:null,error:''})
  loadFinancialPerformance(supabase,userId).then(data=>{
   if(active)setState({loading:false,records:buildPerformanceRecords(data),error:'',loadedAt:new Date()})
  }).catch(error=>{if(active)setState({loading:false,records:null,error:error?.message||String(error)})})
  return()=>{active=false}
 },[supabase,userId,refresh])
 const report=useMemo(()=>summarizePerformance(state.records||[],unit,anchor,member),[state.records,unit,anchor,member])
 const matterNames=useMemo(()=>new Map(matters.map(m=>[String(m.id),m.name||m.cause_number||'Matter'])),[matters])
 const validMember=team.some(t=>String(t.id)===String(member))||member==='all'
 const selectedDetails=report.details.filter(r=>!detailKey||(unit==='year'?r.date.slice(0,7):r.date)===detailKey)
 const t=report.totals
 const changeUnit=u=>{setUnit(u);setDetailKey('')}
 const changeDate=d=>{if(d){setAnchor(d);setDetailKey('')}}
 return <section className="mio-perf" aria-label="Financial Performance">
  <header className="mio-perf-heading"><div><h2>Financial Performance</h2><p>Billable work and firm receipts, grouped by transaction date.</p></div><button type="button" disabled={state.loading} onClick={()=>setRefresh(n=>n+1)}>Refresh saved records</button></header>
  <div className="mio-perf-filters">
   <div className="mio-perf-units" role="group" aria-label="Report period">{units.map(u=><button key={u} type="button" aria-pressed={unit===u} onClick={()=>changeUnit(u)}>{u[0].toUpperCase()+u.slice(1)}</button>)}</div>
   <div className="mio-perf-date"><button type="button" onClick={()=>changeDate(moveReportPeriod(unit,anchor,-1))} aria-label={'Previous '+unit}>‹ Previous</button><label><span>Period date</span><input type="date" value={anchor} onChange={e=>changeDate(e.target.value)}/></label><button type="button" onClick={()=>changeDate(moveReportPeriod(unit,anchor,1))} aria-label={'Next '+unit}>Next ›</button><button type="button" onClick={()=>changeDate(reportDate(new Date()))}>Current {unit}</button></div>
   <label className="mio-perf-member"><span>Billable work by</span><select value={member} onChange={e=>{setMember(e.target.value);setDetailKey('')}}><option value="all">All recorded time</option>{!validMember&&<option value={member}>My time</option>}{team.filter(m=>m.id).map(m=><option key={m.id} value={String(m.id)}>{[m.first_name,m.last_name].filter(Boolean).join(' ')||m.name||m.email||String(m.id)}{String(m.id)===String(billingUserId)?' (me)':''}</option>)}</select></label>
  </div>
  <div className="mio-perf-period"><strong>{report.from===report.to?fmtDate(report.from):fmtDate(report.from)+' – '+fmtDate(report.to)}</strong><span>Payments and transfers are firmwide · Central time</span></div>
  {state.loading?<div role="status" className="mio-perf-message">Loading saved billing, trust ledger and payment records…</div>:state.error?<div role="alert" className="mio-perf-error">Financial results unavailable. {state.error} No partial totals are shown.</div>:<>
   <div className="mio-perf-metrics">
    <Metric label="Billable hours" value={hours(t.hours)+' h'} detail="Excludes non-billable time and expenses"/>
    <Metric label="Fees billed" value={money(t.billed)} detail="Value of recorded billable time"/>
    <Metric label="Trust → operating" value={money(trustNet(t))} detail={money(t.trustOut)+' recorded less '+money(t.trustReversed)+' reversals'}/>
    <Metric label="Direct invoice payments" value={money(t.directIn)} detail={money(t.directRefund)+' refunds; '+money(directNet(t))+' net'}/>
   </div>
   <p className="mio-perf-note"><strong>Trust transfers:</strong> Mio ledger allocations, not bank-confirmed transfers. Direct receipts are completed operating-account invoice payments, excluding retainers, trust payments and unresolved receipts. The report uses saved Mio and synced LawPay records; it does not infer payment dates from invoice balances or include unsynced bank activity.</p>
   {t.review>0&&<p className="mio-perf-review" role="status">{t.review} payment or refund record{t.review===1?'':'s'} need review. They have been excluded from confirmed figures where the payment source or date could not be established.</p>}
   <div className="mio-perf-table-wrap"><table className="mio-perf-table"><thead><tr><th>{unit==='year'?'Month':'Date'}</th><th>Billable hours</th><th>Fees billed</th><th>Trust → operating (net)</th><th>Direct invoice payments</th><th>Direct refunds</th><th>Review</th></tr></thead><tbody>
    {report.rows.map(r=><tr key={r.key} className={detailKey===r.key?'selected':''}><td><button type="button" onClick={()=>setDetailKey(k=>k===r.key?'':r.key)} aria-pressed={detailKey===r.key}>{fmtRow(r.key,unit)}</button></td><td>{hours(r.hours)}</td><td>{money(r.billed)}</td><td>{money(trustNet(r))}</td><td>{money(r.directIn)}</td><td>{money(r.directRefund)}</td><td>{r.review||'—'}</td></tr>)}
   </tbody><tfoot><tr><th>Total</th><td>{hours(t.hours)}</td><td>{money(t.billed)}</td><td>{money(trustNet(t))}</td><td>{money(t.directIn)}</td><td>{money(t.directRefund)}</td><td>{t.review||'—'}</td></tr></tfoot></table></div>
   <section className="mio-perf-detail"><header><h3>{detailKey?'Details: '+fmtRow(detailKey,unit):'Period details'}</h3>{detailKey&&<button onClick={()=>setDetailKey('')} type="button">Show whole period</button>}</header>
    <details open={Boolean(detailKey)}><summary>{selectedDetails.length} underlying records</summary><div className="mio-perf-table-wrap"><table className="mio-perf-table"><thead><tr><th>Date</th><th>Matter</th><th>Record</th><th>Reference</th><th>Hours</th><th>Amount</th></tr></thead><tbody>
     {selectedDetails.map((r,i)=><tr key={i}><td>{fmtDate(r.date)}</td><td>{matterNames.get(r.matterId)||(r.matterId?'Matter not loaded':'Unassigned')}</td><td>{r.label}</td><td>{r.reference||'—'}</td><td>{r.kind==='billing'?hours(r.hours):'—'}</td><td>{money(r.amount||0)}</td></tr>)}
     {!selectedDetails.length&&<tr><td colSpan={6}>No saved records for this period.</td></tr>}
    </tbody></table></div></details>
   </section>
   <p className="mio-perf-note">Saved records read at {state.loadedAt?.toLocaleString('en-US',{timeZone:'America/Chicago'})}. Refresh after recording a payment or transfer.</p>
  </>}
 </section>
}
