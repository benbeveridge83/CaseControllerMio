import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HELD_TABLE, heldBalanceCents, heldForMatter, openHeldDeposits, makeHeldRecord, sameHeldRecord, totalTrust } from './mioHeldFunds.js';

const dollars = value => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(value);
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

export default function MioHeldFunds({supabase,userId,matterId,store}) {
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
      <div><h3 style={{margin:0}}>Held funds</h3><div className="hint">Record client or third-party proceeds separately from fee retainers. These funds cannot be applied to invoices, ordinary transfers, or replenishment.</div></div>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="button" onClick={()=>start('receipt')} disabled={!ready||!!draft}>+ Record held receipt</button>
        <button type="button" onClick={()=>start('disbursement')} disabled={!ready||!!draft||!deposits.length}>Record held disbursement</button>
        <button type="button" onClick={store.refresh} disabled={busy}>Refresh held funds</button>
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
      <label style={labelStyle}>{draft.kind==='receipt'?'Purpose and ownership of funds':'Purpose and authorization'}<textarea required maxLength={2000} rows={3} value={draft.memo} disabled={locked} onChange={e=>change('memo',e.target.value)} placeholder={draft.kind==='receipt'?'Example: Net proceeds from marital residence sale, held pending agreement or court order':'Basis for authorized disbursement; recipient and supporting record'}/></label>
      <label style={{display:'flex',gap:8,alignItems:'start'}}><input required type="checkbox" checked={draft.confirmed} disabled={locked} onChange={e=>change('confirmed',e.target.checked)}/><span>{draft.kind==='receipt'?'I verified the deposit against the bank record and confirmed it is not already included in Mio’s ordinary trust or opening balance.':'I verified the authorized disbursement occurred and was not already recorded in Mio.'} This records only the accounting entry.</span></label>
      <div style={{display:'flex',gap:8}}><button type="submit" className="btnPrimary" disabled={busy||(!ready&&!unconfirmed)}>{busy?'Saving and verifying…':unconfirmed?'Retry same entry':'Record held transaction'}</button><button type="button" disabled={locked} onClick={()=>{setDraft(null);setError('')}}>Cancel</button></div>
    </form>}
  </section>;
}
