-- Paralegal follow-up tracking + editable billing suggestions (Phase 3 increment 2).
-- Assignments stay open while awaiting court responses, approvals, or other
-- outstanding actions; a completed AI request does not necessarily complete the
-- underlying assignment.

alter table public.mio_paralegal_assignments
  add column if not exists awaiting text,
  add column if not exists follow_up_date timestamptz,
  add column if not exists next_action text,
  add column if not exists follow_ups jsonb not null default '[]';

alter table public.mio_paralegal_billing_activities
  add column if not exists suggestion_basis text;

create index if not exists mio_paralegal_assignments_awaiting_idx
  on public.mio_paralegal_assignments (user_id, status) where status = 'awaiting';
