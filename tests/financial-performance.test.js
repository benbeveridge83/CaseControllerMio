import test from 'node:test'
import assert from 'node:assert/strict'
import {buildPerformanceRecords,summarizePerformance,reportPeriod,moveReportPeriod,reportDate,recentPerformanceRange,recordedPerformanceRange,performancePeriodLabel,performanceChartScale,performanceChartBar} from '../src/mioFinancialPerformanceModel.js'
import {loadFinancialPerformance} from '../src/mioFinancialPerformanceData.js'
import {applyFinancialPerformanceMount} from '../mio-financial-performance-mount.js'

const onePeriod=(records,unit,anchor,member='all')=>summarizePerformance(records,unit,reportPeriod(unit,anchor),member)
const invoice={id:'i',invoice_type:'services',invoice_number:'MIO-1',matter_id:'m',payment_request_id:'r'}
const retainer={id:'t',invoice_type:'trust_request',invoice_number:'MIO-2',matter_id:'m',payment_request_id:'q'}
const tx=(gateway_transaction_id,overrides={})=>({gateway_transaction_id,account_key:'operating',status:'SUCCEEDED',transaction_type:'CHARGE',amount_cents:10000,currency:'USD',occurred_at:'2026-12-14T18:00:00Z',raw:{mio_payment_request_id:'r'},...overrides})
test('Central time, Monday weeks, calendar-month/year navigation and leap day',()=>{
 assert.equal(reportDate('2026-12-14T04:59:00Z'),'2026-12-13')
 assert.deepEqual(reportPeriod('week','2026-12-19'),{from:'2026-12-14',to:'2026-12-20'})
 assert.deepEqual(reportPeriod('month','2028-02-15'),{from:'2028-02-01',to:'2028-02-29'})
 assert.equal(moveReportPeriod('year','2026-12-19',1),'2027-01-01')
 assert.equal(moveReportPeriod('month','2026-01-15',-1),'2025-12-31')
})
test('fees are independent of invoicing; excludes nonbillable, expenses, and duplicates; personal time only',()=>{
 const entries=[{id:'a',entry_date:'2026-12-14',user_member_id:'me',billing_time:2,amount:600,payload:{invoice_id:'i'}},{id:'a',entry_date:'2026-12-14',billing_time:2,amount:600},
 {id:'b',entry_date:'2026-12-15',user_member_id:'other',billing_time:.5,amount:150},{id:'c',entry_date:'2026-12-15',user_member_id:'me',billing_time:1,amount:300,do_not_bill:true},
 {id:'d',entry_date:'2026-12-15',user_member_id:'me',amount:50,payload:{entry_type:'expense'}},{id:'e',entry_date:'2026-12-15',user_member_id:'me',billing_time:1,amount:300,payload:{dashboard_save_state:'failed'}}]
 const records=buildPerformanceRecords({entries})
 let r=onePeriod(records,'week','2026-12-19','me')
 assert.equal(r.totals.hours,2);assert.equal(r.totals.billed,60000);assert.equal(r.rows.length,1)
 r=onePeriod(records,'year','2026-12-19');assert.equal(r.totals.billed,75000);assert.equal(r.rows.length,1)
})
test('ledger transfers only: reversals on their own dates, no retainer deposits, refunds or matter transfers',()=>{
 const trustRows=[{id:'a',date:'2026-12-14',direction:'out',transaction_type:'operating_transfer',amount:500,matter_id:'m'},{id:'b',date:'2026-12-21',direction:'in',transaction_type:'adjustment',reverses_transaction_id:'a',amount:100},
 {id:'c',date:'2026-12-14',direction:'out',transaction_type:'matter_transfer',amount:300},{id:'d',date:'2026-12-14',direction:'out',transaction_type:'client_refund',amount:200},{id:'e',date:'2026-12-14',direction:'in',transaction_type:'cash',amount:1000}]
 const records=buildPerformanceRecords({trustRows})
 assert.equal(onePeriod(records,'week','2026-12-19').totals.trustOut,50000)
 assert.equal(onePeriod(records,'week','2026-12-21').totals.trustReversed,10000)
 assert.equal(onePeriod(records,'month','2026-12-19').totals.trustOut,50000)
})
test('only verified operating service invoice payments; never double-count audit events or retainer funds',()=>{
 const transactions=[tx('p'),tx('p'),tx('retainer',{account_key:'trust',raw:{mio_payment_request_id:'q'}}),tx('pending',{status:'PENDING'}),tx('unknown',{account_key:''}),tx('unlinked',{raw:{}}),tx('wrong',{raw:{mio_payment_request_id:'q'}}),tx('refund',{transaction_type:'REFUND',amount_cents:2500,occurred_at:'2026-12-21T18:00:00Z',raw:{mio_original_transaction_id:'p'}})]
 const events=[{id:'e',invoice_id:'i',event_type:'lawpay_payment_recorded',provider_event_id:'p',occurred_at:'2026-12-14T18:00:00Z',amount:100},{id:'manual',invoice_id:'i',event_type:'outside_payment_recorded',occurred_at:'2026-12-15T18:00:00Z',amount:50}]
 const records=buildPerformanceRecords({invoices:[invoice,retainer],transactions,events})
 let r=onePeriod(records,'week','2026-12-19');assert.equal(r.totals.directIn,15000);assert.equal(r.totals.directRefund,0);assert.equal(r.totals.review,3)
 r=onePeriod(records,'week','2026-12-21');assert.equal(r.totals.directRefund,2500)
})
test('a charge-level refund amount without a dated matching refund is flagged, not placed on receipt date',()=>{
 const r=onePeriod(buildPerformanceRecords({invoices:[invoice],transactions:[tx('p',{amount_refunded_cents:2000})]}),'month','2026-12-19')
 assert.equal(r.totals.directIn,10000);assert.equal(r.totals.directRefund,0);assert.equal(r.totals.review,1)
})
test('conflicting explicit deposit-account evidence is not reported as operating',()=>{
 const records=buildPerformanceRecords({invoices:[invoice],transactions:[tx('p')],events:[{id:'e',invoice_id:'i',event_type:'lawpay_payment_recorded',provider_event_id:'p',details:{account_key:'trust'},occurred_at:'2026-12-14T18:00:00Z',amount:100}]})
 assert.equal(onePeriod(records,'week','2026-12-19').totals.directIn,0)
})
test('read-only adapter pages past 500 rows; never performs a write; refuses inaccessible data',async()=>{
 let ranges=[],fail=false
 const db={from(table){let query={select(){return query},eq(){return query},order(){return query},range(a,b){ranges.push([table,a,b]);if(fail&&table==='lawpay_transactions')return Promise.resolve({error:{message:'not accessible'}});return Promise.resolve({data:table==='lawpay_transactions'&&a===0?Array.from({length:500},(_,i)=>({id:i})):[]})},maybeSingle(){return Promise.resolve({data:{json_value:[]}})}};return query}}
 const result=await loadFinancialPerformance(db,'owner')
 assert.equal(result.transactions.length,500);assert(ranges.some(r=>r[0]==='lawpay_transactions'&&r[1]===500))
 fail=true;await assert.rejects(loadFinancialPerformance(db,'owner'),/not accessible/)
})
test('mount adds deep link, tab, guarded content, and fails on changed anchors',()=>{
 const source=`const [billingTab, setBillingTab] = useState('firm_billing')
          <button type="button" style={tabButtonStyle('clio_billing')} onClick={() => setBillingTab('clio_billing')}>
{billingTab === 'held_funds' ? (
          <HeldFunds />
        ) : billingTab === 'clio_billing' ? (`
 const result=applyFinancialPerformanceMount(source)
 assert.match(result,/hashParamValue\('tab'\)==='financial_performance'/);assert.match(result,/Financial Performance<\/button>/)
 assert.match(result,/HeldFunds \/>/);assert.match(result,/\) : billingTab === 'financial_performance'/);assert.match(result,/MioFinancialPerformance key=/);assert.throws(()=>applyFinancialPerformanceMount(''),/anchor changed/)
})

test('daily labels stay canonical on populated rows; distinct days contain the right totals',()=>{
 const range={from:'2026-12-14',to:'2026-12-20'}
 const records=[{date:'2026-12-14',kind:'billing',hours:5.5,billed:159000,memberId:'me'},
 {date:'2026-12-14',kind:'billing',hours:1,billed:30000,memberId:'me'},
 {date:'2026-12-15',kind:'billing',hours:3.5,billed:103500,memberId:'me'},
 {date:'2026-12-19',kind:'transfer',trustOut:325000}]
 const result=summarizePerformance(records,'day',range,'me')
 assert.deepEqual(result.rows.map(r=>r.key),['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-19','2026-12-20'])
 assert.equal(result.rows[0].billed,189000)
 assert.equal(result.rows[5].trustOut,325000)
 assert.equal(performancePeriodLabel('day',result.rows[0].key),'Mon, Dec 14, 2026')
 assert(result.rows.every(r=>!performancePeriodLabel('day',r.key).includes('Invalid')))
 assert.equal(result.details.filter(r=>r.periodKey==='2026-12-14').length,2)
})
test('calendar grouping is independent of selected date range; each row is one unit, including empty periods',()=>{
 const range={from:'2025-12-30',to:'2026-03-02'}
 const records=[{date:'2025-12-31',kind:'billing',billed:1000,hours:1},{date:'2026-01-01',kind:'billing',billed:2000,hours:2},{date:'2026-01-31',kind:'direct',directIn:3000},{date:'2026-03-02',kind:'transfer',trustOut:4000}]
 const month=summarizePerformance(records,'month',range)
 assert.deepEqual(month.rows.map(r=>r.key),['2025-12-01','2026-01-01','2026-02-01','2026-03-01'])
 assert.deepEqual(month.rows.map(r=>r.billed),[1000,2000,0,0])
 assert.equal(performancePeriodLabel('month',month.rows[1].key),'Jan 2026')
 assert.equal(month.rows[1].directIn,3000)
 assert.equal(month.rows[3].trustOut,4000)
 const week=summarizePerformance(records,'week',range)
 assert.deepEqual(week.rows.slice(0,2).map(r=>r.key),['2025-12-29','2026-01-05'])
 assert.equal(week.rows[0].billed,3000)
 assert.equal(performancePeriodLabel('week',week.rows[0].key),'Dec 29, 2025 – Jan 4, 2026')
 const year=summarizePerformance(records,'year',range)
 assert.deepEqual(year.rows.map(r=>r.key),['2025-01-01','2026-01-01'])
 assert.deepEqual(year.rows.map(r=>r.billed),[1000,2000])
 assert.equal(year.details.find(r=>r.date==='2025-12-31').periodKey,'2025-01-01')
 assert.equal(month.totals.billed,week.totals.billed)
 assert.equal(week.totals.billed,year.totals.billed)
})
test('recent default windows show multiple periods, and all-recorded range covers oldest/newest records',()=>{
 const anchor='2026-12-19'
 for(const [unit,count] of [['day',30],['week',12],['month',12],['year',5]]){
  const range=recentPerformanceRange(unit,anchor)
  assert.equal(summarizePerformance([],unit,range).rows.length,count)
 }
 assert.deepEqual(recordedPerformanceRange([{date:'2023-04-24'},{date:'2026-12-19'}],'month'),{from:'2023-04-01',to:'2026-12-31'})
 assert(summarizePerformance([],'day',{from:'2026-03-02',to:'2026-03-01'}).error)
})
test('bar chart shares a scale, shows negatives on the correct side, and handles zero-only values',()=>{
 const scale=performanceChartScale([100,-50,200])
 const negative=performanceChartBar(-50,scale),positive=performanceChartBar(200,scale)
 assert.deepEqual(negative,{left:0,width:20,zero:20})
 assert.deepEqual(positive,{left:20,width:80,zero:20})
 assert.equal(performanceChartBar(100,scale).width,40)
 assert.deepEqual(performanceChartBar(0,performanceChartScale([0,0])),{left:0,width:0,zero:0})
})
