-- Requires an existing finance-owner fixture with an opening date and manual trust ledger.
-- Never commit these synthetic financial rows; explicit rollback is part of this test.
begin;
-- Run in an isolated database or inside an explicit transaction rolled back at the end.
do $test$
declare
  owner_id uuid;
  mapping_id text:='mio-test-verified-'||gen_random_uuid()::text;
  unverified_id text:='mio-test-unverified-'||gen_random_uuid()::text;
  prefix text:='mio-test-trust-'||gen_random_uuid()::text;
  req_id uuid;
  inv_id uuid;
  invoice_no text;
  test_matter text;
  tx_id text;
  status_name text;
  invoice_kind text;
  account_id text;
  date_value timestamptz;
  refund_cents bigint;
  raw_row jsonb;
  result jsonb;
  case_no int;
  manual_before jsonb;
  cutover date;
  expected text;
begin
  -- An existing finance owner supplies schema-valid FK and finance opening records.
  -- All synthetic rows and any temporary state change are rolled back.
  select s.user_id,trim(both '"' from s.raw_value)::date into strict owner_id,cutover
    from public.case_mio_user_state s
    where s.key='caseMioBillingCutoverDate' and exists(select 1 from public.case_mio_user_state m where m.user_id=s.user_id and m.key='caseMioTrustTransactions' and jsonb_typeof(m.json_value)='array') limit 1;
  select json_value into strict manual_before from public.case_mio_user_state where user_id=owner_id and key='caseMioTrustTransactions';
  insert into public.mio_lawpay_accounts(provider_account_id,account_key,bank_role,is_active,verified_at,verified_by)
    values(mapping_id,'trust','trust',true,now(),'synthetic test'),(unverified_id,'trust','trust',true,null,'synthetic test');
  for case_no in 1..9 loop
    req_id:=gen_random_uuid();inv_id:=gen_random_uuid();test_matter:=prefix||'-matter-'||case_no;tx_id:=prefix||'-charge-'||case_no;
    invoice_no:='MIO-2026-'||(980100000+case_no)::text;
    -- Each scenario is separate. The verified account is synthetic, never a provider call.
    status_name:=case when case_no=4 then 'AUTHORIZED' else 'COMPLETED' end;
    invoice_kind:=case when case_no=6 then 'services' else 'trust_request' end;
    account_id:=case when case_no=3 then unverified_id else mapping_id end;
    date_value:=case when case_no=5 then cutover::timestamptz else (cutover+2)::timestamptz end;
    refund_cents:=case when case_no=7 then 100 else 0 end;
    insert into public.lawpay_payment_requests(id,created_by,matter_id,account_key,amount_cents,invoice_number,payment_url,status,raw)
      values(req_id,owner_id,test_matter,'trust',10000,invoice_no,'https://example.invalid/synthetic-test','created','{}');
    insert into public.mio_invoices(id,user_id,invoice_number,invoice_type,matter_id,subtotal,total,amount_paid,balance,status,payment_request_id)
      values(inv_id,owner_id,invoice_no,invoice_kind,test_matter,100,100,0,100,'outstanding',req_id::text);
    if case_no in (2,8) then
      update public.case_mio_user_state set json_value=manual_before||jsonb_build_array(jsonb_build_object(
        'id',prefix||'-manual-'||case_no,'matter_id',test_matter,'date',date_value::date::text,'direction','in','amount',100,
        'lawpay_transaction_id',case when case_no=2 then tx_id else '' end))
        where user_id=owner_id and key='caseMioTrustTransactions';
    end if;
    raw_row:=jsonb_build_object('gateway_transaction_id',tx_id,'occurred_at',date_value,'modified_at',date_value,
      'transaction_type','CHARGE','status',status_name,'account_id',account_id,'account_key','trust','amount_cents',10000,
      'amount_refunded_cents',refund_cents,'currency','USD','reference',invoice_no,'raw',jsonb_build_object(
      'mio_payment_request_id',req_id::text,'mio_invoice_number',invoice_no,'mio_matter_id',case when case_no=9 then prefix||'-wrong' else test_matter end));
    result:=public.mio_store_lawpay_transaction_v314(raw_row);
    expected:=case case_no when 1 then 'posted' when 2 then 'already_recorded_manual' when 3 then 'review' when 5 then 'historical' when 6 then 'not_applicable' else 'review' end;
    if case_no=4 then
      if result->>'status'<>'pending_or_unsuccessful' then raise exception 'pending test failed: %',result; end if;
    else
      if result->'trust_ledger'->>'status' is distinct from expected then raise exception 'scenario % expected %, got %',case_no,expected,result; end if;
    end if;
    if case_no=1 then
      if (select count(*) from public.mio_lawpay_ledger_entries where identity=tx_id and entry_kind='trust_deposit' and direction='in' and amount_cents=10000 and matter_id=test_matter)<>1 then raise exception 'expected exactly one canonical trust entry'; end if;
      result:=public.mio_store_lawpay_transaction_v314(raw_row);
      if result->'trust_ledger'->>'status'<>'already_recorded' or (result->>'change_amount')::numeric<>0 then raise exception 'replay did not preserve original deposit and invoice: %',result; end if;
      if (select count(*) from public.mio_lawpay_ledger_entries where identity=tx_id)<>1 or (select count(*) from public.mio_invoice_events where provider_event_id=tx_id)<>1 or (select amount_paid from public.mio_invoices where id=inv_id)<>100 then raise exception 'replay double counted'; end if;
    else
      if exists(select 1 from public.mio_lawpay_ledger_entries where identity=tx_id) then raise exception 'ineligible scenario % posted trust',case_no; end if;
    end if;
    if case_no in (2,8) then update public.case_mio_user_state set json_value=manual_before where user_id=owner_id and key='caseMioTrustTransactions'; end if;
  end loop;
  if has_function_privilege('anon','public.mio_record_linked_lawpay_trust_v1(text,uuid)','execute') or has_function_privilege('authenticated','public.mio_record_linked_lawpay_trust_v1(text,uuid)','execute')
      or has_function_privilege('service_role','public.mio_record_linked_lawpay_trust_v1(text,uuid)','execute')
      or has_function_privilege('authenticated','public.mio_reconcile_lawpay_transaction_v314(text)','execute')
      or not has_function_privilege('service_role','public.mio_reconcile_lawpay_transaction_v314(text)','execute') then
    raise exception 'unexpected function grants';
  end if;
end $test$;

rollback;
select 'Linked trust reconciliation: nine scenarios and idempotent replay passed' as result;
