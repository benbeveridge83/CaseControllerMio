-- Run after the first held-funds migration, behavior tests, and race test.
-- Migration must preserve the existing linked receipt's balance.
set role authenticated;
set request.jwt.claim.sub = '20000000-0000-4000-8000-000000000001';
do $$
begin
 if (select remaining_cents from public.mio_held_fund_entries where id='30000000-0000-4000-8000-000000000001')<>500000 then
  raise exception 'existing linked receipt changed by migration';
 end if;
end $$;
insert into public.mio_held_fund_entries(id,matter_id,kind,transaction_date,amount_cents,payer_payee,reference,memo)
values ('40000000-0000-4000-8000-000000000001',null,'receipt','2026-12-01',500000,'Payer','unassigned-bank-1','Proceeds held for named beneficiary');
insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
values ('40000000-0000-4000-8000-000000000002',null,'disbursement','40000000-0000-4000-8000-000000000001','2026-12-02',100000,'Beneficiary','unassigned-check-1','Authorized payout');
do $$
begin
 if (select remaining_cents from public.mio_held_fund_entries where id='40000000-0000-4000-8000-000000000001')<>400000 then raise exception 'incorrect unassigned balance';end if;
 begin
   insert into public.mio_held_fund_entries(id,matter_id,kind,transaction_date,amount_cents,payer_payee,reference,memo)
   values ('40000000-0000-4000-8000-000000000003',null,'receipt','2026-12-01',500000,'Payer','unassigned-bank-1','Duplicate');
   raise exception 'duplicate unassigned receipt accepted';
 exception when unique_violation then null;end;
 begin
   insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
   values ('40000000-0000-4000-8000-000000000003',null,'disbursement','40000000-0000-4000-8000-000000000001','2026-12-03',400001,'Beneficiary','overdraw','Reject');
   raise exception 'unassigned overdraw accepted';
 exception when check_violation then null;end;
 begin
   insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
   values ('40000000-0000-4000-8000-000000000003',null,'disbursement','30000000-0000-4000-8000-000000000001','2026-12-03',100,'Beneficiary','unassigned-from-matter','Reject');
   raise exception 'unassigned payout from matter receipt accepted';
 exception when check_violation or foreign_key_violation then null;end;
 begin
   insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
   values ('40000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','disbursement','40000000-0000-4000-8000-000000000001','2026-12-03',100,'Beneficiary','matter-from-unassigned','Reject');
   raise exception 'matter payout from unassigned receipt accepted';
 exception when check_violation or foreign_key_violation then null;end;
 begin
   update public.mio_held_fund_entries set matter_id='10000000-0000-4000-8000-000000000001' where id='40000000-0000-4000-8000-000000000001';
   raise exception 'direct reclassification accepted';
 exception when insufficient_privilege then null;end;
 begin
   insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
   values ('40000000-0000-4000-8000-000000000003',null,'disbursement','40000000-0000-4000-8000-000000000002','2026-12-03',100,'Beneficiary','payout-from-payout','Reject');
   raise exception 'payout against disbursement accepted';
 exception when check_violation then null;end;
 if (select count(*) from public.mio_held_fund_entries where matter_id is null)<>2 then raise exception 'unexpected unassigned records';end if;
 if (select remaining_cents from public.mio_held_fund_entries where id='30000000-0000-4000-8000-000000000001')<>500000 then raise exception 'linked receipt changed';end if;
 if (select remaining_cents from public.mio_held_fund_entries where id='40000000-0000-4000-8000-000000000001')<>400000 then raise exception 'unassigned receipt changed';end if;
end $$;
set request.jwt.claim.sub = '20000000-0000-4000-8000-000000000002';
do $$
begin
 if (select count(*) from public.mio_held_fund_entries)<>0 then raise exception 'unassigned funds read by another user';end if;
 begin
   insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
   values ('40000000-0000-4000-8000-000000000003',null,'disbursement','40000000-0000-4000-8000-000000000001','2026-12-03',100,'Beneficiary','cross-owner','Reject');
   raise exception 'another user disbursed unassigned funds';
 exception when check_violation or foreign_key_violation then null;end;
end $$;
reset role;
