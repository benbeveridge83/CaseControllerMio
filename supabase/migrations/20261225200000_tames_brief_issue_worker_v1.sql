-- tames_brief_issue_worker_v1
-- Resumable DeepSeek batch-processing infrastructure for appellate-brief
-- challenged-ruling classification, plus firm-staff read surfaces for the
-- legal research interface. (Run/telemetry tables + citation ranking RPC.)

create table if not exists public.mio_tames_brief_run (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'running' check (status in ('running','completed','failed','cancelled')),
  model text not null default '',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  total_items int not null default 0,
  completed_items int not null default 0,
  failed_items int not null default 0,
  skipped_items int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  est_cost_usd numeric(14,6) not null default 0,
  last_checkpoint jsonb not null default '{}'::jsonb,
  error text
);

create table if not exists public.mio_tames_brief_run_item (
  run_id uuid not null references public.mio_tames_brief_run(id) on delete cascade,
  media_version_id text not null,
  opinion_id text,
  docket_no text,
  status text not null default 'pending' check (status in ('pending','processing','completed','failed','skipped')),
  attempts int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  est_cost_usd numeric(14,6) not null default 0,
  latency_ms int,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (run_id, media_version_id)
);

create index if not exists mio_tames_brief_run_item_status_idx on public.mio_tames_brief_run_item (run_id, status);

alter table public.mio_tames_brief_run enable row level security;
alter table public.mio_tames_brief_run_item enable row level security;
revoke all on public.mio_tames_brief_run from public, anon, authenticated;
revoke all on public.mio_tames_brief_run_item from public, anon, authenticated;
grant all on public.mio_tames_brief_run to service_role;
grant all on public.mio_tames_brief_run_item to service_role;

-- Rank one operative appellant brief per docket by opinion citation count (desc).
create or replace function public.mio_rank_eligible_briefs(p_limit int default 100)
returns table (media_version_id text, docket_no text, event text, party text, opinion_id text, cited_by_count int)
language sql stable security definer
set search_path = ''
as $sql$
  select q.media_version_id, q.docket_no, q.event, q.party, q.opinion_id, q.cited_by_count
  from (
    select distinct on (b.docket_no)
      b.media_version_id, b.docket_no, b.event, b.party, d.opinion_id,
      coalesce(s.cited_by_count, 0)::int as cited_by_count
    from public.mio_tames_appellate_briefs b
    join public.mio_tames_docket_opinions d on d.docket_no = b.docket_no
    left join public.mio_case_citation_stats s on s.opinion_id = d.opinion_id
    where b.party = 'Appellant'
      and exists (select 1 from public.mio_tames_brief_pages p where p.media_version_id = b.media_version_id)
      and not exists (
        select 1 from public.mio_tames_brief_issue_reviews r
        where r.media_version_id = b.media_version_id and r.review_status = 'complete'
      )
    order by b.docket_no,
      case when b.event ilike '%amended%' or b.event ilike '%corrected%' then 0 else 1 end,
      b.filed_on desc nulls last
  ) q
  order by q.cited_by_count desc, q.docket_no
  limit greatest(coalesce(p_limit, 100), 1);
$sql$;

revoke all on function public.mio_rank_eligible_briefs(int) from public, anon, authenticated;
grant execute on function public.mio_rank_eligible_briefs(int) to service_role;
-- Firm-staff read of challenged-ruling classifications with confidence filters.
create or replace function public.mio_search_brief_issues(
  p_category text default null,
  p_trial_action text default null,
  p_appellate_disposition text default null,
  p_overall_confidence text default null,
  p_needs_review boolean default null,
  p_q text default null,
  p_limit int default 200
)
returns table (
  media_version_id text, opinion_id text, docket_no text, issue_key text,
  brief_issue_reference text, category text, subcategory text, challenged_ruling text,
  trial_action text, appellate_disposition text, disposition_detail text,
  brief_pdf_pages int[], opinion_reference text, overall_confidence text,
  confidence jsonb, classified_at timestamptz,
  opinion_title text, opinion_court text, opinion_decided_on date,
  opinion_citation text, opinion_source_url text
)
language plpgsql stable security definer
set search_path = ''
as $sql$
begin
  if not exists (
    select 1 from auth.users u
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and lower(u.email) like '%@beveridgelawfirm.com'
  ) then
    raise exception 'Ruling classification research is restricted to verified firm accounts.'
      using errcode = '42501';
  end if;

  return query
  select
    i.media_version_id, i.opinion_id, i.docket_no, i.issue_key,
    i.brief_issue_reference, i.category, i.subcategory, i.challenged_ruling,
    i.trial_action, i.appellate_disposition, i.disposition_detail,
    i.brief_pdf_pages, i.opinion_reference, i.overall_confidence,
    i.confidence, i.classified_at,
    o.title, o.court, o.decided_on, o.citation, o.source_url
  from public.mio_tames_brief_issues i
  left join public.mio_texas_opinions o on o.id = i.opinion_id
  where (p_category is null or i.category = p_category)
    and (p_trial_action is null or i.trial_action = p_trial_action)
    and (p_appellate_disposition is null or i.appellate_disposition = p_appellate_disposition)
    and (p_overall_confidence is null or i.overall_confidence = p_overall_confidence)
    and (p_needs_review is null or p_needs_review = (i.overall_confidence in ('unassessed','red','orange')))
    and (p_q is null or i.challenged_ruling ilike '%' || p_q || '%' or i.subcategory ilike '%' || p_q || '%' or i.docket_no ilike '%' || p_q || '%')
  order by
    case i.overall_confidence when 'red' then 0 when 'orange' then 1 when 'unassessed' then 2 when 'yellow' then 3 else 4 end,
    i.classified_at desc nulls last
  limit least(coalesce(p_limit, 200), 500);
end;
$sql$;

revoke all on function public.mio_search_brief_issues(text,text,text,text,boolean,text,int) from public, anon;
grant execute on function public.mio_search_brief_issues(text,text,text,text,boolean,text,int) to authenticated;

-- Firm-staff confidence statistics rollup.
create or replace function public.mio_brief_confidence_stats_firm()
returns table (dimension text, key text, level text, cnt bigint)
language sql stable security definer
set search_path = ''
as $sql$
  select s.dimension, s.key, s.level, s.cnt from public.mio_tames_brief_confidence_stats() s;
$sql$;

revoke all on function public.mio_brief_confidence_stats_firm() from public, anon;
grant execute on function public.mio_brief_confidence_stats_firm() to authenticated;

-- Firm-staff latest worker run summary.
create or replace function public.mio_brief_run_latest_firm()
returns table (
  id uuid, status text, model text, started_at timestamptz, finished_at timestamptz,
  total_items int, completed_items int, failed_items int, skipped_items int,
  input_tokens bigint, output_tokens bigint, est_cost_usd numeric
)
language sql stable security definer
set search_path = ''
as $sql$
  select r.id, r.status, r.model, r.started_at, r.finished_at,
         r.total_items, r.completed_items, r.failed_items, r.skipped_items,
         r.input_tokens, r.output_tokens, r.est_cost_usd
  from public.mio_tames_brief_run r
  order by r.started_at desc
  limit 1;
$sql$;

revoke all on function public.mio_brief_run_latest_firm() from public, anon;
grant execute on function public.mio_brief_run_latest_firm() to authenticated;