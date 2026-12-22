-- Deny-by-default RLS verification (run AFTER applying the recordings +
-- department + deny-default migrations, in a test/staging environment).
--
-- Simulates three users via `set local request.jwt.claims` and asserts:
--   * no-grant user sees nothing (deny by default),
--   * a Personal-Injury user sees PI matters but NOT Family Law or accounting,
--   * a firm-wide user sees everything including accounting.
-- Cleans up its own test memberships at the end (rolls back on assertion failure).

begin;

-- Test users (ids are arbitrary; emails are only used by is_firm_staff()).
insert into public.mio_department_memberships (user_id, department)
values
  ('11111111-1111-1111-1111-111111111111', '*'),
  ('22222222-2222-2222-2222-222222222222', 'personal_injury')
on conflict (user_id, department) do nothing;
-- user 3333… has no rows (deny by default).

do $$
declare
  seen int;
begin
  -- Firm-wide user: can access both departments + accounting.
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","email":"owner@beveridgelawfirm.com"}';
  if not public.is_firm_wide() then raise exception 'firm-wide user should be is_firm_wide()'; end if;
  if not public.can_access_department('family_law') then raise exception 'firm-wide user should access family_law'; end if;
  if not public.can_access_accounting() then raise exception 'firm-wide user should access accounting'; end if;

  -- PI-only user.
  set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","email":"pi@beveridgelawfirm.com"}';
  if public.is_firm_wide() then raise exception 'PI user must not be firm-wide'; end if;
  if not public.can_access_department('personal_injury') then raise exception 'PI user should access personal_injury'; end if;
  if public.can_access_department('family_law') then raise exception 'PI user must NOT access family_law'; end if;
  if public.can_access_accounting() then raise exception 'PI user must NOT access accounting'; end if;

  -- No-grant user: denied everywhere.
  set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","email":"denied@beveridgelawfirm.com"}';
  if public.can_access_department('personal_injury') then raise exception 'no-grant user must be denied personal_injury'; end if;
  if public.can_access_department('family_law') then raise exception 'no-grant user must be denied family_law'; end if;
  if public.can_access_accounting() then raise exception 'no-grant user must be denied accounting'; end if;

  raise notice 'Deny-by-default RLS verification passed.';
end $$;

delete from public.mio_department_memberships
where user_id in ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333');

rollback;
