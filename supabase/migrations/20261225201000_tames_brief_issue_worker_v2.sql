-- tames_brief_issue_worker_v2
-- Fix citation-ranking priority (prefer operative opening briefs over reply/
-- appendix briefs) and add the firm-staff gate to the stats/run read functions.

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
      case
        when b.event ilike '%amended%' or b.event ilike '%corrected%' then 0
        when b.event ilike 'brief filed%' or b.event ilike 'electronic brief filed%' then 1
        else 2
      end,
      b.filed_on desc nulls last
  ) q
  order by q.cited_by_count desc, q.docket_no
  limit greatest(coalesce(p_limit, 100), 1);
$sql$;

revoke all on function public.mio_rank_eligible_briefs(int) from public, anon, authenticated;
grant execute on function public.mio_rank_eligible_briefs(int) to service_role;
create or replace function public.mio_brief_confidence_stats_firm()
returns table (dimension text, key text, level text, cnt bigint)
language plpgsql stable security definer
set search_path = ''
as $sql$
begin
  if not exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null and lower(u.email) like '%@beveridgelawfirm.com'
  ) then
    raise exception 'Ruling classification research is restricted to verified firm accounts.' using errcode = '42501';
  end if;
  return query select s.dimension, s.key, s.level, s.cnt from public.mio_tames_brief_confidence_stats() s;
end;
$sql$;

revoke all on function public.mio_brief_confidence_stats_firm() from public, anon;
grant execute on function public.mio_brief_confidence_stats_firm() to authenticated;

create or replace function public.mio_brief_run_latest_firm()
returns table (
  id uuid, status text, model text, started_at timestamptz, finished_at timestamptz,
  total_items int, completed_items int, failed_items int, skipped_items int,
  input_tokens bigint, output_tokens bigint, est_cost_usd numeric
)
language plpgsql stable security definer
set search_path = ''
as $sql$
begin
  if not exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null and lower(u.email) like '%@beveridgelawfirm.com'
  ) then
    raise exception 'Ruling classification research is restricted to verified firm accounts.' using errcode = '42501';
  end if;
  return query
  select r.id, r.status, r.model, r.started_at, r.finished_at,
         r.total_items, r.completed_items, r.failed_items, r.skipped_items,
         r.input_tokens, r.output_tokens, r.est_cost_usd
  from public.mio_tames_brief_run r
  order by r.started_at desc
  limit 1;
end;
$sql$;

revoke all on function public.mio_brief_run_latest_firm() from public, anon;
grant execute on function public.mio_brief_run_latest_firm() to authenticated;