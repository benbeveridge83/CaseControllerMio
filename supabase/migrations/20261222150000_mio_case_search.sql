create function public.mio_case_search(
  p_queries text[], p_courts text[], p_topics text[], p_types text[],
  p_from_year integer, p_to_year integer, p_sort text, p_offset integer, p_limit integer
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $sql$
declare
  q tsquery;
  step text;
  current_query tsquery;
  topic_query tsquery;
  topic text;
  topic_terms text;
begin
  if not exists (select 1 from auth.users u where u.id=auth.uid()
    and u.email_confirmed_at is not null and lower(u.email) like '%@beveridgelawfirm.com') then
    raise exception 'Case Search is restricted to verified firm accounts.' using errcode='42501';
  end if;
  if coalesce(cardinality(p_queries),0)>12 or p_limit is null or p_limit not between 1 and 50
    or p_offset is null or p_offset<0 or p_offset>10000000
    or p_sort is null or p_sort not in ('relevance','newest','oldest')
    or (p_from_year is not null and p_from_year not between 1840 and 9999)
    or (p_to_year is not null and p_to_year not between 1840 and 9999)
    or p_from_year>p_to_year then
    raise exception 'Invalid search parameters.' using errcode='22023';
  end if;
  foreach step in array coalesce(p_queries,array[]::text[]) loop
    if step is null or length(step)>6000 then raise exception 'Search expression too long.' using errcode='22023'; end if;
    current_query := to_tsquery('english',step);
    if numnode(current_query)=0 then raise exception 'Search step contains no indexed terms.' using errcode='22023'; end if;
    q := case when q is null then current_query else q && current_query end;
  end loop;
  foreach topic in array coalesce(p_topics,array[]::text[]) loop
    topic_terms := case topic
      when 'family' then '"family code" OR divorce OR SAPCR OR "child support" OR conservatorship OR custody OR adoption OR "parental rights" OR "marital property" OR "protective order"'
      when 'criminal' then '"penal code" OR "criminal procedure" OR "criminal conviction" OR felony OR misdemeanor OR indictment OR "habeas corpus"'
      when 'injury' then '"personal injury" OR negligence OR "wrongful death" OR "premises liability" OR malpractice OR "bodily injury" OR "products liability"'
      when 'contract' then '"breach of contract" OR "contract formation" OR partnership OR shareholder OR "fiduciary duty" OR "business organizations code"'
      when 'property' then '"real property" OR easement OR foreclosure OR "adverse possession" OR "property code" OR "quiet title"'
      when 'probate' then 'probate OR "estates code" OR testamentary OR intestate OR executor OR guardianship'
      when 'employment' then '"employment discrimination" OR "wrongful termination" OR "labor code" OR "workers compensation" OR retaliation OR "noncompete"'
      when 'procedure' then '"civil procedure" OR "appellate procedure" OR "summary judgment" OR jurisdiction OR mandamus OR "standard of review"'
    end;
    if topic_terms is null then raise exception 'Unknown practice area.' using errcode='22023'; end if;
    current_query := websearch_to_tsquery('english',topic_terms);
    topic_query := case when topic_query is null then current_query else topic_query || current_query end;
  end loop;
  return (
    with hits as materialized (
      select o.id,o.decided_on,case when q is null then 0::real else ts_rank_cd(o.search_vector,q,32) end as rank
      from public.mio_texas_opinions o
      where (q is null or o.search_vector @@ q)
        and (topic_query is null or o.search_vector @@ topic_query)
        and (coalesce(cardinality(p_courts),0)=0 or o.court=any(p_courts))
        and (coalesce(cardinality(p_types),0)=0 or o.opinion_type=any(p_types))
        and (p_from_year is null or o.decided_on>=make_date(p_from_year,1,1))
        and (p_to_year is null or o.decided_on<=make_date(p_to_year,12,31))
    ), page as (
      select h.* from hits h order by
        case when p_sort='relevance' then h.rank end desc,
        case when p_sort='oldest' then h.decided_on end asc,
        h.decided_on desc,h.id
      offset p_offset limit p_limit
    ), results as (
      select p.rank,o.id,o.title,o.court,o.decided_on,o.citation,o.source_url,o.opinion_type,
        case when q is null and topic_query is null then left(o.body,900)
          else left(ts_headline('english',o.body,coalesce(q,topic_query),
            'MaxFragments=3, MinWords=15, MaxWords=60, StartSel=[[, StopSel=]], FragmentDelimiter= […] '),2500) end as excerpt
      from page p join public.mio_texas_opinions o on o.id=p.id
    )
    select jsonb_build_object('total',(select count(*) from hits),'rows',coalesce(
      (select jsonb_agg(to_jsonb(r) order by case when p_sort='relevance' then r.rank end desc,
        case when p_sort='oldest' then r.decided_on end asc,r.decided_on desc,r.id) from results r),'[]'::jsonb))
  );
end;
$sql$;
revoke all on function public.mio_case_search(text[],text[],text[],text[],integer,integer,text,integer,integer) from public,anon;
grant execute on function public.mio_case_search(text[],text[],text[],text[],integer,integer,text,integer,integer) to authenticated;

create function public.mio_case_search_catalog() returns jsonb
language plpgsql stable security definer set search_path=''
as $sql$
begin
  if not exists (select 1 from auth.users u where u.id=auth.uid()
    and u.email_confirmed_at is not null and lower(u.email) like '%@beveridgelawfirm.com') then
    raise exception 'Case Search is restricted to verified firm accounts.' using errcode='42501';
  end if;
  return (select jsonb_build_object('total',count(*),'courts',array_agg(distinct court),
    'types',array_agg(distinct opinion_type),'firstYear',extract(year from min(decided_on)),
    'lastYear',extract(year from max(decided_on))) from public.mio_texas_opinions);
end;
$sql$;
revoke all on function public.mio_case_search_catalog() from public,anon;
grant execute on function public.mio_case_search_catalog() to authenticated;

-- Common Texas and federal reporter citations. Candidate relationships only:
-- no citator treatment or citation edges are supplied by the source import.
create function public.mio_case_reporter_keys(value text) returns text[]
language sql immutable set search_path = ''
as $sql$
  select coalesce(array_agg(distinct lower(regexp_replace(m[1], '[^a-zA-Z0-9]', '', 'g'))),array[]::text[])
  from regexp_matches(coalesce(value,''), '([0-9]{1,4}\s+(?:S\.?\s*W\.?\s*(?:2d|3d)?|S\.?\s*Ct\.?|U\.?\s*S\.?|F\.?\s*(?:2d|3d|4th|Supp\.?\s*(?:2d|3d)?)?)\s*[0-9]{1,5})\y','gi') m
$sql$;
create index mio_case_reporter_keys_idx on public.mio_texas_opinions using gin (public.mio_case_reporter_keys(citation));

create function public.mio_case_search_opinion(p_id text, p_queries text[]) returns jsonb
language plpgsql stable security definer set search_path=''
as $sql$
declare q tsquery; step text; t tsquery; result jsonb;
begin
  if not exists (select 1 from auth.users u where u.id=auth.uid()
    and u.email_confirmed_at is not null and lower(u.email) like '%@beveridgelawfirm.com') then
    raise exception 'Case Search is restricted to verified firm accounts.' using errcode='42501';
  end if;
  if coalesce(cardinality(p_queries),0)>12 then raise exception 'Too many search steps.'; end if;
  foreach step in array coalesce(p_queries,array[]::text[]) loop
    if step is null or length(step)>6000 then raise exception 'Search expression too long.'; end if;
    t:=to_tsquery('english',step);
    q:=case when q is null then t else q && t end;
  end loop;
  select jsonb_build_object('id',o.id,'title',o.title,'court',o.court,'citation',o.citation,
    'source_url',o.source_url,'decided_on',o.decided_on,'opinion_type',o.opinion_type,'body',o.body,
    'highlighted',case when q is null then o.body else ts_headline('english',o.body,q,
      'HighlightAll=true, StartSel=[[, StopSel=]]') end)
  into result from public.mio_texas_opinions o where o.id=p_id;
  return result;
end;
$sql$;
revoke all on function public.mio_case_search_opinion(text,text[]) from public,anon;
grant execute on function public.mio_case_search_opinion(text,text[]) to authenticated;

create function public.mio_case_search_citations(p_id text, p_direction text, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path=''
as $sql$
declare keys text[]; source_text text; phrase text; q tsquery; t tsquery;
begin
  if not exists (select 1 from auth.users u where u.id=auth.uid()
    and u.email_confirmed_at is not null and lower(u.email) like '%@beveridgelawfirm.com') then
    raise exception 'Case Search is restricted to verified firm accounts.' using errcode='42501';
  end if;
  if p_direction not in ('cites','cited_by') or p_offset is null or p_offset<0 then raise exception 'Invalid citation request.'; end if;
  select case when p_direction='cites' then body else citation end into source_text
    from public.mio_texas_opinions where id=p_id;
  keys:=public.mio_case_reporter_keys(source_text);
  if p_direction='cited_by' then
    -- Indexed candidate retrieval by reporter and page numbers. Verify reporter keys
    -- against the candidate body so unrelated citations are not reported as matches.
    for phrase in select m[1] || ' ' || m[2] from regexp_matches(coalesce(source_text,''),'([0-9]{1,4})\s+(?:S\.?\s*W\.?\s*(?:2d|3d)?|S\.?\s*Ct\.?|U\.?\s*S\.?|F\.?\s*(?:2d|3d|4th|Supp\.?\s*(?:2d|3d)?)?)\s*([0-9]{1,5})\y','gi') m loop
      t:=plainto_tsquery('english',phrase);
      q:=case when q is null then t else q || t end;
    end loop;
  end if;
  return (
    with hits as materialized (
      select o.id,o.title,o.citation,o.court,o.decided_on,o.source_url,o.opinion_type
      from public.mio_texas_opinions o
      where o.id<>p_id and cardinality(keys)>0 and (
        (p_direction='cites' and public.mio_case_reporter_keys(o.citation) && keys)
        or (p_direction='cited_by' and q is not null and o.search_vector @@ q and public.mio_case_reporter_keys(o.body) && keys)
      )
    ), page as (select * from hits order by decided_on desc,id offset p_offset limit 25)
    select jsonb_build_object('total',(select count(*) from hits),'rows',coalesce(
      (select jsonb_agg(to_jsonb(p) order by p.decided_on desc,p.id) from page p),'[]'::jsonb))
  );
end;
$sql$;
revoke all on function public.mio_case_search_citations(text,text,integer) from public,anon;
grant execute on function public.mio_case_search_citations(text,text,integer) to authenticated;
