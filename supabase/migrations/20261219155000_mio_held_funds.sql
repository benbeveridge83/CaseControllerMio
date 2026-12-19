-- A separate, append-only subledger. Nothing here changes caseMioTrustTransactions,
-- invoice balances, LawPay, bank accounts, or the weekly-billing posting functions.
create schema if not exists mio_held_internal;
revoke all on schema mio_held_internal from public, anon, authenticated;

create table public.mio_held_fund_entries (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  matter_id uuid not null references public.matters(id) on delete restrict,
  kind text not null check (kind in ('receipt','disbursement')),
  deposit_id uuid,
  transaction_date date not null check (transaction_date <= current_date),
  amount_cents bigint not null check (amount_cents between 1 and 999999999999),
  remaining_cents bigint,
  payer_payee text not null check (length(btrim(payer_payee)) between 1 and 200),
  reference text not null check (length(btrim(reference)) between 1 and 200),
  memo text not null check (length(btrim(memo)) between 1 and 2000),
  created_at timestamptz not null default now(),
  unique (user_id,matter_id,id),
  -- Includes null deposit_id for receipts, preventing an accidental duplicate
  -- when a successful request's response was lost and the user starts again.
  unique nulls not distinct (user_id,matter_id,kind,transaction_date,reference,amount_cents,payer_payee,deposit_id),
  foreign key (user_id,matter_id,deposit_id) references public.mio_held_fund_entries(user_id,matter_id,id) on delete restrict,
  check ((kind='receipt' and deposit_id is null and (remaining_cents is null or remaining_cents between 0 and amount_cents)) or
         (kind='disbursement' and deposit_id is not null and deposit_id<>id and remaining_cents is null))
);

create index mio_held_fund_matter_idx on public.mio_held_fund_entries(user_id,matter_id,transaction_date);
create index mio_held_fund_deposit_idx on public.mio_held_fund_entries(user_id,matter_id,deposit_id) where deposit_id is not null;

alter table public.mio_held_fund_entries enable row level security;
create policy mio_held_read_own on public.mio_held_fund_entries for select to authenticated
  using ((select auth.uid()) = user_id);
create policy mio_held_insert_own on public.mio_held_fund_entries for insert to authenticated
  with check ((select auth.uid()) = user_id and exists(select 1 from public.matters m where m.id=matter_id));

revoke all on public.mio_held_fund_entries from public, anon, authenticated, service_role;
grant select on public.mio_held_fund_entries to authenticated;
grant insert (id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo)
  on public.mio_held_fund_entries to authenticated;

-- AFTER, never BEFORE: a duplicate INSERT ... ON CONFLICT DO NOTHING must
-- not deduct a second disbursement. An atomic conditional UPDATE serializes
-- concurrent payouts on the same receipt and prevents overdraws.
create function mio_held_internal.apply_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception using errcode='42501',message='Held transaction owner does not match the signed-in user.';
  end if;
  if new.kind='receipt' then
    update public.mio_held_fund_entries
      set remaining_cents=new.amount_cents
      where id=new.id and user_id=new.user_id and matter_id=new.matter_id;
  else
    update public.mio_held_fund_entries
      set remaining_cents=remaining_cents-new.amount_cents
      where id=new.deposit_id and user_id=new.user_id and matter_id=new.matter_id
        and kind='receipt' and transaction_date<=new.transaction_date and remaining_cents>=new.amount_cents;
    if not found then
      raise exception using errcode='23514',message='The selected held receipt cannot cover this disbursement or the disbursement predates the receipt.';
    end if;
  end if;
  return null;
end;
$$;
revoke all on function mio_held_internal.apply_entry() from public, anon, authenticated, service_role;
create trigger mio_held_apply_entry after insert on public.mio_held_fund_entries
  for each row execute function mio_held_internal.apply_entry();

comment on table public.mio_held_fund_entries is 'Client and third-party funds held in trust, explicitly excluded from fee-payment balances. Append-only, entry IDs are stable across retries.';
comment on column public.mio_held_fund_entries.remaining_cents is 'Receipt-only balance maintained atomically by the internal insert trigger; not client-writable.';
