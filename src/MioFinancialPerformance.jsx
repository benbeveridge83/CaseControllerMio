import React,{useEffect,useMemo,useState} from 'react'
import {loadFinancialPerformance} from './mioFinancialPerformanceData.js'
import {buildPerformanceRecords,recentPerformanceRange,recordedPerformanceRange,summarizePerformance,performanceDateLabel,performancePeriodLabel,performanceChartScale,performanceChartBar} from './mioFinancialPerformanceModel.js'
import './mioFinancialPerformance.css'

const money=n=>(n/100).toLocaleString('en-US',{style:'currency',currency:'USD'})
const hours=n=>n.toFixed(2)
const units=['day','week','month','year']
const trustNet=t=>t.trustOut-t.trustReversed
const directNet=t=>t.directIn-t.directRefund
const chartSeries=[
 {key:'billed',name:'Fees billed',value:r=>r.billed,color:'#245781'},
 {key:'trust',name:'Trust → operating (net)',value:trustNet,color:'#15766e'},
 {key:'direct',name:'Direct invoice payments',value:r=>r.directIn,color:'#a65e12'}
]
const hourSeries=[{key:'hours',name:'Billable hours',value:r=>r.hours,color:'#245781'}]
function Metric({label,value,detail}){return <div className="mio-perf-metric"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>}

function PerformanceBars({rows,unit,detailKey,onSelect}){
 const [mode,setMode]=useState('money')
 const series=mode==='money'?chartSeries:hourSeries
 const format=mode==='money'?money:n=>hours(n)+' h'
 const scale=performanceChartScale(rows.flatMap(r=>series.map(s=>s.value(r))))
 const zero=performanceChartBar(0,scale).zero
 return <section className="mio-perf-chart" aria-label="Financial performance bar chart">
  <header className="mio-perf-chart-heading"><div><h3>Performance by {unit}</h3><span>Click a period to review its records.</span></div>
   <div className="mio-perf-units" role="group" aria-label="Chart measure"><button type="button" aria-pressed={mode==='money'} onClick={()=>setMode('money')}>Dollars</button><button type="button" aria-pressed={mode==='hours'} onClick={()=>setMode('hours')}>Hours</button></div>
  </header>
  <div className="mio-perf-legend">{series.map(s=><span key={s.key}><i style={{background:s.color}}/>{s.name}</span>)}</div>
  <div className="mio-perf-chart-scroll">
   <div className="mio-perf-axis"><span>Period</span><div className="mio-perf-axis-labels"><span>{format(scale.min)}</span>{scale.min<0&&scale.max>0&&<span className="mio-perf-axis-zero" style={{left:zero+'%'}}>{format(0)}</span>}<span>{format(scale.max)}</span></div><span>Amount</span></div>
   {rows.map(row=><div className={'mio-perf-chart-row'+(detailKey===row.key?' selected':'')} key={row.key}>
     <button type="button" className="mio-perf-chart-period" aria-pressed={detailKey===row.key} onClick={()=>onSelect(row.key)}>{performancePeriodLabel(unit,row.key)}</button>
     <div className="mio-perf-bar-group">{series.map(s=>{const amount=s.value(row),b=performanceChartBar(amount,scale);return <div className="mio-perf-bar-track" key={s.key} role="img" aria-label={s.name+': '+format(amount)} title={s.name+': '+format(amount)}><i className="mio-perf-bar-zero" style={{left:b.zero+'%'}}/><i className="mio-perf-bar" style={{left:b.left+'%',width:b.width+'%',background:s.color}}/></div>})}</div>
     <div className="mio-perf-bar-values">{series.map(s=><span key={s.key} style={{color:s.color}} title={s.name}>{format(s.value(row))}</span>)}</div>
    </div>)}
  </div>
 </section>
}
export default function MioFinancialPerformance({supabase,userId,billingUserId,matters=[],team=[]}){
 const [unit,setUnit]=useState('week'),[rangeMode,setRangeMode]=useState('recent')
 const [customRange,setCustomRange]=useState(()=>recentPerformanceRange('week'))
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
 const range=useMemo(()=>rangeMode==='custom'?customRange:rangeMode==='all'?recordedPerformanceRange(state.records||[],unit):recentPerformanceRange(unit),[rangeMode,customRange,unit,state.records])
 const report=useMemo(()=>summarizePerformance(state.records||[],unit,range,member),[state.records,unit,range,member])
 const matterNames=useMemo(()=>new Map(matters.map(m=>[String(m.id),m.name||m.cause_number||'Matter'])),[matters])
 const validMember=team.some(t=>String(t.id)===String(member))||member==='all'
 const selectedDetails=report.details.filter(r=>!detailKey||r.periodKey===detailKey)
 const displayRows=useMemo(()=>[...report.rows].reverse(),[report.rows])
 const t=report.totals
 const changeUnit=u=>{setUnit(u);setDetailKey('')}
 const changeRangeMode=mode=>{setRangeMode(mode);setDetailKey('')}
 const changeDate=(key,value)=>{setCustomRange({...range,[key]:value});setRangeMode('custom');setDetailKey('')}
 const selectPeriod=key=>setDetailKey(k=>k===key?'':key)
 const recentLabel={day:'Last 30 days',week:'Last 12 weeks',month:'Last 12 months',year:'Last 5 years'}[unit]
 return <section className="mio-perf" aria-label="Financial Performance">
  <header className="mio-perf-heading"><div><h2>Financial Performance</h2><p>Compare billable work and firm receipts across reporting periods.</p></div><button type="button" disabled={state.loading} onClick={()=>setRefresh(n=>n+1)}>Refresh saved records</button></header>
  <div className="mio-perf-filters">
   <div className="mio-perf-filter-group"><span className="mio-perf-filter-label">Group by</span><div className="mio-perf-units" role="group" aria-label="Group by">{units.map(u=><button key={u} type="button" aria-pressed={unit===u} onClick={()=>changeUnit(u)}>{u[0].toUpperCase()+u.slice(1)}</button>)}</div></div>
   <div className="mio-perf-date"><label><span>From</span><input type="date" value={range.from} onChange={e=>changeDate('from',e.target.value)}/></label><label><span>To</span><input type="date" value={range.to} onChange={e=>changeDate('to',e.target.value)}/></label><button type="button" aria-pressed={rangeMode==='recent'} onClick={()=>changeRangeMode('recent')}>{recentLabel}</button><button type="button" aria-pressed={rangeMode==='all'} onClick={()=>changeRangeMode('all')}>All recorded</button></div>
   <label className="mio-perf-member"><span>Billable work by</span><select value={member} onChange={e=>{setMember(e.target.value);setDetailKey('')}}><option value="all">All recorded time</option>{!validMember&&<option value={member}>My time</option>}{team.filter(m=>m.id).map(m=><option key={m.id} value={String(m.id)}>{[m.first_name,m.last_name].filter(Boolean).join(' ')||m.name||m.email||String(m.id)}{String(m.id)===String(billingUserId)?' (me)':''}</option>)}</select></label>
  </div>
  <div className="mio-perf-period"><strong>{report.error?'Choose a date range':report.from===report.to?performanceDateLabel(report.from):performanceDateLabel(report.from)+' – '+performanceDateLabel(report.to)}</strong><span>Payments and transfers are firmwide · Central time</span></div>
  {state.loading?<div role="status" className="mio-perf-message">Loading saved billing, trust ledger and payment records…</div>:state.error?<div role="alert" className="mio-perf-error">Financial results unavailable. {state.error} No partial totals are shown.</div>:report.error?<div className="mio-perf-error" role="alert">{report.error}</div>:<>
   <div className="mio-perf-metrics">
    <Metric label="Billable hours" value={hours(t.hours)+' h'} detail="Excludes non-billable time and expenses"/>
    <Metric label="Fees billed" value={money(t.billed)} detail="Value of recorded billable time"/>
    <Metric label="Trust → operating" value={money(trustNet(t))} detail={money(t.trustOut)+' recorded less '+money(t.trustReversed)+' reversals'}/>
    <Metric label="Direct invoice payments" value={money(t.directIn)} detail={money(t.directRefund)+' refunds; '+money(directNet(t))+' net'}/>
   </div>
   <PerformanceBars rows={displayRows} unit={unit} detailKey={detailKey} onSelect={selectPeriod}/>
   <p className="mio-perf-note"><strong>Trust transfers:</strong> Mio ledger allocations, not bank-confirmed transfers. Direct receipts are completed operating-account invoice payments, excluding retainers, trust payments and unresolved receipts. The report uses saved Mio and synced LawPay records; it does not infer payment dates from invoice balances or include unsynced bank activity.</p>
   {t.review>0&&<p className="mio-perf-review" role="status">{t.review} payment or refund record{t.review===1?'':'s'} need review. They have been excluded from confirmed figures where the payment source or date could not be established.</p>}
   <div className="mio-perf-table-wrap"><table className="mio-perf-table"><thead><tr><th>{unit[0].toUpperCase()+unit.slice(1)}</th><th>Billable hours</th><th>Fees billed</th><th>Trust → operating (net)</th><th>Direct invoice payments</th><th>Direct refunds</th><th>Review</th></tr></thead><tbody>
    {displayRows.map(r=><tr key={r.key} className={detailKey===r.key?'selected':''}><td><button type="button" onClick={()=>selectPeriod(r.key)} aria-pressed={detailKey===r.key}>{performancePeriodLabel(unit,r.key)}</button></td><td>{hours(r.hours)}</td><td>{money(r.billed)}</td><td>{money(trustNet(r))}</td><td>{money(r.directIn)}</td><td>{money(r.directRefund)}</td><td>{r.review||'—'}</td></tr>)}
   </tbody><tfoot><tr><th>Total</th><td>{hours(t.hours)}</td><td>{money(t.billed)}</td><td>{money(trustNet(t))}</td><td>{money(t.directIn)}</td><td>{money(t.directRefund)}</td><td>{t.review||'—'}</td></tr></tfoot></table></div>
   <section className="mio-perf-detail"><header><h3>{detailKey?'Details: '+performancePeriodLabel(unit,detailKey):'Period details'}</h3>{detailKey&&<button onClick={()=>setDetailKey('')} type="button">Show whole range</button>}</header>
    <details open={Boolean(detailKey)}><summary>{selectedDetails.length} underlying records</summary><div className="mio-perf-table-wrap"><table className="mio-perf-table"><thead><tr><th>Date</th><th>Matter</th><th>Record</th><th>Reference</th><th>Hours</th><th>Amount</th></tr></thead><tbody>
     {selectedDetails.map((r,i)=><tr key={i}><td>{performanceDateLabel(r.date)}</td><td>{matterNames.get(r.matterId)||(r.matterId?'Matter not loaded':'Unassigned')}</td><td>{r.label}</td><td>{r.reference||'—'}</td><td>{r.kind==='billing'?hours(r.hours):'—'}</td><td>{money(r.amount||0)}</td></tr>)}
     {!selectedDetails.length&&<tr><td colSpan={6}>No saved records for this period.</td></tr>}
    </tbody></table></div></details>
   </section>
   <p className="mio-perf-note">Saved records read at {state.loadedAt?.toLocaleString('en-US',{timeZone:'America/Chicago'})}. Refresh after recording a payment or transfer.</p>
  </>}
 </section>
}
