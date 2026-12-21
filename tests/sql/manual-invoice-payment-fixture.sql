-- Isolated PostgreSQL fixture ONLY. Never run this schema in production.
create schema auth;
create role authenticated;
create role anon;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table public.mio_invoices(id uuid primary key,user_id uuid not null,invoice_number text not null,
 invoice_type text not null, matter_id text not null,client_id text,client_name text,status text not null,
 total numeric not null,amount_paid numeric not null,balance numeric not null,updated_at timestamptz default now());
create table public.mio_invoice_events(id uuid primary key,invoice_id uuid not null references public.mio_invoices(id),user_id uuid not null,
 event_type text not null,amount numeric,details jsonb not null,occurred_at timestamptz not null);
create table public.case_mio_user_state(user_id uuid not null,key text not null,json_value jsonb,raw_value text,origin text,updated_at timestamptz default now(),primary key(user_id,key));
grant usage on schema auth,public to authenticated,anon;
grant select,insert,update on public.mio_invoices,public.mio_invoice_events,public.case_mio_user_state to authenticated;
alter table public.mio_invoices enable row level security;
alter table public.mio_invoice_events enable row level security;
alter table public.case_mio_user_state enable row level security;
create policy fixture_invoice_own on public.mio_invoices to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
create policy fixture_event_own on public.mio_invoice_events to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
create policy fixture_state_own on public.case_mio_user_state to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
insert into public.mio_invoices(id,user_id,invoice_number,invoice_type,matter_id,client_id,client_name,status,total,amount_paid,balance)
values
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','FIXTURE-001','services','m','c','Synthetic','outstanding',575,0,575),
 ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','FIXTURE-002','trust_request','m','c','Synthetic','outstanding',3500,0,3500),
 ('10000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','FIXTURE-003','services','z','z','Synthetic other','outstanding',300,0,300),
 ('10000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000001','FIXTURE-004','services','m','c','Synthetic','draft',100,0,100),
 ('10000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000001','FIXTURE-005','trust_request','m','c','Synthetic','outstanding',100,0,100);
