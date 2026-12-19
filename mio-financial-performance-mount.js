function once(source,anchor,replacement,label){
 if(source.split(anchor).length!==2)throw Error('Financial Performance mount anchor changed: '+label)
 return source.replace(anchor,()=>replacement)
}
export function applyFinancialPerformanceMount(source){
 let code="import MioFinancialPerformance from './MioFinancialPerformance.jsx'\n"+source
 code=once(code,"const [billingTab, setBillingTab] = useState('firm_billing')","const [billingTab, setBillingTab] = useState(() => currentHashParts().pageName==='billing' && hashParamValue('tab')==='financial_performance' ? 'financial_performance' : 'firm_billing')",'dashboard deep link')
 const tab="          <button type=\"button\" style={tabButtonStyle('clio_billing')} onClick={() => setBillingTab('clio_billing')}>"
 code=once(code,tab,"          <button type=\"button\" style={tabButtonStyle('financial_performance')} onClick={() => setBillingTab('financial_performance')}>Financial Performance</button>\n"+tab,'billing tab')
 code=once(code,"{billingTab === 'clio_billing' ? (","{billingTab === 'financial_performance' ? (\n          <MioFinancialPerformance key={session?.user?.id} supabase={supabase} userId={session?.user?.id} billingUserId={currentBillingUserId()} team={team} matters={matters}/>\n        ) : billingTab === 'clio_billing' ? (",'billing content')
 return code
}
export default function financialPerformanceMount(){
 return {name:'mio-financial-performance',enforce:'pre',transform(source,id){
  if(!id.split('?')[0].replaceAll('\\','/').endsWith('/src/App.jsx'))return null
  return {code:applyFinancialPerformanceMount(source),map:null}
 }}
}
