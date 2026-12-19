// Keep the huge legacy App source unchanged. This transform runs after the
// existing finance/operating-payment transforms and before React compilation.
function once(code,from,to,label) {
  if(code.split(from).length!==2)throw Error('Held funds: missing or nonunique '+label);
  return code.replace(from,()=>to);
}
function editFunction(code,name,edit) {
  const start=code.indexOf('  function '+name+'(');
  if(start<0)throw Error('Held funds: missing '+name);
  const end=code.indexOf('\n  function ',start+3);
  if(end<0)throw Error('Held funds: missing function boundary '+name);
  return code.slice(0,start)+edit(code.slice(start,end))+code.slice(end);
}

export function mountHeldFunds(code) {
  code="import MioHeldFunds, { useMioHeldFunds, HeldBalanceCards, FirmHeldFunds } from './MioHeldFunds.jsx'\nimport { heldForMatter, heldBalanceCents, totalTrust, combineHeldLedgerRows } from './mioHeldFunds.js'\n"+code;
  code=once(code,'  const [session, setSession] = useState(null)','  const [session, setSession] = useState(null)\n  const heldFundsStore = useMioHeldFunds(supabase, session?.user?.id || \'\')','session hook');
  code=editFunction(code,'renderClientFinanceTrustLedger',part=>{
    part=once(part,'    const rows = accountingLedgerRows(matter, finance)',`    const heldEntries = heldForMatter(heldFundsStore.entries, matter.id)
    const heldReady = heldFundsStore.status === 'ready'
    const rows = combineHeldLedgerRows(accountingLedgerRows(matter, finance), heldReady ? heldEntries : [], finance.snapshotOutstanding)`,'accounting display rows');
    part=once(part,'<div className="hint">Current trust balance</div>','<div className="hint">Available trust for fees</div>','available balance label');
    const cardAnchor='<div style={{ padding: 12, border: \'1px solid #fca5a5\'';
    part=once(part,cardAnchor,'<HeldBalanceCards store={heldFundsStore} matterId={matter.id} availableTrust={finance.trust} />\n        '+cardAnchor,'held balance cards');
    part=once(part,'syncLawPayTransactions(); loadMioInvoicesFromDatabase(); loadMioInvoiceEventsFromDatabase()','syncLawPayTransactions(); loadMioInvoicesFromDatabase(); loadMioInvoiceEventsFromDatabase(); heldFundsStore.refresh()','accounting refresh');
    part=once(part,"      <div style={{ overflowX: 'auto', marginTop: 12 }}><table",`      <MioHeldFunds key={String(session?.user?.id || '') + ':' + matter.id} supabase={supabase} userId={session?.user?.id || ''} matterId={matter.id} store={heldFundsStore} onOpenFirm={canOpenPage('billing') ? () => {setPage('billing');setBillingTab('held_funds')} : undefined} />
      <div style={{ overflowX: 'auto', marginTop: 12 }}><table`,'held transaction form');
    part=once(part,"'Trust balance','OB amount'].map","'Total trust balance','Held funds','OB amount'].map",'held column');
    part=once(part,"'Trust balance','OB amount'].includes","'Total trust balance','Held funds','OB amount'].includes",'held column alignment');
    part=once(part,'const invoice = accountingInvoiceForRow(row, finance)','const invoice = row.held_entry ? null : accountingInvoiceForRow(row, finance)','held rows cannot associate with invoices');
    part=once(part,'{money(row.running_balance)}</td>','{heldReady ? money(row.running_balance) : \'—\'}</td><td style={{padding:9,textAlign:\'right\',fontWeight:800,color:\'#7e22ce\'}}>{heldReady ? money(row.held_balance) : \'—\'}</td>','held running balance');
    // The current finance transform adds the operating-payment column. Support
    // raw App source as well for isolated transform tests.
    const wide=part.includes("'Operating payment','Total trust balance'");
    const span=wide?'10':'9';
    if(!part.includes('colSpan="'+span+'"'))throw Error('Held funds: ledger column count changed');
    part=part.replaceAll('colSpan="'+span+'"','colSpan="'+(Number(span)+1)+'"');
    const footer='{money(finance.trust)}</td><td';
    part=once(part,footer,"{heldReady ? money(totalTrust(finance.trust,heldEntries)) : '—'}</td><td style={{padding:10,textAlign:'right',fontWeight:900,color:'#7e22ce'}}>{heldReady ? money(heldBalanceCents(heldEntries)/100) : '—'}</td><td",'reconciled held footer');
    part=once(part,'OB means invoiced but unpaid.','Held funds are shown in total trust but excluded from fees, transfers, and retainer replenishment. OB means invoiced but unpaid.','reconciliation explanation');
    return part;
  });
  code=editFunction(code,'renderClientDashboardFinances',part=>{
    part=once(part,"label: 'Trust account', amount: finance.trust","label: 'Available trust for fees', amount: finance.trust",'finance summary label');
    const anchor="        {renderClientFinanceSummaryCard({ label: 'Outstanding balance'";
    return once(part,anchor,"        <HeldBalanceCards store={heldFundsStore} matterId={matter.id} availableTrust={finance.trust} />\n"+anchor,'finance summary held cards');
  });
  code=editFunction(code,'renderBillingPage',part=>{
    const button=`          <button type="button" style={tabButtonStyle('firm_billing')} onClick={() => setBillingTab('firm_billing')}>`;
    part=once(part,button,`          <button type="button" style={tabButtonStyle('held_funds')} onClick={() => {setBillingTab('held_funds');heldFundsStore.refresh()}}>Held Funds</button>
`+button,'firm billing Held Funds tab');
    return once(part,"{billingTab === 'clio_billing' ? (",`{billingTab === 'held_funds' ? (
          <FirmHeldFunds supabase={supabase} userId={session?.user?.id || ''} store={heldFundsStore} matters={matters || []} />
        ) : billingTab === 'clio_billing' ? (`,'firm-wide held funds register');
  });
  return code;
}
export default function heldFundsMount() {
  return {name:'mio-held-funds',enforce:'pre',transform(code,id){
    if(!id.replace(/\\/g,'/').endsWith('/src/App.jsx'))return null;
    return {code:mountHeldFunds(code),map:null};
  }};
}
