create table public.mio_texas_opinions (
  id text primary key,
  court text not null,
  decided_on date not null,
  title text not null,
  citation text,
  source_url text not null check (source_url ~ '^https://(www\.courtlistener\.com|www\.txcourts\.gov|search\.txcourts\.gov)/'),
  opinion_type text not null,
  body text not null check (length(body) > 100),
  search_vector tsvector generated always as (
    setweight(to_tsvector('english', title || ' ' || coalesce(citation, '')), 'A')
    || setweight(to_tsvector('english', body), 'B')
  ) stored
);
alter table public.mio_texas_opinions enable row level security;
revoke all on public.mio_texas_opinions from public, anon, authenticated;
grant select, insert, update on public.mio_texas_opinions to service_role;
create index mio_texas_opinions_search_idx on public.mio_texas_opinions using gin (search_vector);
create index mio_texas_opinions_court_date_idx on public.mio_texas_opinions (court, decided_on desc);

create function public.mio_search_texas_opinions(keywords text, loose boolean default false)
returns table (
  id text, court text, decided_on date, title text, citation text,
  source_url text, opinion_type text, excerpt text
)
language sql stable security invoker
set search_path = ''
as $sql$
  with request as (
    select case when loose then
      websearch_to_tsquery('english', regexp_replace(trim(left(keywords, 320)), '\s+', ' OR ', 'g'))
      else websearch_to_tsquery('english', left(keywords, 320)) end as query
  ), hits as materialized (
    select o.*, r.query from public.mio_texas_opinions o cross join request r
    where numnode(r.query) > 0 and o.search_vector @@ r.query
    order by ts_rank_cd(o.search_vector, r.query, 32) desc, o.decided_on desc, o.id
    limit 10
  )
  select h.id, h.court, h.decided_on, h.title, h.citation, h.source_url, h.opinion_type,
    left(ts_headline('english', h.body, h.query,
      'MaxFragments=5, MinWords=22, MaxWords=75, StartSel=[[, StopSel=]], FragmentDelimiter= […] '), 4200)
  from hits h
  order by ts_rank_cd(h.search_vector, h.query, 32) desc, h.decided_on desc, h.id
$sql$;
revoke all on function public.mio_search_texas_opinions(text, boolean) from public, anon, authenticated;
grant execute on function public.mio_search_texas_opinions(text, boolean) to service_role;
