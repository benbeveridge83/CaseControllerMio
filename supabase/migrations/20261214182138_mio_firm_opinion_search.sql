create function public.mio_search_firm_texas_opinions(keywords text, loose boolean default false)
returns table (
  id text, court text, decided_on date, title text, citation text,
  source_url text, opinion_type text, excerpt text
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
    raise exception 'Texas Case Research is restricted to verified firm accounts.' using errcode = '42501';
  end if;
  return query select s.* from public.mio_search_texas_opinions(keywords, loose) s;
end;
$sql$;
revoke all on function public.mio_search_firm_texas_opinions(text, boolean) from public, anon;
grant execute on function public.mio_search_firm_texas_opinions(text, boolean) to authenticated;
