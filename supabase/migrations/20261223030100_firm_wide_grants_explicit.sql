-- Explicit firm-wide grants (REVIEW THIS LIST BEFORE RUNNING).
--
-- Replaces the earlier email-domain backfill with an explicit, reviewable list of
-- authorized firm-wide users. Only these users receive '*' (all departments +
-- accounting). Everyone else must be granted a specific department (or nothing).
--
-- REVIEW: edit the `admins` array below to the exact list of firm-wide staff.
-- Do NOT put the department-restricted colleague in this list.

do $$
declare
  admins text[] := array[
    'ben@beveridgelawfirm.com'  -- TODO: review/add the full authorized list
  ];
begin
  -- Remove every '*' grant first (defense in depth), then re-grant from the list.
  delete from public.mio_department_memberships where department = '*';

  insert into public.mio_department_memberships (user_id, department)
  select u.id, '*'
  from auth.users u
  where lower(u.email) = any(select lower(a) from unnest(admins) a)
  on conflict (user_id, department) do nothing;
end $$;
