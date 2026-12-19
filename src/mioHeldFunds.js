// Held funds belong to the client/third party, not the earned-fee retainer.
// Never merge these rows into caseMioTrustTransactions or any billing input.
export const HELD_TABLE = 'mio_held_fund_entries';
export const MAX_HELD_CENTS = 999999999999;
export function heldCents(value) {
  const str = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(str)) throw Error('Enter a positive dollar amount with no more than two decimal places.');
  const [dollars, fraction = ''] = str.split('.');
  const cents = Number(dollars) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_HELD_CENTS) throw Error('Enter a valid positive amount.');
  return cents;
}

// An explicit null is the firm-level, unassigned ledger. Never infer or
// include these funds in a matter's balance.
export const heldScope = id => id == null || id === '' ? null : String(id);
export function heldForMatter(entries, matterId) {
  if (matterId === undefined || matterId === '') return [];
  return (entries || []).filter(row => heldScope(row.matter_id) === heldScope(matterId));
}

export function heldPortfolio(entries) {
  const unassigned = heldForMatter(entries,null);
  const assigned = (entries || []).filter(row => heldScope(row.matter_id) !== null);
  return { unassigned: heldBalanceCents(unassigned), assigned: heldBalanceCents(assigned), total: heldBalanceCents(entries) };
}

export function heldBalanceCents(entries) {
  return (entries || []).reduce((sum, row) => sum + (row.kind === 'disbursement' ? -Number(row.amount_cents) : Number(row.amount_cents)), 0);
}

export function openHeldDeposits(entries) {
  return (entries || []).filter(row => row.kind === 'receipt' && Number(row.remaining_cents) > 0);
}

export function totalTrust(availableTrust, entries) {
  return (Math.round(Number(availableTrust) * 100) + heldBalanceCents(entries)) / 100;
}

export const heldDateKey = row => String(row.transaction_date || row.date || row.accounting_at || '').slice(0, 10);

// Existing ledger rows already carry their ordinary running balance. Preserve
// their exact order, balances and invoice association. Held-only rows never
// enter invoice calculations, and use their original receipt as provenance.
export function combineHeldLedgerRows(ordinaryRows, heldEntries, openingOB = 0) {
  const pending = [...heldEntries].sort((a,b) =>
    heldDateKey(a).localeCompare(heldDateKey(b)) ||
    (a.kind === b.kind ? 0 : a.kind === 'receipt' ? -1 : 1) ||
    String(a.created_at).localeCompare(String(b.created_at)) ||
    String(a.id).localeCompare(String(b.id)));
  const receipts = new Map(pending.filter(row => row.kind === 'receipt').map(row => [row.id,row]));
  let held = 0, ordinary = 0, ob = openingOB, i = 0;
  const out = [];
  function addHeld(row) {
    const direction = row.kind === 'receipt' ? 'in' : 'out';
    held += direction === 'in' ? Number(row.amount_cents) : -Number(row.amount_cents);
    const original = receipts.get(row.deposit_id);
    out.push({
      id: 'held:' + row.id,
      held_entry: true, date: row.transaction_date, direction,
      accounting_source: 'Mio — Held funds',
      memo: (direction === 'in' ? 'Held receipt — ' : 'Held disbursement — ') + row.memo,
      payer_payee: row.payer_payee,
      reference: row.reference + (original ? ' · From receipt ' + original.transaction_date + ' / ' + original.reference : ''),
      amount: Number(row.amount_cents) / 100,
      held_balance: held / 100, running_balance: (Math.round(ordinary * 100) + held) / 100,
      available_balance: ordinary, ob_balance: ob
    });
  }
  for (const row of ordinaryRows) {
    // Same-day ordinary history/opening first, then held movements. The
    // underlying order of the ordinary ledger is deliberately not altered.
    while (i < pending.length && heldDateKey(pending[i]) < heldDateKey(row)) addHeld(pending[i++]);
    ordinary = Number(row.running_balance);
    ob = row.ob_balance;
    out.push({...row, held_balance: held / 100, available_balance: ordinary, running_balance: (Math.round(ordinary * 100) + held) / 100});
  }
  while (i < pending.length) addHeld(pending[i++]);
  return out;
}

export function makeHeldRecord({id, matterId, draft, entries}) {
  const kind = draft.kind;
  if (!['receipt','disbursement'].includes(kind)) throw Error('Choose receipt or disbursement.');
  if (!id || matterId === undefined || matterId === '') throw Error('An explicit ledger scope and transaction identifier are required.');
  const scope = heldScope(matterId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date || '')) throw Error('Enter the actual transaction date.');
  const amount_cents = heldCents(draft.amount);
  const payer_payee = String(draft.payer_payee || '').trim();
  const reference = String(draft.reference || '').trim();
  const memo = String(draft.memo || '').trim();
  if (!payer_payee || !reference || !memo) throw Error('Payer/payee, reference and purpose are required.');
  if (!draft.confirmed) throw Error('Confirm that the movement occurred and is not already recorded.');
  let deposit_id = null;
  if (kind === 'disbursement') {
    const deposit = openHeldDeposits(heldForMatter(entries,scope)).find(row => row.id === draft.deposit_id);
    if (!deposit) throw Error('Choose a held receipt with a remaining balance.');
    if (draft.date < deposit.transaction_date) throw Error('The disbursement cannot predate the receipt.');
    if (amount_cents > Number(deposit.remaining_cents)) throw Error('That amount exceeds the selected receipt’s remaining funds.');
    deposit_id = deposit.id;
  }
  return { id, matter_id:scope, kind, deposit_id, transaction_date:draft.date, amount_cents, payer_payee, reference, memo };
}

export function sameHeldRecord(saved, record) {
  return !!saved && Object.keys(record).every(key => key === 'amount_cents'
    ? Number(saved[key]) === Number(record[key]) : saved[key] === record[key]);
}

// The Bulk Billing table uses ordinary trust for all payment decisions.
// These values are display-only and retain integer cents until rendering.
export function heldBalanceIndex(entries) {
  const byMatter = new Map();
  let unassignedCents = 0, assignedCents = 0;
  for (const row of entries || []) {
    const scope = heldScope(row.matter_id);
    const delta = (row.kind === 'disbursement' ? -1 : 1) * Number(row.amount_cents);
    if (scope === null) unassignedCents += delta;
    else {
      assignedCents += delta;
      byMatter.set(scope, (byMatter.get(scope) || 0) + delta);
    }
  }
  return {byMatter, unassignedCents, assignedCents, totalCents:assignedCents+unassignedCents};
}

export function bulkHeldMatterDisplay(ordinaryTrust, matterId, index, ready) {
  if (!ready || ordinaryTrust == null || !Number.isFinite(Number(ordinaryTrust)))
    return {heldFundsBalance:null,trustPlusHeld:null};
  const heldCents = index.byMatter.get(String(matterId)) || 0;
  return {heldFundsBalance:heldCents/100,trustPlusHeld:(Math.round(Number(ordinaryTrust)*100)+heldCents)/100};
}

export function bulkHeldColumnTotal(rows, ready) {
  if (!ready || rows.some(row => row.trustPlusHeld == null || !Number.isFinite(Number(row.trustPlusHeld)))) return null;
  return rows.reduce((sum,row) => sum+Math.round(row.trustPlusHeld*100),0)/100;
}

// The non-matter row is included once, independently of matter filters.
export function bulkHeldTableTotal(rows, index, ready) {
  const matterTotal=bulkHeldColumnTotal(rows,ready);
  return matterTotal == null || !Number.isSafeInteger(index?.unassignedCents)
    ? null : (Math.round(matterTotal*100)+index.unassignedCents)/100;
}

export const formatHeldMoney = value => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(value);

export function pooledHeldTrustSummary({allOrdinaryCents, filteredRows, index, ready}) {
  if (!ready || !Number.isFinite(allOrdinaryCents)) return null;
  const filteredCombined=bulkHeldColumnTotal(filteredRows,ready);
  const tableCombined=bulkHeldTableTotal(filteredRows,index,ready);
  return {
    allMatterCombinedCents:allOrdinaryCents+index.assignedCents,
    unassignedCents:index.unassignedCents,
    assignedCents:index.assignedCents,
    filteredCombinedCents:filteredCombined == null ? null : Math.round(filteredCombined*100),
    tableCombinedCents:tableCombined == null ? null : Math.round(tableCombined*100),
    pooledCombinedCents:allOrdinaryCents+index.totalCents
  };
}
