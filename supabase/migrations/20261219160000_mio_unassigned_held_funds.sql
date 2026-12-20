-- Preserve all existing entries; NULL matter_id explicitly identifies
-- the signed-in user's firm-level held funds, not an ordinary fee retainer.
alter table public.mio_held_fund_entries alter column matter_id drop not null;

-- The existing composite matter FK remains useful for matter-linked entries
-- but MATCH SIMPLE skips rows with NULL matter_id. Enforce the owner/receipt
-- relationship independently, and require identical scope in the trigger.
alter table public.mio_held_fund_entries
  add constraint mio_held_user_id_entry_id_unique unique (user_id,id),
  add constraint mio_held_deposit_owner_fkey foreign key (user_id,deposit_id)
    references public.mio_held_fund_entries(user_id,id) on delete restrict;

alter policy mio_held_insert_own on public.mio_held_fund_entries
  with check ((select auth.uid()) = user_id and
    (matter_id is null or exists(select 1 from public.matters m where m.id=matter_id)));

create or replace function mio_held_internal.apply_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception using errcode='42501',message='Held transaction owner does not match the signed-in user.';
  end if;
  if new.kind='receipt' then
    update public.mio_held_fund_entries
      set remaining_cents=new.amount_cents
      where id=new.id and user_id=new.user_id
        and matter_id is not distinct from new.matter_id;
  else
    update public.mio_held_fund_entries
      set remaining_cents=remaining_cents-new.amount_cents
      where id=new.deposit_id and user_id=new.user_id
        and matter_id is not distinct from new.matter_id
        and kind='receipt' and transaction_date<=new.transaction_date and remaining_cents>=new.amount_cents;
    if not found then
      raise exception using errcode='23514',message='The selected held receipt is outside this ledger scope, cannot cover this disbursement, or the disbursement predates the receipt.';
    end if;
  end if;
  return null;
end;
$$;
revoke all on function mio_held_internal.apply_entry() from public, anon, authenticated, service_role;

comment on column public.mio_held_fund_entries.matter_id is 'NULL = held funds not associated with a matter; excluded from every individual matter ledger and all fee-payment calculations.';
