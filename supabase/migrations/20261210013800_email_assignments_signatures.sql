create table public.mio_email_assignments (
 user_id uuid not null references auth.users(id), message_key text not null,
 matter_mode text not null default 'auto' check(matter_mode in ('auto','manual')),
 matter_id uuid references public.matters(id) on delete set null,
 sender_mode text not null default 'auto' check(sender_mode in ('auto','manual')),
 sender_ref text not null default '', updated_at timestamptz not null default now(),
 primary key(user_id,message_key)
);
alter table public.mio_email_assignments enable row level security;
grant select,insert,update,delete on public.mio_email_assignments to authenticated;
create policy email_assignment_owner on public.mio_email_assignments for all to authenticated
 using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
-- Shared by sending address across all firm workflows, independent of who initiates them.
create table public.mio_email_signatures (
 account_email text primary key check(account_email in ('ben@beveridgelawfirm.com','service@beveridgelawfirm.com','office@beveridgelawfirm.com','billing@beveridgelawfirm.com')),
 html text not null default '' check(octet_length(html)<=1500000),
 auto_new boolean not null default true, auto_reply boolean not null default true,
 updated_by uuid not null default auth.uid() references auth.users(id), updated_at timestamptz not null default now()
);
alter table public.mio_email_signatures enable row level security;
grant select,insert,update,delete on public.mio_email_signatures to authenticated;
create policy firm_email_signatures on public.mio_email_signatures for all to authenticated
 using((select auth.uid()) is not null and lower((select auth.jwt())->>'email') like '%@beveridgelawfirm.com')
 with check((select auth.uid()) is not null and lower((select auth.jwt())->>'email') like '%@beveridgelawfirm.com');
grant all on public.mio_email_assignments,public.mio_email_signatures to service_role;
