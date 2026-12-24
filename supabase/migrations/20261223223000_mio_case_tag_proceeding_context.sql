-- Family-law habeas tags require an original-proceeding caption or explicit procedural context.
create function public.mio_family_case_tags_context(body text,title text,court text) returns text[] language sql immutable set search_path='' as $$
  select case when court='Texas Court of Criminal Appeals' then array[]::text[] else
    array(select t from unnest(public.mio_family_case_tags(to_tsvector('english',left(body,6000)))) t
      where t not like 'habeas_%' or title ~* '^\s*(in re\y|in the (interest|matter) of\y|ex parte\y)' or
      to_tsvector('english',left(body,1800)) @@ websearch_to_tsquery('english','"original proceeding" OR "relator seeks" OR "relator petitions"')) end;
$$;
revoke all on function public.mio_family_case_tags_context(text,text,text) from public,anon,authenticated;

-- Limit suggested classifications to the opening procedural context (first 6,000 characters).
create or replace function public.mio_legal_search(
  p_queries text[], p_courts text[], p_topics text[], p_types text[],
  p_from_year integer, p_to_year integer, p_sort text, p_offset integer, p_limit integer,
  p_sources text[], p_collections text[]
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
  tag_query tsquery;
  tag text;
  selected_tags text[] := array[]::text[];
begin
  if not exists (select 1 from auth.users u where u.id=auth.uid()
    and u.email_confirmed_at is not null and lower(u.email) like '%@beveridgelawfirm.com') then
    raise exception 'Case Search is restricted to verified firm accounts.' using errcode='42501';
  end if;
  if coalesce(cardinality(p_sources),0)=0 or not (p_sources <@ array['case','statute','rule','constitution','regulation','other','private']::text[]) then
    raise exception 'Select at least one valid document type.' using errcode='22023';
  end if;
  if coalesce(cardinality(p_queries),0)>12 or p_limit is null or p_limit not between 1 and 50
    or p_offset is null or p_offset<0 or p_offset>10000000
    or p_sort is null or p_sort not in ('relevance','newest','oldest','most_cited')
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
  foreach tag in array coalesce(p_collections,array[]::text[]) loop
    if tag like 'tag:%' then
      selected_tags:=array_append(selected_tags,substring(tag from 5));
      current_query:=public.mio_family_case_tag_query(substring(tag from 5));
      if current_query is null then raise exception 'Invalid case tag.' using errcode='22023'; end if;
      tag_query:=case when tag_query is null then current_query else tag_query || current_query end;
    end if;
  end loop;
  return (
    with hits as materialized (
      select 'case'::text as source_type,o.id,o.decided_on,case when q is null then 0::real else ts_rank_cd(o.search_vector,q,32) end as rank, c.cited_by_count
      from public.mio_texas_opinions o left join public.mio_case_citation_stats c on c.opinion_id=o.id
      where 'case'=any(p_sources)
        and (q is null or o.search_vector @@ q)
        and (topic_query is null or o.search_vector @@ topic_query)
        and (tag_query is null or (o.search_vector @@ tag_query and public.mio_family_case_tags_context(o.body,o.title,o.court) && selected_tags))
        and (coalesce(cardinality(p_courts),0)=0 or o.court=any(p_courts))
        and (coalesce(cardinality(p_types),0)=0 or o.opinion_type=any(p_types))
        and (p_from_year is null or o.decided_on>=make_date(p_from_year,1,1))
        and (p_to_year is null or o.decided_on<=make_date(p_to_year,12,31))
      union all
      select a.authority_type,a.id,a.effective_date,case when q is null then 0::real else ts_rank_cd(a.search_vector,q,32) end,null::integer
      from public.mio_texas_legal_authorities a
      where a.authority_type=any(p_sources)
        and (q is null or a.search_vector @@ q)
        and (topic_query is null or a.search_vector @@ topic_query or (a.code='FA' and 'family'=any(p_topics))
          or (a.code in ('PE','CR') and 'criminal'=any(p_topics))
          or (a.code in ('CP','TRCP','TRAP','TRE') and 'procedure'=any(p_topics))
          or (a.code='PR' and 'property'=any(p_topics))
          or (a.code='ES' and 'probate'=any(p_topics))
          or (a.code='LA' and 'employment'=any(p_topics))
          or (a.code in ('BO','BC') and 'contract'=any(p_topics)))
        and (not exists(select 1 from unnest(coalesce(p_collections,array[]::text[])) c where c not like 'private:%' and c not like 'tag:%') or a.code=any(p_collections))
      union all
      select 'private'::text,x.id::text,null::date,case when q is null then 0::real else ts_rank_cd(x.search_vector,q,32) end,null::integer
      from public.mio_research_pages x join public.mio_research_documents d on d.id=x.document_id and d.owner_id=x.owner_id
      where 'private'=any(p_sources) and d.ready and x.owner_id=auth.uid()
        and (q is null or (x.search_vector || to_tsvector('english',d.title||' '||d.related_case||' '||d.issues||' '||d.requested_relief)) @@ q)
        and (topic_query is null or x.search_vector @@ topic_query)
        and (not exists(select 1 from unnest(coalesce(p_collections,array[]::text[])) c where c like 'private:%') or ('private:'||d.id::text)=any(p_collections))
    ), page as (
      select h.* from hits h order by
        case when p_sort='most_cited' then h.cited_by_count end desc nulls last,
        case when p_sort='relevance' then h.rank end desc,
        case when p_sort='oldest' then h.decided_on end asc nulls last,
        h.decided_on desc nulls last,h.source_type,h.id
      offset p_offset limit p_limit
    ), documents as (
      select p.rank,o.id,o.title,o.court,o.decided_on,o.citation,o.source_url,o.opinion_type,p.source_type,null::text as collection,o.body,null::text as source_edition,null::date as source_version_date,p.cited_by_count,c.cites_count,c.snapshot_date as citation_snapshot,public.mio_family_case_tags_context(o.body,o.title,o.court) as case_tags
      from page p join public.mio_texas_opinions o on p.source_type='case' and o.id=p.id left join public.mio_case_citation_stats c on c.opinion_id=o.id
      union all
      select p.rank,a.id,a.title,null::text,a.effective_date,a.citation,a.source_url,null::text,a.authority_type,a.code,a.body,a.source_edition,a.source_version_date,null::integer,null::integer,null::date,array[]::text[]
      from page p join public.mio_texas_legal_authorities a on p.source_type=a.authority_type and a.id=p.id
      union all
      select p.rank,x.id::text,d.title||' — page '||x.page_number,null::text,null::date,d.category||', PDF p. '||x.page_number,null::text,null::text,'private'::text,'private:'||d.id::text,x.body,'User-uploaded secondary material'::text,null::date,null::integer,null::integer,null::date,array[]::text[]
      from page p join public.mio_research_pages x on p.source_type='private' and x.id::text=p.id
      join public.mio_research_documents d on d.id=x.document_id and d.owner_id=x.owner_id
      where x.owner_id=auth.uid() and d.ready
    ), results as (
      select d.rank,d.id,d.title,d.court,d.decided_on,d.citation,d.source_url,d.opinion_type,d.source_type,d.collection,d.source_edition,d.source_version_date,d.cited_by_count,d.cites_count,d.citation_snapshot,d.case_tags,
        case when q is null and topic_query is null then left(d.body,900)
          else left(ts_headline('english',d.body,coalesce(q,topic_query),
            'MaxFragments=3, MinWords=15, MaxWords=60, StartSel=[[, StopSel=]], FragmentDelimiter= […] '),2500) end as excerpt
      from documents d
    )
    select jsonb_build_object('total',(select count(*) from hits),'rows',coalesce(
      (select jsonb_agg(to_jsonb(r) order by case when p_sort='most_cited' then r.cited_by_count end desc nulls last,case when p_sort='relevance' then r.rank end desc,
        case when p_sort='oldest' then r.decided_on end asc nulls last,r.decided_on desc nulls last,r.source_type,r.id) from results r),'[]'::jsonb))
  );
end;
$sql$;
revoke all on function public.mio_legal_search(text[],text[],text[],text[],integer,integer,text,integer,integer,text[],text[]) from public,anon;
grant execute on function public.mio_legal_search(text[],text[],text[],text[],integer,integer,text,integer,integer,text[],text[]) to authenticated;


create or replace function public.mio_legal_search_document(p_id text,p_source_type text,p_queries text[]) returns jsonb
language plpgsql stable security definer set search_path=''
as $sql$
declare q tsquery; step text; t tsquery; result jsonb;
begin
  if p_source_type='case' then
    result:=public.mio_case_search_opinion(p_id,p_queries);
    if result is null then return null; end if;
    return result || (select jsonb_build_object('source_type','case','cited_by_count',c.cited_by_count,'cites_count',c.cites_count,'citation_snapshot',c.snapshot_date,'case_tags',public.mio_family_case_tags_context(o.body,o.title,o.court))
      from public.mio_texas_opinions o left join public.mio_case_citation_stats c on c.opinion_id=o.id where o.id=p_id);
  end if;
  if not exists (select 1 from auth.users u where u.id=auth.uid()
    and u.email_confirmed_at is not null and lower(u.email) like '%@beveridgelawfirm.com') then
    raise exception 'Legal Search is restricted to verified firm accounts.' using errcode='42501';
  end if;
  if coalesce(cardinality(p_queries),0)>12 then raise exception 'Too many search steps.'; end if;
  foreach step in array coalesce(p_queries,array[]::text[]) loop
    if step is null or length(step)>6000 then raise exception 'Search expression too long.'; end if;
    t:=to_tsquery('english',step);
    q:=case when q is null then t else q && t end;
  end loop;
  if p_source_type='private' then
    select jsonb_build_object('id',x.id,'title',d.title||' — page '||x.page_number,'collection','private:'||d.id::text,'citation',d.category||', PDF p. '||x.page_number,
      'source_type','private','body',x.body,'storage_path',d.storage_path,'page_number',x.page_number,'file_name',d.file_name,'related_case',d.related_case,'issues',d.issues,'requested_relief',d.requested_relief,
      'highlighted',case when q is null then x.body else ts_headline('english',x.body,q,'HighlightAll=true, StartSel=[[, StopSel=]]') end)
    into result from public.mio_research_pages x join public.mio_research_documents d on d.id=x.document_id and d.owner_id=x.owner_id
    where x.id::text=p_id and x.owner_id=auth.uid() and d.ready;
    return result;
  end if;
  select jsonb_build_object('id',a.id,'title',a.title,'collection',a.code,'citation',a.citation,
    'source_url',a.source_url,'decided_on',a.effective_date,'source_type',a.authority_type,'body',a.body,'source_edition',a.source_edition,'source_version_date',a.source_version_date,
    'highlighted',case when q is null then a.body else ts_headline('english',a.body,q,
      'HighlightAll=true, StartSel=[[, StopSel=]]') end)
  into result from public.mio_texas_legal_authorities a where a.id=p_id and a.authority_type=p_source_type;
  return result;
end;
$sql$;
revoke all on function public.mio_legal_search_document(text,text,text[]) from public,anon;
grant execute on function public.mio_legal_search_document(text,text,text[]) to authenticated;

