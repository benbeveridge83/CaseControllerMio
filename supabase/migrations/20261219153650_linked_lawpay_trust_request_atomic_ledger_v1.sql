-- Automatically record an evidence-linked LawPay trust request in the canonical
-- trust ledger, using the existing guarded/idempotent classification RPC.
-- This is accounting only; no provider charge, refund or bank transfer.
create or replace function public.mio_record_linked_lawpay_trust_v1(p_transaction_id text, p_invoice_id uuid)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  tx public.lawpay_transactions%rowtype;
  req public.lawpay_payment_requests%rowtype;
  inv public.mio_invoices%rowtype;
  account public.mio_lawpay_accounts%rowtype;
  manual jsonb;
  cutover_text text;
  cutover date;
  outcome jsonb;
begin
  select * into tx from public.lawpay_transactions where gateway_transaction_id=p_transaction_id for update;
  select * into inv from public.mio_invoices where id=p_invoice_id;
  if inv.id is null or inv.invoice_type is distinct from 'trust_request' then
    return jsonb_build_object('status','not_applicable');
  end if;
  if tx.id is null or upper(coalesce(tx.transaction_type,''))<>'CHARGE'
     or upper(coalesce(tx.status,'')) not in ('COMPLETED','COMPLETE','SETTLED','SUCCEEDED','SUCCESS','PAID','CAPTURED')
     or tx.currency is distinct from 'USD' or coalesce(tx.amount_cents,0)<=0
     or coalesce(tx.amount_refunded_cents,0)<>0 or tx.occurred_at is null then
    return jsonb_build_object('status','review','reason','Not an eligible unrefunded completed USD trust charge');
  end if;
  select * into req from public.lawpay_payment_requests where id::text=tx.raw->>'mio_payment_request_id';
  if req.id is null or coalesce(inv.payment_request_id,'')<>req.id::text
     or coalesce(inv.matter_id,'')='' or req.matter_id is distinct from inv.matter_id
     or req.invoice_number is distinct from inv.invoice_number
     or coalesce(req.account_key,'') not in ('trust','echeck_trust','clientcredit_trust')
     or (coalesce(tx.raw->>'mio_matter_id','')<>'' and tx.raw->>'mio_matter_id'<>inv.matter_id)
     or (coalesce(req.client_id,'')<>'' and coalesce(inv.client_id,'')<>'' and req.client_id<>inv.client_id)
     or inv.status in ('void','draft') then
    return jsonb_build_object('status','review','reason','Immutable trust request, invoice and matter linkage required');
  end if;
  if (select count(*) from public.mio_invoice_events where provider_event_id=p_transaction_id and event_type='lawpay_payment_recorded')<>1
     or not exists (select 1 from public.mio_invoice_events e where e.provider_event_id=p_transaction_id
        and e.invoice_id=inv.id and e.event_type='lawpay_payment_recorded'
        and e.amount=tx.amount_cents/100.0 and e.details->>'source'='atomic_lawpay_v314'
        and e.details->>'payment_request_id'=req.id::text) then
    return jsonb_build_object('status','review','reason','Exact invoice payment event missing or ambiguous');
  end if;
  select * into account from public.mio_lawpay_accounts where provider_account_id=tx.account_id
    and verified_at is not null and is_active and bank_role='trust'
    and account_key in ('trust','echeck_trust','clientcredit_trust');
  if account.provider_account_id is null or coalesce(tx.account_key,'') not in ('','trust','echeck_trust','clientcredit_trust') then
    return jsonb_build_object('status','review','reason','Verified provider trust account required');
  end if;
  select nullif(trim(both '"' from coalesce(raw_value,'')),'') into cutover_text from public.case_mio_user_state
    where user_id=inv.user_id and key='caseMioBillingCutoverDate';
  begin
    cutover:=cutover_text::date;
  exception when invalid_datetime_format or datetime_field_overflow then
    return jsonb_build_object('status','review','reason','Billing cutover date is invalid');
  end;
  if cutover is null then return jsonb_build_object('status','review','reason','Billing cutover date unavailable'); end if;
  if tx.occurred_at::date<=cutover then return jsonb_build_object('status','historical','reason','At or before finance opening date'); end if;
  select json_value into manual from public.case_mio_user_state where user_id=inv.user_id and key='caseMioTrustTransactions' for share;
  if manual is null or jsonb_typeof(manual)<>'array' then
    return jsonb_build_object('status','review','reason','Existing trust ledger unavailable');
  end if;
  -- Never duplicate or replace an existing canonical or manual posting. A conflict
  -- or existing human decision is for review, not an automatic correction.
  if exists (select 1 from public.mio_lawpay_ledger_entries e where e.identity=p_transaction_id) then
    if exists (select 1 from public.mio_lawpay_ledger_entries e where e.identity=p_transaction_id and e.entry_kind='trust_deposit'
          and e.direction='in' and e.matter_id=inv.matter_id and e.amount_cents=tx.amount_cents and e.currency='USD')
       and not exists (select 1 from jsonb_array_elements(manual) x where x->>'lawpay_transaction_id'=p_transaction_id) then
      return jsonb_build_object('status','already_recorded');
    end if;
    return jsonb_build_object('status','review','reason','Existing provider ledger entry requires review');
  end if;
  if exists (select 1 from jsonb_array_elements(manual) x where x->>'lawpay_transaction_id'=p_transaction_id) then
    if (select count(*) from jsonb_array_elements(manual) x where x->>'lawpay_transaction_id'=p_transaction_id)=1
       and exists (select 1 from jsonb_array_elements(manual) x where x->>'lawpay_transaction_id'=p_transaction_id
         and x->>'matter_id'=inv.matter_id and x->>'direction'='in'
         and case when x->>'amount' ~ '^[0-9]+(\.[0-9]+)?$' then (x->>'amount')::numeric=tx.amount_cents/100.0 else false end) then
      return jsonb_build_object('status','already_recorded_manual');
    end if;
    return jsonb_build_object('status','review','reason','Existing manual transaction ID has conflicting evidence');
  end if;
  if exists(select 1 from public.mio_lawpay_classifications c where c.gateway_transaction_id=p_transaction_id or c.identity=p_transaction_id)
     or exists(select 1 from jsonb_array_elements(manual) x where x->>'matter_id'=inv.matter_id and x->>'direction'='in'
       and substring(coalesce(x->>'date',x->>'occurred_at',x->>'created_at',''),1,10)=tx.occurred_at::date::text
       and case when x->>'amount' ~ '^[0-9]+(\.[0-9]+)?$' then (x->>'amount')::numeric=tx.amount_cents/100.0 else false end) then
    return jsonb_build_object('status','review','reason','Existing classification or possible legacy deposit requires review');
  end if;
  outcome:=public.mio_post_lawpay_classification_v323(jsonb_build_object(
    'gateway_transaction_id',p_transaction_id,'ownership','matter','matter_id',inv.matter_id,
    'category','trust_deposit','actual_account_key',account.account_key,'account_source','reported_by_lawpay',
    'direction','in','account_evidence','Verified provider account registry and exact invoice event; request '||req.id::text||'; invoice '||inv.invoice_number,
    'account_explanation','Provider account and immutable trust request linkage verified by Mio.',
    'explanation','Automatic reconciliation of linked LawPay trust request: ledger deposit only; invoice already reconciled.'),
    'Mio automatic linked trust reconciliation v1');
  return outcome;
end $$;
revoke all on function public.mio_record_linked_lawpay_trust_v1(text,uuid) from public, anon, authenticated, service_role;
comment on function public.mio_record_linked_lawpay_trust_v1(text,uuid) is 'Internal accounting-only helper, called by existing service-only invoice reconciliation. Posts only exact, verified, post-cutover trust request deposits and never overwrites an existing financial decision.';

-- Preserve the existing invoice/request reconciliation and append the ledger check on every replay.
CREATE OR REPLACE FUNCTION public.mio_reconcile_lawpay_transaction_v314(p_transaction_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  tx public.lawpay_transactions%rowtype;
  req public.lawpay_payment_requests%rowtype;
  inv public.mio_invoices%rowtype;
  prior public.mio_invoice_events%rowtype;
  invoice_no text;
  prior_count integer;
  matched_count integer;
  net_amount numeric;
  change_amount numeric;
  next_paid numeric;
  received bigint;
  amounts jsonb;
  ids jsonb;
  paid_date timestamptz;
begin
  select * into tx from public.lawpay_transactions where gateway_transaction_id=p_transaction_id for update;
  if not found then raise exception 'Provider transaction not found'; end if;
  if upper(tx.transaction_type) <> 'CHARGE' then
    return jsonb_build_object('status','review','reason','Refund/reversal retained for review; never double-applied alongside a refunded charge');
  end if;
  if upper(tx.status) not in ('COMPLETED','COMPLETE','SETTLED','SUCCEEDED','SUCCESS','PAID','CAPTURED') then
    return jsonb_build_object('status','pending_or_unsuccessful');
  end if;
  if upper(coalesce(tx.currency,'USD')) <> 'USD' then return jsonb_build_object('status','review','reason','Unsupported currency'); end if;
  invoice_no := upper(coalesce(nullif(tx.raw->>'mio_invoice_number',''),nullif(tx.raw->>'invoice_number',''),substring(tx.reference from '(?i)(MIO-[0-9]{4}-[0-9]+)')));
  select * into req from public.lawpay_payment_requests where id::text=tx.raw->>'mio_payment_request_id' for update;
  if req.id is not null then
    invoice_no := coalesce(upper(nullif(req.invoice_number,'')),invoice_no);
    select coalesce(sum(greatest(0,coalesce(t.amount_cents,0)-coalesce(t.amount_refunded_cents,0))),0),
      coalesce(jsonb_object_agg(t.gateway_transaction_id,greatest(0,coalesce(t.amount_cents,0)-coalesce(t.amount_refunded_cents,0))),'{}'::jsonb),
      coalesce(jsonb_agg(t.gateway_transaction_id),'[]'::jsonb),max(t.occurred_at)
      into received,amounts,ids,paid_date
      from public.lawpay_transactions t
      where t.raw->>'mio_payment_request_id'=req.id::text and upper(t.transaction_type)='CHARGE'
      and upper(t.status) in ('COMPLETED','COMPLETE','SETTLED','SUCCEEDED','SUCCESS','PAID','CAPTURED');
    update public.lawpay_payment_requests set
      status=case when received>=amount_cents then 'paid' when received>0 then 'partial' else 'created' end,
      paid_at=paid_date,gateway_transaction_id=p_transaction_id,
      raw=coalesce(raw,'{}'::jsonb)||jsonb_build_object('received_amount_cents',received,'transaction_amounts',amounts,'transaction_ids',ids,'latest_transaction',tx.raw)
      where id=req.id;
  end if;
  if coalesce(invoice_no,'')='' then return jsonb_build_object('status','unlinked'); end if;
  select count(*) into matched_count from public.mio_invoices where upper(invoice_number)=invoice_no;
  if matched_count<>1 then return jsonb_build_object('status','review','reason','Missing or ambiguous invoice reference','invoice_number',invoice_no); end if;
  select * into inv from public.mio_invoices where upper(invoice_number)=invoice_no for update;
  if req.id is not null and coalesce(req.matter_id,'')<>coalesce(inv.matter_id,'') then
    return jsonb_build_object('status','review','reason','Matter mismatch');
  end if;
  if inv.status in ('void','draft') then return jsonb_build_object('status','review','reason','Invoice requires approval or is void'); end if;
  select count(*) into prior_count from public.mio_invoice_events where invoice_id=inv.id and event_type='lawpay_payment_recorded' and provider_event_id=p_transaction_id;
  if prior_count>1 then return jsonb_build_object('status','review','reason','Duplicate payment events require review'); end if;
  select * into prior from public.mio_invoice_events where invoice_id=inv.id and event_type='lawpay_payment_recorded' and provider_event_id=p_transaction_id;
  net_amount := greatest(0,coalesce(tx.amount_cents,0)-coalesce(tx.amount_refunded_cents,0))/100.0;
  change_amount := net_amount-coalesce(prior.amount,0);
  next_paid := round(coalesce(inv.amount_paid,0)+change_amount,2);
  if next_paid < -0.005 or next_paid > inv.total+0.005 then
    return jsonb_build_object('status','review','reason','Payment exceeds invoice balance or reversal needs reconciliation','invoice_number',invoice_no);
  end if;
  if abs(change_amount)>0.0001 then
    update public.mio_invoices set amount_paid=greatest(0,next_paid),balance=greatest(0,total-next_paid),
      status=case when total-next_paid<=0.005 then 'paid' else 'outstanding' end,
      payment_request_id=coalesce(req.id::text,payment_request_id),updated_at=now() where id=inv.id;
  end if;
  if prior.id is null then
    insert into public.mio_invoice_events(invoice_id,user_id,event_type,amount,provider_event_id,details,occurred_at)
    values(inv.id,inv.user_id,'lawpay_payment_recorded',net_amount,p_transaction_id,
      jsonb_build_object('payment_request_id',req.id,'gateway_transaction_id',p_transaction_id,'status',tx.status,'amount',net_amount,'source','atomic_lawpay_v314'),tx.occurred_at);
  elsif prior.amount is distinct from net_amount then
    update public.mio_invoice_events set amount=net_amount,details=coalesce(details,'{}'::jsonb)||jsonb_build_object('amount',net_amount,'status',tx.status,'reconciled_at',now(),'source','atomic_lawpay_v314') where id=prior.id;
  end if;
  return jsonb_build_object('status','posted','invoice_number',invoice_no,'net_amount',net_amount,'change_amount',change_amount,
    'trust_ledger',public.mio_record_linked_lawpay_trust_v1(p_transaction_id,inv.id));
end $function$
;
revoke all on function public.mio_reconcile_lawpay_transaction_v314(text) from public, anon, authenticated;
grant execute on function public.mio_reconcile_lawpay_transaction_v314(text) to service_role;
