-- tames_brief_issue_worker_v3
-- Eligibility is independent of pre-indexed text: a verified, accessible
-- source_url is sufficient. Only PRINCIPAL (opening/amended/corrected) appellant
-- briefs are ranked, and dockets that already have a completed review are
-- excluded. Matches the corrected live function (create-or-replace, principal
-- brief filter, completed-docket exclusion).

create or replace function public.mio_rank_eligible_briefs(p_limit int default 100)
returns table (
  media_version_id text,
  docket_no text,
  event text,
  party text,
  source_url text,
  opinion_id text,
  cited_by_count int,
  page_count int,
  issue_heading_pages int[],
  argument_heading_pages int[],
  prayer_heading_pages int[]
)
language sql stable security definer
set search_path = ''
as $sql$
  select q.media_version_id, q.docket_no, q.event, q.party, q.source_url, q.opinion_id,
         q.cited_by_count, q.page_count, q.issue_heading_pages, q.argument_heading_pages, q.prayer_heading_pages
  from (
    select distinct on (b.docket_no)
      b.media_version_id, b.docket_no, b.event, b.party, b.source_url, d.opinion_id,
      coalesce(s.cited_by_count, 0)::int as cited_by_count,
      b.page_count, b.issue_heading_pages, b.argument_heading_pages, b.prayer_heading_pages
    from public.mio_tames_appellate_briefs b
    join public.mio_tames_docket_opinions d on d.docket_no = b.docket_no
    left join public.mio_case_citation_stats s on s.opinion_id = d.opinion_id
    where b.party = 'Appellant'
      and (b.retrieval_status = 'verified' or b.sha256 is not null)
      and b.source_url is not null and b.source_url <> ''
      and (b.event ilike '%amended%'
           or b.event ilike '%corrected%'
           or b.event ilike 'brief filed%'
           or b.event ilike 'electronic brief filed%')
      and not exists (
        select 1
        from public.mio_tames_appellate_briefs b2
        join public.mio_tames_brief_issue_reviews r on r.media_version_id = b2.media_version_id
        where b2.docket_no = b.docket_no and r.review_status = 'complete'
      )
    order by b.docket_no,
      case
        when b.event ilike '%amended%' or b.event ilike '%corrected%' then 0
        else 1
      end,
      b.filed_on desc nulls last
  ) q
  order by q.cited_by_count desc, q.docket_no
  limit greatest(coalesce(p_limit, 100), 1);
$sql$;

revoke all on function public.mio_rank_eligible_briefs(int) from public, anon, authenticated;
grant execute on function public.mio_rank_eligible_briefs(int) to service_role;