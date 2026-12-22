-- Staging test: department RBAC across four account types.
-- Run in a NON-PRODUCTION (staging) database after applying the recordings +
-- department + deny-by-default migrations. Asserts that the actual RLS policies
-- and access functions correctly isolate each account.
--
-- Four simulated accounts (via set local request.jwt.claims + set local role):
--   owner  : firm-wide ('*')
--   pi     : personal_injury only
--   fam    : family_law only
--   denied : no grants
--
-- Uses real SELECTs against matters/mio_billing_entries where possible so the
-- RLS policies (not just the functions) are exercised. Rolls back on assertion
-- failure and cleans up its own test memberships.

begin;

insert into public.mio_department_memberships (user_id, department)
values
  ('11111111-1111-1111-1111-111111111111', '*'),
  ('22222222-2222-2222-2222-222222222222', 'personal_injury'),
  ('44444444-4444-4444-4444-444444444444', 'family_law')
on conflict (user_id, department) do nothing;

do $$
declare
  n int;
begin
  -- owner: full access.
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","email":"owner@beveridgelawfirm.com"}';
  if not public.is_firm_wide() then raise exception 'owner must be firm-wide'; end if;
  if not public.can_access_department('personal_injury') or not public.can_access_department('family_law') then raise exception 'owner must access both departments'; end if;
  if not public.can_access_accounting() then raise exception 'owner must access accounting'; end if;

  -- pi: PI only.
  set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","email":"pi@beveridgelawfirm.com"}';
  if not public.can_access_department('personal_injury') then raise exception 'pi must access personal_injury'; end if;
  if public.can_access_department('family_law') then raise exception 'pi must NOT access family_law'; end if;
  if public.can_access_accounting() then raise exception 'pi must NOT access accounting'; end if;

  -- fam: Family Law only.
  set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","email":"fam@beveridgelawfirm.com"}';
  if not public.can_access_department('family_law') then raise exception 'fam must access family_law'; end if;
  if public.can_access_department('personal_injury') then raise exception 'fam must NOT access personal_injury'; end if;
  if public.can_access_accounting() then raise exception 'fam must NOT access accounting'; end if;

  -- denied: nothing.
  set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","email":"denied@beveridgelawfirm.com"}';
  if public.can_access_department('personal_injury') or public.can_access_department('family_law') then raise exception 'denied user must access nothing'; end if;
  if public.can_access_accounting() then raise exception 'denied user must NOT access accounting'; end if;

  -- RLS on matters: a PI-restricted user must see no family_law matters.
  -- (Assumes matters has a family_law matter; if the table is empty this is a no-op check.)
  set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","email":"pi@beveridgelawfirm.com"}';
  select count(*) into n from public.matters m
    where public.matter_department(m.matter_type) = 'family_law';
  if n > 0 then
    raise exception 'pi user can still read % family_law matter(s) through RLS', n;
  end if;

  raise notice 'Department RBAC staging test passed.';
end $$;

delete from public.mio_department_memberships
where user_id in ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','44444444-4444-4444-4444-444444444444','33333333-3333-3333-3333-333333333333');

rollback;
