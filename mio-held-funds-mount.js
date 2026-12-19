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
  code="import MioHeldFunds, { useMioHeldFunds, HeldBalanceCards, FirmHeldFunds, BulkHeldTrustSummary } from './MioHeldFunds.jsx'\nimport { heldForMatter, heldBalanceCents, totalTrust, combineHeldLedgerRows, heldBalanceIndex, bulkHeldMatterDisplay, bulkHeldColumnTotal } from './mioHeldFunds.js'\n"+code;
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
  code=once(code,"{ key: 'trust', label: 'Trust', width: 105 },","{ key: 'trust', label: 'Trust', width: 105 },\n  { key: 'trustPlusHeld', label: 'Trust + Held Funds', width: 165 },",'new display column');
  code=once(code,"  const [billingTab, setBillingTab] = useState('firm_billing')",`  const [billingTab, setBillingTab] = useState('firm_billing')
  useEffect(() => {
    if (page === 'billing' && billingTab === 'bulk_billing' && session?.user?.id) void heldFundsStore.refresh()
  }, [page, billingTab, session?.user?.id, heldFundsStore.refresh])`,'refresh when opening bulk billing');
  code=editFunction(code,'renderBulkBillingPanel',part=>{
    part=once(part,'    const rows = matters.map((matter) => {',`    const bulkHeldReady = heldFundsStore.status === 'ready'
    const bulkHeldIndex = heldBalanceIndex(bulkHeldReady ? heldFundsStore.entries : [])
    const rows = matters.map((matter) => {`,'held balance index');
    part=once(part,'        trust: finance.trust,',`        trust: finance.trust,
        ...bulkHeldMatterDisplay(finance.financialSnapshotResolved ? finance.trust : null, matter.id, bulkHeldIndex, bulkHeldReady),`,'display-only combined matter balance');
    part=once(part,"      if (column.key === 'outstanding') {",`      if (column.key === 'trustPlusHeld') return <td key={column.key} title="Total trust for this matter, including restricted held funds. Not the amount available for fees." style={{...baseStyle,textAlign:'right',whiteSpace:'nowrap'}}>
        {row.trustPlusHeld == null ? <span title="Combined balance not yet verified" style={{color:'#94a3b8'}}>—</span> : moneyCell(row.trustPlusHeld)}
        {row.heldFundsBalance > 0.005 && <div style={{fontSize:10,color:'#7e22ce',marginTop:2}}>Held {money(row.heldFundsBalance)}</div>}
      </td>
      if (column.key === 'outstanding') {`,'combined balance cell');
    part=once(part,"    const bulkColumnTotal = (column) => column.key === 'matter'","    const bulkColumnTotal = (column) => column.key === 'trustPlusHeld' ? bulkHeldColumnTotal(rows, bulkHeldReady) : column.key === 'matter'",'filtered combined column total');
    part=once(part,"{bulkColumnTotal(column) !== null && <div","{(column.key === 'trustPlusHeld' || bulkColumnTotal(column) !== null) && <div",'show unknown combined header');
    part=once(part,"{money(bulkColumnTotal(column))}</div>","{bulkColumnTotal(column) == null ? '—' : money(bulkColumnTotal(column))}</div>",'combined header value');
    // V314's existing blue reconciliation panel reports only ordinary trust.
    // Add the pooled summary in that same panel without changing its fee totals.
    const ordinaryNote="The Trust column below totals only filtered matters. Use the all-matter total when comparing Mio's pooled trust ledger to the bank.";
    const combinedSummary='<BulkHeldTrustSummary store={heldFundsStore} index={bulkHeldIndex} allOrdinaryCents={allMatterTrustCents} filteredRows={rows} onOpenHeld={() => {setBillingTab(\'held_funds\');heldFundsStore.refresh()}} />';
    if(part.includes(ordinaryNote)){
      part=once(part,ordinaryNote+'</div>',"The Trust column below totals only filtered matters and excludes held funds.</div>\n          "+combinedSummary,'pooled reconciliation summary');
    } else {
      // Raw App unit-test fixture (before V314 composes the ordinary panel).
      part=once(part,'    const bulkColumnTotal = (column) =>',`    const allMatterTrustCents = matters.reduce((sum,matter)=>sum+Math.round(financeNumber((bulkFinanceByMatterId.get(String(matter.id))||clientFinanceNumbers(matter)).trust)*100),0)
    const bulkColumnTotal = (column) =>`,'raw summary fallback amount');
      const anchor="        <div style={{ marginTop: 10, border: '1px solid #86efac'";
      part=once(part,anchor,'        '+combinedSummary+'\n'+anchor,'raw summary fallback mount');
    }
    return part;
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
