-- Paralegal production pilot state: DB-backed emergency disable.
--
-- Marking `disabled = true` on the single pilot-state row immediately stops every
-- production /api/paralegal/* request without a redeploy. The server reads this
-- row with the service role; client/anon access is denied by RLS so only an
-- operator with direct database access can flip the switch.
--
-- Emergency disable (run in the SQL editor):
--   update public.mio_paralegal_pilot_state set disabled = true, disabled_at = now() where id = true;
-- Re-enable:
--   update public.mio_paralegal_pilot_state set disabled = false, disabled_at = null where id = true;

create table if not exists public.mio_paralegal_pilot_state (
  id boolean primary key default true check (id = true),
  disabled boolean not null default false,
  disabled_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.mio_paralegal_pilot_state enable row level security;

-- Service-role only: no select/update policies for authenticated or anon, so the
-- row is invisible and immutable to anything but service_role and direct SQL.
insert into public.mio_paralegal_pilot_state (id, disabled)
values (true, false)
on conflict (id) do nothing;
