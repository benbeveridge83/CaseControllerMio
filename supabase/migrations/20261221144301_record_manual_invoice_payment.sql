-- Record an already-received payment without charging the client. The invoice,
-- audit event and (for a trust request) trust receipt are committed together.
create or replace function public.mio_record_manual_invoice_payment_v1(
  p_invoice_id uuid,
  p_receipt_id uuid,
  p_expected_paid numeric,
  p_amount numeric,
  p_method text,
  p_payment_date date,
  p_reference text default '',
  p_note text default '',
  p_existing_trust_id text default ''
) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  inv public.mio_invoices%rowtype;
  ev public.mio_invoice_events%rowtype;
  ledger jsonb;
  receipt jsonb;
  ledger_id text;
  next_paid numeric;
  account_name text;
  method_name text;
  payment_at timestamptz;
begin
  if uid is null then raise exception 'Sign in before recording a payment'; end if;
  if p_receipt_id is null or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity')
    or p_amount <= 0 or p_amount <> round(p_amount,2) then
    raise exception 'Enter a positive payment amount in dollars and cents';
  end if;
  if p_method is null or p_method not in ('cash','check','bank_deposit','bank_transfer','other') then
    raise exception 'Choose a valid payment method';
  end if;
  if p_payment_date is null or p_payment_date > (now() at time zone 'America/Chicago')::date then
    raise exception 'Enter the actual payment date (not a future date)';
  end if;
  if length(coalesce(p_reference,'')) > 500 or length(coalesce(p_note,'')) > 2000 then
    raise exception 'Payment reference or note is too long';
  end if;
  select * into inv from public.mio_invoices where id=p_invoice_id and user_id=uid for update;
  if not found then raise exception 'Invoice not found'; end if;
  account_name := case when inv.invoice_type='trust_request' then 'trust' else 'operating' end;
  -- The UUID stays the same on retries, including a retry after a lost response.
  select * into ev from public.mio_invoice_events where id=p_receipt_id and user_id=uid;
  if found then
    if ev.invoice_id<>inv.id or ev.event_type<>'outside_payment_recorded'
      or ev.details->>'source'<>'mio_manual_invoice_payment_v1'
      or ev.amount is distinct from p_amount
      or ev.details->>'payment_method' is distinct from p_method
      or ev.details->>'payment_date' is distinct from p_payment_date::text
      or ev.details->>'reference' is distinct from coalesce(p_reference,'')
      or ev.details->>'note' is distinct from coalesce(p_note,'')
      or coalesce(ev.details->>'existing_trust_id','') <> coalesce(p_existing_trust_id,'') then
      raise exception 'This payment receipt ID is already in use';
    end if;
    if account_name='trust' then
      select coalesce(json_value,raw_value::jsonb,'[]'::jsonb) into ledger
        from public.case_mio_user_state where user_id=uid and key='caseMioTrustTransactions';
    end if;
    return jsonb_build_object('invoice',to_jsonb(inv),'event',to_jsonb(ev),'trust_rows',ledger,'already_recorded',true);
  end if;
  if inv.status <> 'outstanding' then raise exception 'Only an approved outstanding invoice can receive a payment'; end if;
  if p_expected_paid is null or inv.amount_paid <> p_expected_paid then
    raise exception 'Invoice payments changed. Close and reopen the invoice before recording a payment';
  end if;
  if p_amount > round(inv.total-inv.amount_paid,2) then raise exception 'Payment exceeds the remaining invoice balance'; end if;
  next_paid := round(inv.amount_paid+p_amount,2);
  payment_at := (p_payment_date + time '12:00') at time zone 'America/Chicago';
  method_name := case p_method when 'cash' then 'Cash' when 'check' then 'Check'
    when 'bank_deposit' then 'Bank deposit' when 'bank_transfer' then 'Bank transfer / ACH' else 'Other' end;
  if account_name='trust' then
    -- Serialize ledger writes for this user. A receipt may be linked to an
    -- existing manually entered deposit rather than adding the deposit twice.
    select coalesce(json_value,raw_value::jsonb,'[]'::jsonb) into ledger
      from public.case_mio_user_state where user_id=uid and key='caseMioTrustTransactions' for update;
    if not found then
      ledger := '[]'::jsonb;
      insert into public.case_mio_user_state(user_id,key,json_value,raw_value,origin)
        values(uid,'caseMioTrustTransactions',ledger,ledger::text,'Mio manual invoice payment');
    end if;
    if jsonb_typeof(ledger) <> 'array' then raise exception 'Trust ledger could not be verified'; end if;
    if coalesce(p_existing_trust_id,'')<>'' then
      select value into receipt from jsonb_array_elements(ledger)
      where value->>'id'=p_existing_trust_id
        and value->>'matter_id'=inv.matter_id and value->>'direction'='in'
        and value->>'source'='Mio manual trust entry'
        and coalesce(value->>'invoice_id','')='' and coalesce(value->>'lawpay_transaction_id','')=''
        and (value->>'amount')::numeric=p_amount and value->>'date'=p_payment_date::text
        and value->>'transaction_type'=case when p_method in ('cash','check') then p_method else 'adjustment' end;
      if receipt is null then raise exception 'The selected trust receipt does not match the amount, date, method, or matter'; end if;
      if exists(select 1 from public.mio_invoice_events where user_id=uid
        and event_type='outside_payment_recorded' and details->>'ledger_record_id'=p_existing_trust_id) then
        raise exception 'This trust receipt already pays an invoice';
      end if;
      ledger_id := p_existing_trust_id;
    else
      -- A matching existing deposit requires explicit linking to avoid double counting.
      if exists(select 1 from jsonb_array_elements(ledger) r(value)
        where r.value->>'matter_id'=inv.matter_id and r.value->>'direction'='in'
          and r.value->>'source'='Mio manual trust entry' and coalesce(r.value->>'invoice_id','')=''
          and (r.value->>'amount')::numeric=p_amount and r.value->>'date'=p_payment_date::text
          and not exists(select 1 from public.mio_invoice_events e where e.user_id=uid
            and e.event_type='outside_payment_recorded' and e.details->>'ledger_record_id'=r.value->>'id')) then
        raise exception 'A matching trust deposit exists. Link that receipt, or review the ledger before recording this payment';
      end if;
      ledger_id := p_receipt_id::text;
      receipt := jsonb_build_object('id',ledger_id,'matter_id',inv.matter_id,'client_id',coalesce(inv.client_id,''),
        'date',p_payment_date::text,'direction','in','transaction_type',case when p_method in ('cash','check') then p_method else 'adjustment' end,
        'amount',p_amount,'payer_payee',inv.client_name,'reference',inv.invoice_number,
        'memo',concat(method_name,' payment received for ',inv.invoice_number,
          case when coalesce(p_reference,'')<>'' then ' — reference: '||p_reference else '' end,
          case when coalesce(p_note,'')<>'' then ' — '||p_note else '' end),
        'invoice_id',inv.id::text,'manual_payment_id',p_receipt_id::text,
        'source','Mio manual invoice payment','created_at',payment_at);
      ledger := jsonb_build_array(receipt)||ledger;
      update public.case_mio_user_state set json_value=ledger,raw_value=ledger::text,
        origin='Mio manual invoice payment',updated_at=now()
        where user_id=uid and key='caseMioTrustTransactions';
    end if;
  elsif coalesce(p_existing_trust_id,'')<>'' then
    raise exception 'An operating receipt cannot be linked to a trust deposit';
  end if;
  update public.mio_invoices set amount_paid=next_paid,balance=round(total-next_paid,2),
    status=case when round(total-next_paid,2)=0 then 'paid' else 'outstanding' end,
    updated_at=now() where id=inv.id and user_id=uid returning * into inv;
  insert into public.mio_invoice_events(id,invoice_id,user_id,event_type,amount,details,occurred_at)
    values(p_receipt_id,inv.id,uid,'outside_payment_recorded',p_amount,
      jsonb_build_object('source','mio_manual_invoice_payment_v1','payment_method',p_method,
        'payment_date',p_payment_date::text,'receiving_account',account_name,'reference',coalesce(p_reference,''),
        'note',coalesce(p_note,''),'recorded_at',now(),'existing_trust_id',coalesce(p_existing_trust_id,''),
        'ledger_record_id',ledger_id,'ledger_record',receipt,'amount_paid',next_paid),payment_at)
    returning * into ev;
  return jsonb_build_object('invoice',to_jsonb(inv),'event',to_jsonb(ev),'trust_rows',ledger,'already_recorded',false);
end $$;

revoke all on function public.mio_record_manual_invoice_payment_v1(uuid,uuid,numeric,numeric,text,date,text,text,text) from public, anon;
grant execute on function public.mio_record_manual_invoice_payment_v1(uuid,uuid,numeric,numeric,text,date,text,text,text) to authenticated;

-- Existing cloud-state writers must not erase a recorded, linked trust receipt.
create or replace function public.mio_preserve_manual_invoice_receipt_v1()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare receipt jsonb; merged jsonb;
begin
  if new.key<>'caseMioTrustTransactions' then return new; end if;
  merged:=coalesce(new.json_value,new.raw_value::jsonb,'[]'::jsonb);
  for receipt in select details->'ledger_record' from public.mio_invoice_events
    where user_id=new.user_id and event_type='outside_payment_recorded'
      and details->>'source'='mio_manual_invoice_payment_v1'
      and jsonb_typeof(details->'ledger_record')='object'
  loop
    if not exists(select 1 from jsonb_array_elements(merged) r(value) where r.value=receipt) then
      raise exception 'Cannot remove a recorded invoice trust receipt; refresh the ledger before saving';
    end if;
  end loop;
  return new;
end $$;

create or replace trigger mio_manual_invoice_receipt_guard_v1 before insert or update on public.case_mio_user_state
  for each row execute function public.mio_preserve_manual_invoice_receipt_v1();

-- Paid manual receipts cannot be voided or erased by a stale invoice editor.
create or replace function public.mio_preserve_manual_invoice_paid_v1()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare manual_paid numeric;
begin
  select coalesce(sum(amount),0) into manual_paid from public.mio_invoice_events
    where user_id=new.user_id and invoice_id=new.id and event_type='outside_payment_recorded'
      and details->>'source'='mio_manual_invoice_payment_v1';
  if manual_paid>0 and (new.amount_paid<manual_paid or new.status in ('draft','void')) then
    raise exception 'Cannot erase an already recorded manual invoice payment';
  end if;
  return new;
end $$;

create or replace trigger mio_manual_invoice_paid_guard_v1 before update on public.mio_invoices
  for each row execute function public.mio_preserve_manual_invoice_paid_v1();
