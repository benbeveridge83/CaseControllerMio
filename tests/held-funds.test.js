import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {heldCents,heldForMatter,heldBalanceCents,heldPortfolio,openHeldDeposits,totalTrust,combineHeldLedgerRows,makeHeldRecord,sameHeldRecord} from '../src/mioHeldFunds.js';
import {mountHeldFunds} from '../mio-held-funds-mount.js';

const receipt={id:'deposit',matter_id:'matter1',kind:'receipt',transaction_date:'2026-12-02',amount_cents:2600000,remaining_cents:2000000,payer_payee:'Title company',reference:'closing-123',memo:'House-sale proceeds',created_at:'2026-12-02T18:00:00Z'};
const disbursement={id:'payout',matter_id:'matter1',kind:'disbursement',deposit_id:'deposit',transaction_date:'2026-12-12',amount_cents:600000,payer_payee:'Client',reference:'check-001',memo:'Authorized payout',created_at:'2026-12-12T18:00:00Z'};
const draft={kind:'disbursement',date:'2026-12-19',amount:'2500.01',deposit_id:'deposit',payer_payee:'Client',reference:'check-002',memo:'Court order',confirmed:true};
test('integer cents conversion rejects negative, zero, excessive precision and exponent notation',()=>{
  assert.equal(heldCents('26000.01'),2600001);
  assert.equal(heldCents('0.01'),1);
  for(const amount of ['0','-1','2.001','1e3','Infinity','99999999999.99',''])assert.throws(()=>heldCents(amount));
});
test('held ledger is matter-specific and not counted as spendable trust',()=>{
  const entries=heldForMatter([receipt,disbursement,{...receipt,id:'other',matter_id:'matter2'}],'matter1');
  assert.equal(heldBalanceCents(entries),2000000);
  assert.deepEqual(openHeldDeposits(entries),[receipt]);
  assert.equal(totalTrust(735.84,entries),20735.84);
  assert.equal(totalTrust(-100,entries),19900);
});
test('linked payout uses receipt balance and cannot exceed it or predate receipt',()=>{
  const record=makeHeldRecord({id:'new',matterId:'matter1',draft,entries:[receipt,disbursement]});
  assert.equal(record.deposit_id,'deposit');assert.equal(record.amount_cents,250001);
  for(const invalid of [{amount:'20000.01'},{date:'2026-12-01'},{confirmed:false},{reference:''},{deposit_id:'payout'}])
    assert.throws(()=>makeHeldRecord({id:'new',matterId:'matter1',draft:{...draft,...invalid},entries:[receipt,disbursement]}));
  assert.throws(()=>makeHeldRecord({id:'new',matterId:'matter2',draft,entries:[receipt]}));
  assert.equal(sameHeldRecord({...record,amount_cents:'250001',created_at:'later'},record),true);
  assert.equal(sameHeldRecord({...record,amount_cents:'250002'},record),false);
});
test('held receipt and payout merge into accounting with correct running balances, no invoice links or source mutation',()=>{
  const raw=[{id:'open',date:'2026-11-01',running_balance:735.84,ob_balance:1440,direction:'opening'},
    {id:'fee',date:'2026-12-05',running_balance:0,ob_balance:704.16,direction:'out',invoice_id:'invoice'},
    {id:'outside',date:'2026-12-15',running_balance:0,ob_balance:0,direction:'operating',operating_payment:704.16}];
  const combined=combineHeldLedgerRows(raw,[disbursement,receipt]);
  assert.deepEqual(combined.map(row=>row.id),['open','held:deposit','fee','held:payout','outside']);
  assert.deepEqual(combined.map(row=>row.running_balance),[735.84,26735.84,26000,20000,20000]);
  assert.deepEqual(combined.map(row=>row.held_balance),[0,26000,26000,20000,20000]);
  assert.match(combined[3].reference,/closing-123/);assert.equal(combined[3].invoice_id,undefined);
  assert.equal(combined[2].invoice_id,'invoice');assert.equal(raw[1].running_balance,0);
});
test('same-day receipts precede same-day disbursement, even when timestamps collide',()=>{
  const rows=combineHeldLedgerRows([], [{...disbursement,transaction_date:receipt.transaction_date,created_at:receipt.created_at},receipt]);
  assert.deepEqual(rows.map(row=>row.held_balance),[26000,20000]);
});
test('mount changes presentation only, never the ordinary trust-payment input',()=>{
  const source=fs.readFileSync(fs.existsSync('src/App.jsx')?'src/App.jsx':'fixtureApp.jsx','utf8');
  const mounted=mountHeldFunds(source);
  assert.match(mounted,/const rows = combineHeldLedgerRows\(accountingLedgerRows\(matter, finance\)/);
  assert.match(mounted,/row\.held_entry \? null : accountingInvoiceForRow/);
  assert.match(mounted,/Available trust for fees/);
  assert.match(mounted,/Total trust balance','Held funds'/);
  if(source.includes('  function trustBalanceForMatterFromRows(')){
    function extract(s,name){const i=s.indexOf('  function '+name+'(');return s.slice(i,s.indexOf('\n  ',i+name.length+16));}
    assert.equal(extract(mounted,'trustBalanceForMatterFromRows'),extract(source,'trustBalanceForMatterFromRows'));
    assert.equal(extract(mounted,'clientFinanceNumbers'),extract(source,'clientFinanceNumbers'));
  }
});
test('prior finance transform operating column remains intact and expands table spanning',()=>{
  const source=fs.readFileSync(fs.existsSync('src/App.jsx')?'src/App.jsx':'fixtureApp.jsx','utf8')
    .replace("'Payer / payee','Funds out','Funds in','Trust balance'","'Payer / payee','Funds out','Funds in','Operating payment','Trust balance'")
    .replaceAll('colSpan="9"','colSpan="10"');
  const mounted=mountHeldFunds(source);
  assert.match(mounted,/'Operating payment','Total trust balance','Held funds'/);
  assert.match(mounted,/invoiceExpanded && <tr><td colSpan="11"/);
});

test('unassigned funds remain outside every matter balance and count toward the firm register',()=>{
  const unassignedReceipt={...receipt,matter_id:null,id:'unassigned',amount_cents:500000,remaining_cents:400000};
  const unassignedPayout={...disbursement,matter_id:null,id:'unassigned-payout',deposit_id:'unassigned',amount_cents:100000};
  const all=[receipt,disbursement,unassignedReceipt,unassignedPayout];
  assert.deepEqual(heldPortfolio(all),{total:2400000,assigned:2000000,unassigned:400000});
  assert.deepEqual(heldForMatter(all,'matter1'),[receipt,disbursement]);
  assert.deepEqual(heldForMatter(all,null),[unassignedReceipt,unassignedPayout]);
  assert.deepEqual(heldForMatter(all,undefined),[]);
  assert.equal(totalTrust(100,heldForMatter(all,'matter1')),20100);
});
test('record an explicitly unassigned held receipt and disbursement; block cross-scope payout',()=>{
  const unassigned={...receipt,matter_id:null,id:'unassigned',remaining_cents:2000000};
  const record=makeHeldRecord({id:'new',matterId:null,draft:{...draft,kind:'receipt'},entries:[unassigned]});
  assert.equal(record.matter_id,null);assert.equal(record.deposit_id,null);
  assert.equal(makeHeldRecord({id:'new2',matterId:null,draft:{...draft,deposit_id:'unassigned'},entries:[receipt,unassigned]}).deposit_id,'unassigned');
  assert.throws(()=>makeHeldRecord({id:'new',matterId:null,draft,entries:[receipt]}));
  assert.throws(()=>makeHeldRecord({id:'new',matterId:'matter1',draft:{...draft,deposit_id:'unassigned'},entries:[unassigned]}));
  assert.throws(()=>makeHeldRecord({id:'new',draft,entries:[unassigned]}));
});
test('Held Funds is reachable in firm Billing and from matter accounting',()=>{
  const source=fs.readFileSync(fs.existsSync('src/App.jsx')?'src/App.jsx':'fixtureApp.jsx','utf8');
  const mounted=mountHeldFunds(source);
  assert.match(mounted,/tabButtonStyle\('held_funds'\)/);
  assert.match(mounted,/billingTab === 'held_funds' \? \(/);
  assert.match(mounted,/<FirmHeldFunds supabase=/);
  assert.match(mounted,/onOpenFirm=\{canOpenPage\('billing'\)/);
});
