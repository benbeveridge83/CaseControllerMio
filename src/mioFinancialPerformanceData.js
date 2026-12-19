// All queries are read-only and use existing authenticated RLS policies.
async function allRows(db,table,columns='*',owner='') {
 const rows=[]
 for(let offset=0;offset<100000;offset+=500){
  let query=db.from(table).select(columns)
  if(owner)query=query.eq('user_id',owner)
  const {data,error}=await query.order('id',{ascending:true}).range(offset,offset+499)
  if(error||!Array.isArray(data))throw new Error(table+': '+(error?.message||'No record response'))
  rows.push(...data)
  if(data.length<500)return rows
 }
 throw new Error(table+': report exceeds safe read limit')
}
export async function loadFinancialPerformance(db,owner) {
 if(!db||!owner)throw new Error('Sign in to view financial performance')
 const [entries,trustResult,invoices,requests,transactions,events]=await Promise.all([
  allRows(db,'mio_billing_entries','id,matter_id,user_member_id,entry_date,billing_time,rate,amount,do_not_bill,payload',owner),
  db.from('case_mio_user_state').select('json_value,raw_value').eq('user_id',owner).eq('key','caseMioTrustTransactions').maybeSingle(),
  allRows(db,'mio_invoices','id,matter_id,invoice_number,invoice_type,status,payment_request_id',owner),
  allRows(db,'lawpay_payment_requests','*'),
  allRows(db,'lawpay_transactions','*'),
  allRows(db,'mio_invoice_events','id,invoice_id,event_type,provider_event_id,details,occurred_at,amount')
 ])
 if(trustResult.error)throw new Error('Trust ledger: '+trustResult.error.message)
 const stored=trustResult.data
 let trustRows=[]
 if(stored){
  trustRows=Array.isArray(stored.json_value)?stored.json_value:JSON.parse(stored.raw_value||'null')
  if(!Array.isArray(trustRows))throw new Error('Saved trust ledger is not readable; no figures calculated')
 }
 return {entries,trustRows,invoices,requests,transactions,events}
}
