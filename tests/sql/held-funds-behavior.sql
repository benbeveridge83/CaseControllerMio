set role authenticated;
set request.jwt.claim.sub = '20000000-0000-4000-8000-000000000001';
insert into public.mio_held_fund_entries(id,matter_id,kind,transaction_date,amount_cents,payer_payee,reference,memo)
values ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','receipt','2026-12-01',2600000,'Title company','sale','House-sale proceeds');
insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
values ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','disbursement','30000000-0000-4000-8000-000000000001','2026-12-02',600000,'Client','payment','Authorized payout');
-- Duplicate ids with ON CONFLICT do not fire the after-insert trigger.
insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
values ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','disbursement','30000000-0000-4000-8000-000000000001','2026-12-02',600000,'Client','payment','Authorized payout') on conflict do nothing;
do $$
begin
  if (select remaining_cents from public.mio_held_fund_entries where id='30000000-0000-4000-8000-000000000001')<>2000000 then raise exception 'wrong remaining balance'; end if;
  begin
    insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
    values ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','disbursement','30000000-0000-4000-8000-000000000001','2026-12-02',2000001,'Client','overdraw','Should reject');
    raise exception 'overdraw was accepted';
  exception when check_violation then null; end;
  begin
    insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
    values ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','disbursement','30000000-0000-4000-8000-000000000001','2026-12-02',100,'Client','wrong matter','Should reject');
    raise exception 'cross-matter disbursement accepted';
  exception when foreign_key_violation or check_violation then null; end;
  begin
    insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
    values ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','disbursement','30000000-0000-4000-8000-000000000001','2026-11-30',100,'Client','before','Should reject');
    raise exception 'predated payout accepted';
  exception when check_violation then null; end;
  begin
    insert into public.mio_held_fund_entries(id,matter_id,kind,transaction_date,amount_cents,payer_payee,reference,memo)
    values ('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','receipt','2026-12-01',2600000,'Title company','sale','Duplicate receipt');
    raise exception 'duplicate receipt accepted';
  exception when unique_violation then null; end;
  begin
    update public.mio_held_fund_entries set remaining_cents=99999 where id='30000000-0000-4000-8000-000000000001';
    raise exception 'direct balance mutation accepted';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.mio_held_fund_entries;
    raise exception 'direct deletion accepted';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.mio_held_fund_entries)<>2 then raise exception 'unexpected ledger records'; end if;
end $$;
set request.jwt.claim.sub = '20000000-0000-4000-8000-000000000002';
do $$
begin
  if (select count(*) from public.mio_held_fund_entries)<>0 then raise exception 'cross-user read accepted'; end if;
  begin
    insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
    values ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','disbursement','30000000-0000-4000-8000-000000000001','2026-12-03',100,'Client','cross-user','Should reject');
    raise exception 'cross-user payout accepted';
  exception when foreign_key_violation or check_violation then null; end;
end $$;
reset role;
set role anon;
do $$
begin
  begin
    perform count(*) from public.mio_held_fund_entries;
    raise exception 'anonymous read allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
