-- Unified Recordings integration — schema v1.
--
-- Provider connections (encrypted token refs), recordings, transcript segments,
-- matter-prediction candidates, participants, import/archive jobs, audit events,
-- task suggestions, and dismissal tombstones. Row-level access is firm-staff
-- only (public.is_firm_staff(), created by 20261205130000_paralegal_authz_v1);
-- all writes flow through the server with the service role. No client/anon
-- access. matter_id uses the existing matters.id UUID without a foreign key so
-- this migration stays decoupled from the evolving matters definition.

create table if not exists public.mio_provider_connections (
  id uuid primary key default gen_random_uuid(),
  org_id text not null default 'beveridgelawfirm',
  provider text not null,
  account_key text not null,
  token_ref text,             -- encrypted credential reference (never raw)
  token_ref_iv text,
  scopes text[] not null default '{}',
  account_label text,
  status text not null default 'pending',
  last_sync_at timestamptz,
  last_error text,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, provider, account_key)
);

create table if not exists public.mio_recordings (
  id uuid primary key default gen_random_uuid(),
  org_id text not null default 'beveridgelawfirm',
  provider text not null,
  account_key text not null,
  source_recording_id text not null,
  linked_id text,
  dedupe_key text not null,
  title text,
  started_at timestamptz,
  direction text,
  duration_sec numeric,
  status text not null default 'pending',
  matter_id uuid,
  transcript_status text,
  summary text,
  audio_storage_ref text,     -- secure object ref in access-controlled storage
  audio_onedrive_ref text,    -- OneDrive item id/path
  audio_checksum text,
  source_checksum text,
  transcript_text text,       -- searchable index (machine segments stored separately)
  user_edited boolean not null default false,
  dismissed_reason text,
  metadata jsonb not null default '{}'::jsonb,
  imported_at timestamptz,
  confirmed_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, provider, account_key, source_recording_id)
);

create table if not exists public.mio_recording_segments (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null references public.mio_recordings(id) on delete cascade,
  version integer not null default 1,
  start_sec numeric,
  end_sec numeric,
  speaker text,
  text text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.mio_recording_candidates (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null references public.mio_recordings(id) on delete cascade,
  matter_id uuid,
  contact_id text,
  confidence_tier text not null default 'unknown',
  evidence jsonb not null default '[]'::jsonb,
  conflict boolean not null default false,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists public.mio_recording_participants (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null references public.mio_recordings(id) on delete cascade,
  contact_id text,
  name text,
  phone text,
  phone_provenance text,
  role text,
  created_at timestamptz not null default now()
);

create table if not exists public.mio_recording_import_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id text not null default 'beveridgelawfirm',
  provider text not null,
  account_key text not null,
  kind text not null default 'sync',   -- sync | archive | transcribe
  status text not null default 'pending',
  cursor text,
  last_error text,
  run_at timestamptz,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.mio_recording_audit_events (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid,
  actor_user_id uuid,
  action text not null,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.mio_recording_task_suggestions (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null references public.mio_recordings(id) on delete cascade,
  matter_id uuid,
  suggestion text not null,
  participant_name text,
  source_timestamp numeric,
  proposed_due_date date,
  evidence jsonb not null default '[]'::jsonb,
  status text not null default 'pending',   -- pending | applied | dismissed
  created_at timestamptz not null default now()
);


create table if not exists public.mio_recording_dismissals (
  id uuid primary key default gen_random_uuid(),
  org_id text not null default 'beveridgelawfirm',
  provider text not null,
  account_key text not null,
  source_recording_id text not null,
  dismissed_at timestamptz not null default now(),
  reason text,
  unique (org_id, provider, account_key, source_recording_id)
);

-- ----------------------------------------------------------------------------
-- Row-level security + grants.
-- ----------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array[
    'mio_provider_connections','mio_recordings','mio_recording_segments',
    'mio_recording_candidates','mio_recording_participants',
    'mio_recording_import_jobs','mio_recording_audit_events',
    'mio_recording_task_suggestions','mio_recording_dismissals'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- Firm-staff read access for the inbox + matter dashboard. Writes are service
-- role only (the server authorizes and applies mutations with an audit trail).
do $$
declare t text;
begin
  foreach t in array array[
    'mio_recordings','mio_recording_segments','mio_recording_candidates',
    'mio_recording_participants','mio_recording_import_jobs',
    'mio_recording_audit_events','mio_recording_task_suggestions'
  ]
  loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "%s staff select" on public.%I', t, t);
    execute format('create policy "%s staff select" on public.%I for select to authenticated using (public.is_firm_staff())', t, t);
  end loop;
end $$;

-- Credential refs and dismissal tombstones are service-role only.
grant all on public.mio_provider_connections to service_role;
grant all on public.mio_recordings to service_role;
grant all on public.mio_recording_segments to service_role;
grant all on public.mio_recording_candidates to service_role;
grant all on public.mio_recording_participants to service_role;
grant all on public.mio_recording_import_jobs to service_role;
grant all on public.mio_recording_audit_events to service_role;
grant all on public.mio_recording_task_suggestions to service_role;
grant all on public.mio_recording_dismissals to service_role;

create index if not exists mio_recordings_matter_idx on public.mio_recordings (matter_id);
create index if not exists mio_recordings_status_idx on public.mio_recordings (status, started_at desc);
create index if not exists mio_recordings_dedupe_idx on public.mio_recordings (dedupe_key);
create index if not exists mio_recording_segments_rec_idx on public.mio_recording_segments (recording_id, start_sec);
create index if not exists mio_recording_candidates_rec_idx on public.mio_recording_candidates (recording_id);
create index if not exists mio_recording_audit_rec_idx on public.mio_recording_audit_events (recording_id, created_at desc);

