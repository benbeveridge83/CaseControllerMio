-- Synthetic metadata only. Rollback leaves existing signatures and assignments unchanged.
begin;
select set_config('request.jwt.claim.sub',(select id::text from auth.users order by created_at limit 1),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'email','ben@beveridgelawfirm.com')::text,true);
set local role authenticated;
do $$
declare owner uuid:=auth.uid(); k text:='synthetic-'||gen_random_uuid()::text; n integer;
begin
 insert into public.mio_email_assignments(user_id,message_key,matter_mode) values(owner,k,'manual');
 if not exists(select 1 from public.mio_email_assignments where user_id=owner and message_key=k) then raise exception 'Assignment persistence failed'; end if;
 insert into public.mio_email_signatures(account_email,html) values('ben@beveridgelawfirm.com','<p>Synthetic Ben</p>') on conflict(account_email) do update set html=excluded.html;
 insert into public.mio_email_signatures(account_email,html) values('office@beveridgelawfirm.com','<p>Synthetic Office</p>') on conflict(account_email) do update set html=excluded.html;
 if (select html from public.mio_email_signatures where account_email='ben@beveridgelawfirm.com')=(select html from public.mio_email_signatures where account_email='office@beveridgelawfirm.com') then raise exception 'Account signatures not independent'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 if exists(select 1 from public.mio_email_assignments where message_key=k) then raise exception 'Assignment leaked across users'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',auth.uid(),'email','client@example.test')::text,true);
 if exists(select 1 from public.mio_email_signatures) then raise exception 'Nonstaff can read shared signatures'; end if;
 begin
  insert into public.mio_email_signatures(account_email,html,updated_by) values('billing@beveridgelawfirm.com','not permitted',owner) on conflict(account_email) do update set html=excluded.html;
  raise exception 'Nonstaff write allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
rollback;
