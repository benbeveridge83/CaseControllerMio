-- Additive, isolated argument-level backfill. Existing reviews/candidates are untouched.
create table public.mio_tames_brief_argument_run (
 id uuid primary key default gen_random_uuid(),
 status text not null default 'pending' check(status in ('pending','running','paused','completed','failed','cancelled')),
 scope text not null,
 model text,
 max_est_cost_usd numeric(12,6) not null default 0 check(max_est_cost_usd>=0),
 created_at timestamptz not null default now(),
 started_at timestamptz, finished_at timestamptz,
 notes text not null default ''
);
create table public.mio_tames_brief_argument_item (
 run_id uuid not null references public.mio_tames_brief_argument_run(id) on delete cascade,
 media_version_id text not null references public.mio_tames_appellate_briefs(media_version_id),
 docket_no text not null,
 opinion_id text not null references public.mio_texas_opinions(id),
 source_kind text not null check(source_kind in ('live_review','staged_candidate')),
 source_candidate_run_id uuid,
 prior_review_status text,
 prior_rulings jsonb not null check(jsonb_typeof(prior_rulings)='array'),
 source_url text not null,
 expected_sha256 text, expected_page_count integer,
 status text not null default 'pending' check(status in ('pending','processing','candidate','partial','failed','skipped')),
 attempts integer not null default 0 check(attempts>=0),
 started_at timestamptz,finished_at timestamptz,
 input_tokens bigint not null default 0,output_tokens bigint not null default 0,
 est_cost_usd numeric(12,6) not null default 0, latency_ms integer,
 retrieved_sha256 text, actual_page_count integer, brief_chars integer,opinion_chars integer,
 opinion_sha256 text,
 coverage_note text, error text,
 primary key(run_id,media_version_id),
 check((source_kind='staged_candidate')=(source_candidate_run_id is not null))
);
create table public.mio_tames_brief_arguments (
 run_id uuid not null,media_version_id text not null,
 argument_key text not null,
 existing_ruling_keys text[] not null default '{}',
 brief_issue_label text,
 argument_text text not null,
 legal_basis text not null default '',
 trial_ruling text not null,
 relief_requested text not null,
 ruling_appellate_disposition text not null check(ruling_appellate_disposition in ('affirmed','reversed','modified','partially_reversed','not_reached','waived','dismissed','vacated','unclear')),
 treatment text not null check(treatment in ('accepted_on_merits','rejected_on_merits','partially_accepted_on_merits','error_harmless','waived','inadequately_briefed','not_reached','moot','jurisdictional_dismissal','not_addressed','other_procedural','unclear')),
 merits_review text not null check(merits_review in ('yes','no','partial','unclear')),
 decisional_effect text not null check(decisional_effect in ('dispositive_for_relief','dispositive_against_relief','alternative_support','harmless','none','unclear')),
 explanation text not null,
 brief_pdf_pages integer[] not null default '{}',
 brief_quote text,
 opinion_quote text,
 brief_quote_valid boolean not null default false,
 opinion_quote_valid boolean not null default false,
 confidence text not null check(confidence in ('green','yellow','orange','red','unassessed')),
 verification_status text not null default 'candidate' check(verification_status in ('candidate','verified','rejected')),
 created_at timestamptz not null default now(),
 primary key(run_id,media_version_id,argument_key),
 foreign key(run_id,media_version_id) references public.mio_tames_brief_argument_item(run_id,media_version_id) on delete cascade,
 check(confidence <> 'green' or (brief_quote_valid and opinion_quote_valid and verification_status='verified'))
);
create index mio_tames_brief_argument_item_queue_idx on public.mio_tames_brief_argument_item(run_id,status,source_kind);
create index mio_tames_brief_argument_item_brief_idx on public.mio_tames_brief_argument_item(media_version_id);
create index mio_tames_brief_argument_item_opinion_idx on public.mio_tames_brief_argument_item(opinion_id);
create index mio_tames_brief_arguments_treatment_idx on public.mio_tames_brief_arguments(treatment,merits_review,verification_status);
create index mio_tames_brief_arguments_ruling_keys_idx on public.mio_tames_brief_arguments using gin(existing_ruling_keys);
alter table public.mio_tames_brief_argument_run enable row level security;
alter table public.mio_tames_brief_argument_item enable row level security;
alter table public.mio_tames_brief_arguments enable row level security;
revoke all on public.mio_tames_brief_argument_run,public.mio_tames_brief_argument_item,public.mio_tames_brief_arguments from public,anon,authenticated;
grant select,insert,update,delete on public.mio_tames_brief_argument_run,public.mio_tames_brief_argument_item,public.mio_tames_brief_arguments to service_role;
