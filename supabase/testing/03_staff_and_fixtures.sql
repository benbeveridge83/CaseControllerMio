-- Synthetic staff login + fixtures for the paralegal-testing branch.
-- Creates a working staff account (paralegal.test@beveridgelawfirm.com), then
-- inserts clearly-synthetic fixtures. The password is NOT committed: this file
-- sets a placeholder, and the real password is rotated via the dashboard or the
-- local (uncommitted) rotation migration. See the testing README for details.

-- 1. Synthetic staff user. Login: paralegal.test@beveridgelawfirm.com
--    (password is rotated out-of-band; the placeholder below is not a valid login).
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin, is_sso_user
)
values (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-0000-0000-000000000001'::uuid,
  'authenticated', 'authenticated',
  'paralegal.test@beveridgelawfirm.com',
  extensions.crypt('rotate-me-via-dashboard-not-a-login', extensions.gen_salt('bf', 10)),
  now(), now(), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb, false, false
)
on conflict (id) do nothing;

insert into auth.identities (id, user_id, identity_data, provider, provider_id, created_at, updated_at)
values (
  '00000000-0000-0000-0000-000000000001'::uuid,
  '00000000-0000-0000-0000-000000000001'::uuid,
  jsonb_build_object('sub', '00000000-0000-0000-0000-000000000001'::text, 'email', 'paralegal.test@beveridgelawfirm.com'),
  'email', 'paralegal.test@beveridgelawfirm.com', now(), now()
)
on conflict (id) do nothing;

-- 2. Synthetic clients + matters.
insert into public.clients (id, name, email)
values ('11111111-1111-1111-1111-111111111111', 'Synthetic Alpha Client', 'synthetic.alpha@example.test')
on conflict (id) do nothing;

insert into public.matters (id, client_id, name, case_number, extra_info)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'Synthetic Alpha Matter', '12345-DR', '{"litigation_parties": []}'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'Synthetic Beta Matter', '67890-DR', '{"litigation_parties": []}')
on conflict (id) do nothing;

-- 3. Synthetic calendar events.
insert into public.calendar_events (user_id, title, start_date, end_date, matter_id, is_active)
values
  ('00000000-0000-0000-0000-000000000001', 'Proposed hearing — Synthetic Alpha Matter', '2026-03-01', '2026-03-01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true),
  ('00000000-0000-0000-0000-000000000001', 'Confirmed setting — Synthetic Beta Matter', '2026-03-05', '2026-03-05', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);

-- 4. Synthetic billing rates + entries.
insert into public.mio_billing_rates (user_id, id, scope, matter_id, rate, payload)
values ('00000000-0000-0000-0000-000000000001', 'default:staff', 'default', null, 300, '{"scope":"default","rate":300}')
on conflict (user_id, id) do nothing;

insert into public.mio_billing_entries (user_id, id, matter_id, entry_date, description, matter_step, billing_time, rate, amount, do_not_bill, payload)
values ('00000000-0000-0000-0000-000000000001', 'synthetic-entry-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2026-01-15', 'Synthetic draft entry', 'Need to Set - Draft', 1.0, 300, 300, false, '{"source":"synthetic-fixture"}')
on conflict (user_id, id) do nothing;

-- 5. Synthetic assignments + subtasks + proposed billing activities.
insert into public.mio_paralegal_assignments (id, user_id, instruction, status, matter_ids, awaiting, follow_up_date, next_action)
values ('dddddddd-dddd-dddd-dddd-dddddddddddd', '00000000-0000-0000-0000-000000000001', 'Synthetic: confirm the hearing on Alpha Matter', 'awaiting', array['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'], 'court response', '2026-03-10', 'confirm hearing date')
on conflict (id) do nothing;

insert into public.mio_paralegal_assignment_items (id, assignment_id, user_id, matter_id, description, status)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'dddddddd-dddd-dddd-dddd-dddddddddddd', '00000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Confirm hearing — Alpha Matter', 'pending')
on conflict (id) do nothing;

insert into public.mio_paralegal_billing_activities (id, user_id, matter_id, assignment_id, description, ai_duration_ms, suggested_duration_ms, duration_basis, review_status)
values ('ffffffff-ffff-ffff-ffff-ffffffffffff', '00000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'Synthetic hearing prep', 60000, 0, 'No automated estimate', 'proposed')
on conflict (id) do nothing;

-- 6. Synthetic team member (firm-staff access) and a synthetic court.
insert into public.team_members (id, first_name, last_name, email, position, page_access, is_active)
values ('00000000-0000-0000-0000-000000000001', 'Paralegal', 'Test', 'paralegal.test@beveridgelawfirm.com', 'Paralegal', '[]', true)
on conflict (id) do nothing;

insert into public.courts (id, court_name, county, court_coordinator, court_coordinator_email)
values ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'Synthetic District Court', 'Synthetic County', 'Synthetic Coordinator', 'coordinator@courts.example.test')
on conflict (id) do nothing;
