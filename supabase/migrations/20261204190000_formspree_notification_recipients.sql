-- Practice-specific Formspree notification routing and delivery audit fields.
create table if not exists public.mio_formspree_notification_settings (
  id boolean primary key default true check (id),
  sender_user_id uuid references auth.users(id) on delete set null,
  family_law_form_ids text[] not null default '{}',
  personal_injury_form_ids text[] not null default '{}',
  family_law_recipients text[] not null default '{}',
  personal_injury_recipients text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.mio_formspree_notification_settings enable row level security;

drop policy if exists mio_formspree_notification_settings_read on public.mio_formspree_notification_settings;
create policy mio_formspree_notification_settings_read on public.mio_formspree_notification_settings
for select to authenticated using (
  exists (select 1 from public.mio_pnc_staff where user_id=(select auth.uid()))
);

drop policy if exists mio_formspree_notification_settings_insert on public.mio_formspree_notification_settings;
create policy mio_formspree_notification_settings_insert on public.mio_formspree_notification_settings
for insert to authenticated with check (
  sender_user_id=(select auth.uid()) and exists (select 1 from public.mio_pnc_staff where user_id=(select auth.uid()))
);

drop policy if exists mio_formspree_notification_settings_update on public.mio_formspree_notification_settings;
create policy mio_formspree_notification_settings_update on public.mio_formspree_notification_settings
for update to authenticated using (
  exists (select 1 from public.mio_pnc_staff where user_id=(select auth.uid()))
) with check (
  sender_user_id=(select auth.uid()) and exists (select 1 from public.mio_pnc_staff where user_id=(select auth.uid()))
);

grant select,insert,update on public.mio_formspree_notification_settings to authenticated;

alter table public.mio_formspree_leads add column if not exists notification_state text
  check (notification_state is null or notification_state in ('sent','failed'));
alter table public.mio_formspree_leads add column if not exists notification_error text;
alter table public.mio_formspree_leads add column if not exists notification_recipients text[];
alter table public.mio_formspree_leads add column if not exists notification_practice text
  check (notification_practice is null or notification_practice in ('family_law','personal_injury'));
alter table public.mio_formspree_leads add column if not exists notified_at timestamptz;
