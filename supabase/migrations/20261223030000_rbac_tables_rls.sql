-- Security migration: enable RLS on the four exposed RBAC tables.
--
-- APPROVAL REQUIRED. These tables (organizations, positions, app_pages,
-- position_permissions) currently have RLS disabled and full grants to anon and
-- authenticated. They are an empty, not-yet-used RBAC/positions hierarchy (the
-- app does not query them today). Enabling RLS blocks all access until the
-- explicit policies below are added.
--
-- Designed policy:
--   * anon         → denied (revoked).
--   * authenticated → SELECT only, firm-staff only (is_firm_staff()).
--   * service_role → full access (unchanged).

alter table public.organizations enable row level security;
alter table public.positions enable row level security;
alter table public.app_pages enable row level security;
alter table public.position_permissions enable row level security;

revoke all on public.organizations from public, anon, authenticated;
revoke all on public.positions from public, anon, authenticated;
revoke all on public.app_pages from public, anon, authenticated;
revoke all on public.position_permissions from public, anon, authenticated;

grant select on public.organizations to authenticated;
grant select on public.positions to authenticated;
grant select on public.app_pages to authenticated;
grant select on public.position_permissions to authenticated;
grant all on public.organizations to service_role;
grant all on public.positions to service_role;
grant all on public.app_pages to service_role;
grant all on public.position_permissions to service_role;

drop policy if exists "organizations staff select" on public.organizations;
create policy "organizations staff select" on public.organizations for select to authenticated using (public.is_firm_staff());

drop policy if exists "positions staff select" on public.positions;
create policy "positions staff select" on public.positions for select to authenticated using (public.is_firm_staff());

drop policy if exists "app_pages staff select" on public.app_pages;
create policy "app_pages staff select" on public.app_pages for select to authenticated using (public.is_firm_staff());

drop policy if exists "position_permissions staff select" on public.position_permissions;
create policy "position_permissions staff select" on public.position_permissions for select to authenticated using (public.is_firm_staff());

