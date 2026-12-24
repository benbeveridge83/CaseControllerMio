-- User-owned research library: private documents and per-page text.
create table public.mio_research_documents (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 title text not null check (length(title) between 1 and 240),
 category text not null check (category in ('CLE / seminar','Bar article','Legislative update','Appellate brief','Other')),
 related_case text not null default '' check(length(related_case)<=300),
 issues text not null default '' check(length(issues)<=3000),
 requested_relief text not null default '' check(length(requested_relief)<=3000),
 file_name text not null check (length(file_name) between 1 and 255),
 storage_path text not null,
 page_count integer not null check (page_count between 1 and 500),
 created_at timestamptz not null default now(),
 ready boolean not null default false,
 unique(id,owner_id),
 check(storage_path=owner_id::text||'/'||id::text||'.pdf')
);
create table public.mio_research_pages (
 id uuid primary key default gen_random_uuid(),
 document_id uuid not null,
 owner_id uuid not null default auth.uid(),
 page_number integer not null check(page_number between 1 and 500),
 body text not null check(length(body)<=150000),
 search_vector tsvector generated always as (to_tsvector('english',body)) stored,
 foreign key(document_id,owner_id) references public.mio_research_documents(id,owner_id) on delete cascade,
 unique(document_id,page_number)
);
create index mio_research_pages_search_idx on public.mio_research_pages using gin(search_vector);
create index mio_research_documents_owner_idx on public.mio_research_documents(owner_id);
create index mio_research_pages_owner_idx on public.mio_research_pages(owner_id);
alter table public.mio_research_documents enable row level security;
alter table public.mio_research_pages enable row level security;
revoke all on public.mio_research_documents,public.mio_research_pages from public,anon;
grant select,insert,update,delete on public.mio_research_documents to authenticated;
grant select,insert,delete on public.mio_research_pages to authenticated;
create policy mio_research_documents_owner on public.mio_research_documents for all to authenticated using (owner_id=(select auth.uid())) with check (owner_id=(select auth.uid()));
create policy mio_research_pages_owner on public.mio_research_pages for all to authenticated using (owner_id=(select auth.uid())) with check (owner_id=(select auth.uid()));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('mio-private-research','mio-private-research',false,20971520,array['application/pdf']) on conflict(id) do nothing;
create policy mio_research_files_read on storage.objects for select to authenticated using (bucket_id='mio-private-research' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy mio_research_files_insert on storage.objects for insert to authenticated with check (bucket_id='mio-private-research' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy mio_research_files_delete on storage.objects for delete to authenticated using (bucket_id='mio-private-research' and (storage.foldername(name))[1]=(select auth.uid())::text);

-- Unified search over the already populated Texas authority table and opinion index.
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
      select 'case'::text as source_type,o.id,o.decided_on,case when q is null then 0::real else ts_rank_cd(o.search_vector,q,32) end as rank
      from public.mio_texas_opinions o
      where 'case'=any(p_sources)
        and (q is null or o.search_vector @@ q)
        and (topic_query is null or o.search_vector @@ topic_query)
        and (coalesce(cardinality(p_courts),0)=0 or o.court=any(p_courts))
        and (coalesce(cardinality(p_types),0)=0 or o.opinion_type=any(p_types))
        and (p_from_year is null or o.decided_on>=make_date(p_from_year,1,1))
        and (p_to_year is null or o.decided_on<=make_date(p_to_year,12,31))
      union all
      select a.authority_type,a.id,a.effective_date,case when q is null then 0::real else ts_rank_cd(a.search_vector,q,32) end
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
        and (not exists(select 1 from unnest(coalesce(p_collections,array[]::text[])) c where c not like 'private:%') or a.code=any(p_collections))
      union all
      select 'private'::text,x.id::text,null::date,case when q is null then 0::real else ts_rank_cd(x.search_vector,q,32) end
      from public.mio_research_pages x join public.mio_research_documents d on d.id=x.document_id and d.owner_id=x.owner_id
      where 'private'=any(p_sources) and d.ready and x.owner_id=auth.uid()
        and (q is null or (x.search_vector || to_tsvector('english',d.title||' '||d.related_case||' '||d.issues||' '||d.requested_relief)) @@ q)
        and (topic_query is null or x.search_vector @@ topic_query)
        and (not exists(select 1 from unnest(coalesce(p_collections,array[]::text[])) c where c like 'private:%') or ('private:'||d.id::text)=any(p_collections))
    ), page as (
      select h.* from hits h order by
        case when p_sort='relevance' then h.rank end desc,
        case when p_sort='oldest' then h.decided_on end asc nulls last,
        h.decided_on desc nulls last,h.source_type,h.id
      offset p_offset limit p_limit
    ), documents as (
      select p.rank,o.id,o.title,o.court,o.decided_on,o.citation,o.source_url,o.opinion_type,p.source_type,null::text as collection,o.body,null::text as source_edition,null::date as source_version_date
      from page p join public.mio_texas_opinions o on p.source_type='case' and o.id=p.id
      union all
      select p.rank,a.id,a.title,null::text,a.effective_date,a.citation,a.source_url,null::text,a.authority_type,a.code,a.body,a.source_edition,a.source_version_date
      from page p join public.mio_texas_legal_authorities a on p.source_type=a.authority_type and a.id=p.id
      union all
      select p.rank,x.id::text,d.title||' — page '||x.page_number,null::text,null::date,d.category||', PDF p. '||x.page_number,null::text,null::text,'private'::text,'private:'||d.id::text,x.body,'User-uploaded secondary material'::text,null::date
      from page p join public.mio_research_pages x on p.source_type='private' and x.id::text=p.id
      join public.mio_research_documents d on d.id=x.document_id and d.owner_id=x.owner_id
      where x.owner_id=auth.uid() and d.ready
    ), results as (
      select d.rank,d.id,d.title,d.court,d.decided_on,d.citation,d.source_url,d.opinion_type,d.source_type,d.collection,d.source_edition,d.source_version_date,
        case when q is null and topic_query is null then left(d.body,900)
          else left(ts_headline('english',d.body,coalesce(q,topic_query),
            'MaxFragments=3, MinWords=15, MaxWords=60, StartSel=[[, StopSel=]], FragmentDelimiter= […] '),2500) end as excerpt
      from documents d
    )
    select jsonb_build_object('total',(select count(*) from hits),'rows',coalesce(
      (select jsonb_agg(to_jsonb(r) order by case when p_sort='relevance' then r.rank end desc,
        case when p_sort='oldest' then r.decided_on end asc nulls last,r.decided_on desc nulls last,r.source_type,r.id) from results r),'[]'::jsonb))
  );
end;
$sql$;
revoke all on function public.mio_legal_search(text[],text[],text[],text[],integer,integer,text,integer,integer,text[],text[]) from public,anon;
grant execute on function public.mio_legal_search(text[],text[],text[],text[],integer,integer,text,integer,integer,text[],text[]) to authenticated;


create or replace function public.mio_legal_search_catalog() returns jsonb
language plpgsql stable security definer set search_path=''
as $sql$
declare base jsonb; extra jsonb;
begin
  base:=public.mio_case_search_catalog();
  select jsonb_build_object('authorityTotal',count(*),'collections',coalesce(jsonb_agg(distinct code order by code),'[]'::jsonb),
    'sourceCounts',coalesce((select jsonb_object_agg(authority_type,n) from (select authority_type,count(*) n from public.mio_texas_legal_authorities group by authority_type) counts),'{}'::jsonb)) into extra
    from public.mio_texas_legal_authorities;
  return base || extra || jsonb_build_object('courtCoverage',coalesce((select jsonb_agg(to_jsonb(c) order by court) from (select court,count(*) as opinions,min(decided_on) as earliest,max(decided_on) as latest,count(*) filter(where citation is not null and citation<>'') as with_citations from public.mio_texas_opinions group by court) c),'[]'::jsonb),'privateDocuments',
    coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'category',category,'page_count',page_count,'related_case',related_case,'issues',issues,'requested_relief',requested_relief) order by title) from public.mio_research_documents where owner_id=auth.uid() and ready),'[]'::jsonb));
end;
$sql$;
revoke all on function public.mio_legal_search_catalog() from public,anon;
grant execute on function public.mio_legal_search_catalog() to authenticated;

create or replace function public.mio_legal_search_document(p_id text,p_source_type text,p_queries text[]) returns jsonb
language plpgsql stable security definer set search_path=''
as $sql$
declare q tsquery; step text; t tsquery; result jsonb;
begin
  if p_source_type='case' then return public.mio_case_search_opinion(p_id,p_queries) || jsonb_build_object('source_type','case'); end if;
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
