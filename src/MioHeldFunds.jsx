import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HELD_TABLE, heldBalanceCents, heldForMatter, heldPortfolio, heldScope, heldDateKey, pooledHeldTrustSummary, formatHeldMoney, openHeldDeposits, makeHeldRecord, sameHeldRecord, totalTrust } from './mioHeldFunds.js';

const dollars = formatHeldMoney;
const errorText = error => error?.message || String(error);
const today = () => {
  const date = new Date();
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
};
const initialDraft = kind => ({kind, date:today(), amount:'', payer_payee:'', reference:'', memo:'', deposit_id:'', confirmed:false});
const fields = 'id,user_id,matter_id,kind,deposit_id,transaction_date,amount_cents,remaining_cents,payer_payee,reference,memo,created_at';

export function useMioHeldFunds(supabase,userId) {
  const [result,setResult] = useState({userId:'',status:'loading',entries:[],error:''});
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    if (!userId) {setResult({userId:'',status:'loading',entries:[],error:''});return false;}
    setResult(previous=>({userId,status:'loading',entries:previous.userId===userId?previous.entries:[],error:''}));
    try {
      const entries=[];
      // Keyset pagination avoids PostgREST's default row cap and unstable offsets.
      let lastId='';
      for (;;) {
        let query=supabase.from(HELD_TABLE).select(fields).eq('user_id',userId).order('id',{ascending:true}).limit(500);
        if (lastId) query=query.gt('id',lastId);
        const {data,error}=await query;
        if (error) throw error;
        if (!Array.isArray(data)) throw Error('Held funds were not returned.');
        entries.push(...data);
        if (data.length<500) break;
        lastId=data[data.length-1].id;
      }
      if (request===sequence.current) setResult({userId,status:'ready',entries,error:''});
      return request===sequence.current;
    } catch(error) {
      if(request===sequence.current) setResult(previous=>({userId,status:'error',entries:previous.userId===userId?previous.entries:[],error:errorText(error)}));
      return false;
    }
  },[supabase,userId]);
  useEffect(() => {
    refresh();
    return ()=>{sequence.current++};
  },[refresh]);
  // A foreground tab may have been left open before another session posted.
  useEffect(()=>{
    if(!userId)return;
    const onFocus=()=>{refresh()};
    window.addEventListener('focus',onFocus);
    return ()=>window.removeEventListener('focus',onFocus);
  },[userId,refresh]);
  // Never expose the previous signed-in user's data during account switches.
  return {...(result.userId===userId?result:{status:'loading',entries:[],error:''}),refresh};
}

export function HeldBalanceCards({store,matterId,availableTrust}) {
  const entries=heldForMatter(store.entries,matterId);
  const ready=store.status==='ready';
  const held=heldBalanceCents(entries)/100;
  const tile={padding:12,border:'1px solid #cbd5e1',borderRadius:9,background:'#f8fafc'};
  return <>
    <div style={tile}><div className="hint">Total trust (including held funds)</div><strong style={{fontSize:24,color:'#166534'}}>{ready?dollars(totalTrust(availableTrust,entries)):'—'}</strong></div>
    <div style={{...tile,borderColor:'#d8b4fe',background:'#faf5ff'}}><div className="hint">Held funds — not available for fees</div><strong style={{fontSize:24,color:'#7e22ce'}}>{ready?dollars(held):'—'}</strong>
      {!ready&&<div style={{fontSize:12,marginTop:4}} role="status">{store.status==='error'?'Held-funds balance unavailable.':'Loading held funds…'} <button type="button" onClick={store.refresh}>Retry</button></div>}
    </div>
  </>;
}

export default function MioHeldFunds({supabase,userId,matterId,store,onOpenFirm}) {
  const [draft,setDraft]=useState(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [unconfirmed,setUnconfirmed]=useState(false);
  const requestId=useRef('');
  const attemptedRecord=useRef(null);
  const saving=useRef(false);
  const entries=heldForMatter(store.entries,matterId);
  const deposits=openHeldDeposits(entries);
  const selected=deposits.find(row=>row.id===draft?.deposit_id);
  const ready=store.status==='ready';
  const start=kind=>{
    requestId.current=crypto.randomUUID();
    attemptedRecord.current=null;
    setDraft(initialDraft(kind));setError('');setNotice('');setUnconfirmed(false);
  };
  const change=(key,value)=>{if(!attemptedRecord.current)setDraft(current=>({...current,[key]:value}));};
  async function submit(event) {
    event.preventDefault();
    if(saving.current||!userId||!draft||(!ready&&!attemptedRecord.current))return;
    let record=attemptedRecord.current;
    try {record=record||makeHeldRecord({id:requestId.current,matterId,draft,entries});}
    catch(e){setError(errorText(e));return;}
    if(!attemptedRecord.current&&!window.confirm('Record '+dollars(record.amount_cents/100)+' as a held '+record.kind+'? This is an accounting record only and will not move money.'))return;
    attemptedRecord.current=record;
    saving.current=true;setBusy(true);setError('');
    try {
      // Do not use upsert: a retry must not mutate an existing ledger entry.
      // A stable request ID and readback protect against a lost HTTP response.
      let insertError;
      try { const response=await supabase.from(HELD_TABLE).insert(record);insertError=response.error; }
      catch(e){insertError=e;}
      const {data,error:readError}=await supabase.from(HELD_TABLE).select(fields).eq('id',record.id).eq('user_id',userId).maybeSingle();
      if(readError)throw readError;
      if(!data) {
        if(insertError&&['23505','23514','23503','42501','P0001','22000','22023'].includes(insertError.code)) {
          attemptedRecord.current=null;
          setUnconfirmed(false);
          await store.refresh();
          setError(insertError.code==='23505'?'A matching held transaction is already recorded. Review the ledger rather than entering it again.':errorText(insertError));return;
        }
        throw insertError||Error('The saved entry could not be confirmed.');
      }
      if(!sameHeldRecord(data,record))throw Error('The transaction identifier refers to a different record. Do not enter it again; review accounting.');
      attemptedRecord.current=null;
      setUnconfirmed(false);setDraft(null);
      const refreshed=await store.refresh();
      setNotice(refreshed?'Held transaction saved and verified.':'Held transaction saved and verified; refresh the accounting balance.');
    } catch(e) {
      setUnconfirmed(true);
      setError('Save could not be confirmed. Retry this same entry to check it safely. Do not enter a replacement transaction. '+errorText(e));
    } finally {saving.current=false;setBusy(false);}
  }
  const labelStyle={display:'grid',gap:4};
  const locked=busy||unconfirmed;
  return <section style={{border:'1px solid #d8b4fe',borderRadius:10,padding:12,marginTop:12,background:'#faf5ff'}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,flexWrap:'wrap'}}>
      <div><h3 style={{margin:0}}>{matterId===null?'Held funds — no matter assigned':'Held funds'}</h3><div className="hint">{matterId===null?'Record funds held by the firm without attaching them to a matter.':'Record client or third-party proceeds separately from fee retainers.'} These funds cannot be applied to invoices, ordinary transfers, or replenishment.</div></div>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="button" onClick={()=>start('receipt')} disabled={!ready||!!draft}>+ Record held receipt</button>
        <button type="button" onClick={()=>start('disbursement')} disabled={!ready||!!draft||!deposits.length}>Record held disbursement</button>
        <button type="button" onClick={store.refresh} disabled={busy}>Refresh held funds</button>
        {onOpenFirm&&<button type="button" onClick={onOpenFirm} disabled={!!draft||busy}>Firm-wide Held Funds</button>}
      </div>
    </div>
    {store.status==='error'&&<p role="alert" style={{color:'#991b1b'}}>Held funds cannot be verified: {store.error}. Recording is disabled until refreshed.</p>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert" style={{color:'#991b1b'}}>{error}</p>}
    {!!deposits.length&&<div style={{marginTop:8,overflowX:'auto'}}><strong>Open held receipts</strong><table style={{width:'100%',borderCollapse:'collapse'}}><thead><tr>{['Received','Payer / source','Reference','Purpose','Original','Remaining'].map(title=><th key={title} style={{textAlign:'left',padding:6,borderBottom:'1px solid #d8b4fe'}}>{title}</th>)}</tr></thead><tbody>{deposits.map(row=><tr key={row.id}><td>{row.transaction_date}</td><td>{row.payer_payee}</td><td>{row.reference}</td><td>{row.memo}</td><td>{dollars(Number(row.amount_cents)/100)}</td><td><strong>{dollars(Number(row.remaining_cents)/100)}</strong></td></tr>)}</tbody></table></div>}
    {draft&&<form onSubmit={submit} style={{display:'grid',gap:10,marginTop:12,background:'#fff',borderRadius:8,padding:12}}>
      <h4 style={{margin:0}}>{draft.kind==='receipt'?'Record held receipt':'Record held disbursement'}</h4>
      {draft.kind==='disbursement'&&<label style={labelStyle}>Original held receipt<select required value={draft.deposit_id} disabled={locked} onChange={e=>change('deposit_id',e.target.value)}><option value="">Choose receipt</option>{deposits.map(row=><option key={row.id} value={row.id}>{row.transaction_date} — {row.reference} — {dollars(Number(row.remaining_cents)/100)} remaining</option>)}</select></label>}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:10}}>
        <label style={labelStyle}>Actual transaction date<input required type="date" value={draft.date} disabled={locked} min={selected?.transaction_date} max={today()} onChange={e=>change('date',e.target.value)}/></label>
        <label style={labelStyle}>Amount<input required type="number" min=".01" step=".01" max={selected?Number(selected.remaining_cents)/100:undefined} value={draft.amount} disabled={locked} onChange={e=>change('amount',e.target.value)} /></label>
        <label style={labelStyle}>{draft.kind==='receipt'?'Payer / source':'Payee / recipient'}<input required maxLength={200} value={draft.payer_payee} disabled={locked} onChange={e=>change('payer_payee',e.target.value)}/></label>
        <label style={labelStyle}>Check / bank reference<input required maxLength={200} value={draft.reference} disabled={locked} onChange={e=>change('reference',e.target.value)}/></label>
      </div>
      <label style={labelStyle}>{draft.kind==='receipt'?'Purpose and ownership of funds (identify beneficiary)':'Purpose and authorization'}<textarea required maxLength={2000} rows={3} value={draft.memo} disabled={locked} onChange={e=>change('memo',e.target.value)} placeholder={draft.kind==='receipt'?'Example: Net proceeds from marital residence sale, held pending agreement or court order':'Basis for authorized disbursement; recipient and supporting record'}/></label>
      <label style={{display:'flex',gap:8,alignItems:'start'}}><input required type="checkbox" checked={draft.confirmed} disabled={locked} onChange={e=>change('confirmed',e.target.checked)}/><span>{draft.kind==='receipt'?'I verified the deposit against the bank record and confirmed it is not already included in Mio’s ordinary trust or opening balance.':'I verified the authorized disbursement occurred and was not already recorded in Mio.'} This records only the accounting entry.</span></label>
      <div style={{display:'flex',gap:8}}><button type="submit" className="btnPrimary" disabled={busy||(!ready&&!unconfirmed)}>{busy?'Saving and verifying…':unconfirmed?'Retry same entry':'Record held transaction'}</button><button type="button" disabled={locked} onClick={()=>{setDraft(null);setError('')}}>Cancel</button></div>
    </form>}
  </section>;
}

// Firm-level portfolio: no-matter entries have their own ledger and cannot
// appear in a matter's invoiceable trust. Assigned receipts remain visible in
// this overview for reconciliation, not editable here as unassigned transfers.
export function FirmHeldFunds({supabase,userId,store,matters=[]}) {
  const [filter,setFilter]=useState('all');
  const ready=store.status==='ready';
  const {unassigned,assigned,total}=heldPortfolio(store.entries);
  const matterNames=new Map(matters.map(matter=>[String(matter.id),[matter.name||matter.matter_name||'Matter',matter.cause_number].filter(Boolean).join(' — ')]));
  const receiptMap=new Map(store.entries.filter(row=>row.kind==='receipt').map(row=>[row.id,row]));
  const visible=store.entries.filter(row=>filter==='all'||(filter==='unassigned'?heldScope(row.matter_id)===null:heldScope(row.matter_id)!==null))
    .sort((a,b)=>heldDateKey(b).localeCompare(heldDateKey(a))||String(b.created_at).localeCompare(String(a.created_at))||String(b.id).localeCompare(String(a.id)));
  const tile={padding:14,border:'1px solid #d8b4fe',borderRadius:9,background:'#faf5ff'};
  const amount=value=>ready?dollars(value/100):'—';
  const cell={padding:'8px 10px',borderBottom:'1px solid #e2e8f0',verticalAlign:'top'};
  return <section className="card" style={{display:'grid',gap:14}}>
    <div><h2 style={{margin:'0 0 4px'}}>Held Funds — firm register</h2><div className="hint">Client and third-party trust proceeds, including deposits with no case assigned. Not fee-retainer balances.</div></div>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:10}}>
      <div style={tile}><div className="hint">All held funds</div><strong style={{fontSize:24,color:'#7e22ce'}}>{amount(total)}</strong></div>
      <div style={tile}><div className="hint">No matter assigned</div><strong style={{fontSize:24,color:'#7e22ce'}}>{amount(unassigned)}</strong></div>
      <div style={tile}><div className="hint">Associated with matters</div><strong style={{fontSize:24,color:'#7e22ce'}}>{amount(assigned)}</strong></div>
    </div>
    <MioHeldFunds key={String(userId)+':unassigned'} supabase={supabase} userId={userId} matterId={null} store={store}/>
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:10}}>
      <h3 style={{margin:0}}>Held-funds transaction register</h3>
      <label style={{display:'flex',alignItems:'center',gap:8}}>Show
        <select value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="all">All held funds</option><option value="unassigned">No matter assigned</option><option value="assigned">Associated with matters</option>
        </select>
      </label>
    </div>
    {!ready?<div role="status">{store.status==='error'?'Could not verify the held-funds register. Use Refresh held funds above.':'Loading held-funds register…'}</div>:
      <div style={{overflowX:'auto'}}><table style={{width:'100%',minWidth:850,borderCollapse:'collapse'}}>
        <thead><tr>{['Date','Matter','Payer / payee','Purpose','Reference','Funds in','Funds out','Receipt remaining'].map(label=><th key={label} style={{...cell,background:'#f8fafc',textAlign:['Funds in','Funds out','Receipt remaining'].includes(label)?'right':'left'}}>{label}</th>)}</tr></thead>
        <tbody>{visible.map(row=>{
          const receipt=row.kind==='receipt'?row:receiptMap.get(row.deposit_id);
          return <tr key={row.id}>
            <td style={cell}>{row.transaction_date}</td><td style={cell}>{row.matter_id?matterNames.get(String(row.matter_id))||String(row.matter_id):<strong>No matter assigned</strong>}</td>
            <td style={cell}>{row.payer_payee}</td><td style={{...cell,minWidth:180}}>{row.memo}</td>
            <td style={cell}>{row.reference}{row.kind==='disbursement'&&receipt&&<div className="hint">From receipt {receipt.transaction_date} / {receipt.reference}</div>}</td>
            <td style={{...cell,textAlign:'right',color:'#166534'}}>{row.kind==='receipt'?dollars(Number(row.amount_cents)/100):'—'}</td>
            <td style={{...cell,textAlign:'right',color:'#991b1b'}}>{row.kind==='disbursement'?dollars(Number(row.amount_cents)/100):'—'}</td>
            <td style={{...cell,textAlign:'right',fontWeight:700}}>{row.kind==='receipt'?dollars(Number(row.remaining_cents)/100):'—'}</td>
          </tr>;
        })}{!visible.length&&<tr><td colSpan={8} style={{...cell,textAlign:'center'}}>No held transactions in this view.</td></tr>}</tbody>
      </table></div>}
  </section>;
}

// This row is intentionally outside the array of selectable billing matters.
// It always represents the entire unassigned balance, regardless of filters.
export function BulkHeldUnassignedRow({ready,index,columns,onOpenHeld}) {
  if (!ready || !index.unassignedCents || !columns.some(column=>column.key==='trustPlusHeld')) return null;
  const label=<><strong>Held funds — no matter assigned</strong><div style={{fontSize:12,marginTop:4}}><button type="button" onClick={onOpenHeld}>Open Held Funds</button> · Not available for fees</div></>;
  const hasMatter=columns.some(column=>column.key==='matter');
  const cell={padding:9,borderBottom:'1px solid #ddd6fe',whiteSpace:'nowrap'};
  return <tr style={{background:'#faf5ff',color:'#6b21a8'}}>
    <td style={cell} title="Not eligible for bulk billing actions">{hasMatter?'—':label}</td>
    {columns.map(column=><td key={column.key} style={{...cell,textAlign:column.key==='matter'?'left':'right'}}>
      {column.key==='matter'?label:column.key==='trustPlusHeld'?<strong>{dollars(index.unassignedCents/100)}</strong>:column.key==='trust'?dollars(0):'—'}
    </td>)}
  </tr>;
}

// Shown beside the ordinary-trust reconciliation. Restricted funds are
// included only in these display totals, never in the payment engine.
export function BulkHeldTrustSummary({store,index,allOrdinaryCents,filteredRows,onOpenHeld}) {
  const summary=pooledHeldTrustSummary({allOrdinaryCents,filteredRows,index,ready:store.status==='ready'});
  const value=key=>summary?.[key] == null?'—':dollars(summary[key]/100);
  return <div style={{borderTop:'1px solid #bfdbfe',marginTop:9,paddingTop:9}}>
    <div style={{display:'flex',flexWrap:'wrap',gap:'8px 28px',alignItems:'baseline'}}>
      <strong>Pooled trust + held funds: {value('pooledCombinedCents')}</strong>
      <span>All matters (trust + held): {value('allMatterCombinedCents')}</span>
      <strong>Trust + held shown in table: {value('tableCombinedCents')}</strong>
      <span>Filtered matters (trust + held): {value('filteredCombinedCents')}</span>
      <span>Held funds on matters: {value('assignedCents')}</span>
      <span>Held funds without a matter: {value('unassignedCents')}</span>
      <button type="button" onClick={onOpenHeld}>Open Held Funds</button>
    </div>
    <div style={{fontSize:12,marginTop:5}}>Use pooled trust + held funds to compare this ledger to the bank. The Trust + Held Funds column totals filtered matters plus the separate unassigned held-funds row; matter filters never exclude that unassigned balance. Held funds are unavailable for fee payments.</div>
    {!summary&&<div role="status" style={{fontSize:12,color:'#92400e',marginTop:4}}>{store.status==='error'?'Held funds could not be verified.':'Loading held funds…'} <button type="button" onClick={store.refresh}>Refresh held funds</button></div>}
  </div>;
}
