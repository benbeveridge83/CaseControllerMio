-- ============================================================================
-- Synthetic fixtures for the paralegal-testing branch (project ref gcsqcaxmcayhbtacdnmz).
-- Clearly synthetic: no production client records, credentials, emails, or documents.
--
-- The synthetic staff user UUID below must exist in auth.users BEFORE this runs.
-- Create it with:
--   supabase functions or the Auth admin API, or a service-role INSERT into auth.users.
-- ============================================================================

-- Synthetic staff user (replace with the UUID of the staff account you create).
-- Placeholder UUID — create the matching auth.users row first.
-- \set staff_id '00000000-0000-0000-0000-000000000001'

-- Synthetic clients + matters.
insert into public.clients (id, name, email)
values ('11111111-1111-1111-1111-111111111111', 'Synthetic Alpha Client', 'synthetic.alpha@example.test')
on conflict (id) do nothing;

insert into public.matters (id, client_id, name, case_number, extra_info)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'Synthetic Alpha Matter', '12345-DR', '{"litigation_parties": []}'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'Synthetic Beta Matter', '67890-DR', '{"litigation_parties": []}')
on conflict (id) do nothing;

-- Synthetic calendar events (proposed vs confirmed distinguished in title).
insert into public.calendar_events (user_id, title, start_date, end_date, matter_id, is_active)
values
  ('00000000-0000-0000-0000-000000000001', 'Proposed hearing — Synthetic Alpha Matter', '2026-03-01', '2026-03-01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true),
  ('00000000-0000-0000-0000-000000000001', 'Confirmed setting — Synthetic Beta Matter', '2026-03-05', '2026-03-05', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);

-- Synthetic billing rates + entries (positive rate so amounts are non-zero).
insert into public.mio_billing_rates (user_id, id, scope, matter_id, rate, payload)
values ('00000000-0000-0000-0000-000000000001', 'default:staff', 'default', null, 300, '{"scope":"default","rate":300}')
on conflict (user_id, id) do nothing;

insert into public.mio_billing_entries (user_id, id, matter_id, entry_date, description, matter_step, billing_time, rate, amount, do_not_bill, payload)
values ('00000000-0000-0000-0000-000000000001', 'synthetic-entry-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2026-01-15', 'Synthetic draft entry', 'Need to Set - Draft', 1.0, 300, 300, false, '{"source":"synthetic-fixture"}')
on conflict (user_id, id) do nothing;

-- Synthetic Paralegal assignments + subtasks + proposed billing activities.
insert into public.mio_paralegal_assignments (id, user_id, instruction, status, matter_ids)
values ('dddddddd-dddd-dddd-dddd-dddddddddddd', '00000000-0000-0000-0000-000000000001', 'Synthetic: confirm the hearing on Alpha Matter', 'awaiting', array['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'])
on conflict (id) do nothing;

insert into public.mio_paralegal_assignment_items (id, assignment_id, user_id, matter_id, description, status)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'dddddddd-dddd-dddd-dddd-dddddddddddd', '00000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Confirm hearing — Alpha Matter', 'pending')
on conflict (id) do nothing;

insert into public.mio_paralegal_billing_activities (id, user_id, matter_id, assignment_id, description, ai_duration_ms, suggested_duration_ms, duration_basis, review_status)
values ('ffffffff-ffff-ffff-ffff-ffffffffffff', '00000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'Synthetic hearing prep', 60000, 0, 'No automated estimate', 'proposed')
on conflict (id) do nothing;
