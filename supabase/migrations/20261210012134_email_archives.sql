-- Private email PDFs and owner-scoped, resumable archive receipts.
create table if not exists public.mio_email_archives (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id),
 matter_id text not null, snapshot_key text not null, payload jsonb not null default '{}',
 status text not null default 'pending' check(status in ('pending','ready')),
 lease_token uuid, lease_until timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(user_id,matter_id,snapshot_key)
);
alter table public.mio_email_archives enable row level security;
grant select,insert,update,delete on public.mio_email_archives to authenticated;
create policy email_archive_owner on public.mio_email_archives for all to authenticated
 using (user_id=auth.uid()) with check(user_id=auth.uid());
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('mio-email-archives','mio-email-archives',false,20000000,array['application/pdf']) on conflict(id) do nothing;
create policy email_archive_files on storage.objects for all to authenticated
 using(bucket_id='mio-email-archives' and (storage.foldername(name))[1]=auth.uid()::text)
 with check(bucket_id='mio-email-archives' and (storage.foldername(name))[1]=auth.uid()::text);
create or replace function public.claim_email_archive(p_matter_id text,p_snapshot_key text,p_payload jsonb,p_token uuid)
 returns public.mio_email_archives language plpgsql security invoker set search_path=public as $$
 declare result public.mio_email_archives;
 begin
 if auth.uid() is null then raise exception 'Sign in first'; end if;
 insert into public.mio_email_archives(user_id,matter_id,snapshot_key,payload)
 values(auth.uid(),p_matter_id,p_snapshot_key,p_payload) on conflict(user_id,matter_id,snapshot_key) do nothing;
 select * into result from public.mio_email_archives where user_id=auth.uid() and matter_id=p_matter_id and snapshot_key=p_snapshot_key for update;
 if result.status='ready' then return result; end if;
 if result.lease_until>now() and result.lease_token is distinct from p_token then raise exception 'This email is being saved in another window. Retry in a few minutes.'; end if;
 update public.mio_email_archives set lease_token=p_token,lease_until=now()+interval '10 minutes',updated_at=now()
 where id=result.id returning * into result;
 return result;
 end $$;
revoke all on function public.claim_email_archive(text,text,jsonb,uuid) from public;
grant execute on function public.claim_email_archive(text,text,jsonb,uuid) to authenticated;
