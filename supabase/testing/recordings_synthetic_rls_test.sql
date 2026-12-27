-- Run only on the separate temporary staging database with the synthetic baseline.
-- No real accounts or client records. The entire test rolls back.
begin;
insert into auth.users(id,email,aud,role) values
('11111111-1111-1111-1111-111111111111','fixture-owner@beveridgelawfirm.com','authenticated','authenticated'),
('22222222-2222-2222-2222-222222222222','fixture-pi@beveridgelawfirm.com','authenticated','authenticated'),
('33333333-3333-3333-3333-333333333333','fixture-denied@beveridgelawfirm.com','authenticated','authenticated'),
('44444444-4444-4444-4444-444444444444','fixture-fam@beveridgelawfirm.com','authenticated','authenticated'),
('55555555-5555-5555-5555-555555555555','fixture-both@beveridgelawfirm.com','authenticated','authenticated'),
('66666666-6666-6666-6666-666666666666','fixture-external@example.invalid','authenticated','authenticated');
insert into public.mio_department_memberships(user_id,department) values
('11111111-1111-1111-1111-111111111111','*'),
('22222222-2222-2222-2222-222222222222','personal_injury'),
('44444444-4444-4444-4444-444444444444','family_law'),
('55555555-5555-5555-5555-555555555555','personal_injury'),
('55555555-5555-5555-5555-555555555555','family_law'),
('66666666-6666-6666-6666-666666666666','*');
insert into public.clients(id,name) values
('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Fixture PI'),
('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Fixture Family');
insert into public.matters(id,client_id,matter_type,department) values
('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Personal Injury','personal_injury'),
('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Family Law','family_law');
insert into public.mio_recordings(id,provider,account_key,source_recording_id,dedupe_key,department) values
('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2','sangoma','fixture','pi-call','pi-call','personal_injury'),
('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2','sangoma','fixture','fam-call','fam-call','family_law'),
('cccccccc-cccc-cccc-cccc-ccccccccccc2','sangoma','fixture','unknown-call','unknown-call',null);
insert into public.mio_recording_segments(recording_id,text)
select id,'Synthetic transcript' from public.mio_recordings;
insert into public.mio_recording_audit_events(recording_id,action) select id,'fixture' from public.mio_recordings;
insert into public.mio_recording_import_jobs(provider,account_key) values ('sangoma','fixture');
insert into public.mio_billing_entries(user_id) select id from auth.users where email like 'fixture-%';
insert into public.mio_billing_rates(user_id) select id from auth.users where email like 'fixture-%';
set local role authenticated;
do $$
declare uid uuid; expected integer; n integer; d text; check_result text;
begin
  for uid,expected in select * from (values
    ('11111111-1111-1111-1111-111111111111'::uuid,3),
    ('22222222-2222-2222-2222-222222222222'::uuid,1),
    ('33333333-3333-3333-3333-333333333333'::uuid,0),
    ('44444444-4444-4444-4444-444444444444'::uuid,1),
    ('55555555-5555-5555-5555-555555555555'::uuid,2),
    ('66666666-6666-6666-6666-666666666666'::uuid,0)
  ) as a(uid,n)
  loop
    perform set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
    select count(*) into n from public.mio_recordings;
    if n<>expected then raise exception 'recordings scope failed for %, expected %, got %',uid,expected,n; end if;
    select count(*) into n from public.mio_recording_segments;
    if n<>expected then raise exception 'segments scope failed'; end if;
    select count(*) into n from public.matters;
    if n<>least(expected,2) then raise exception 'matters scope failed'; end if;
    select count(*) into n from public.clients;
    if n<>least(expected,2) then raise exception 'clients scope failed'; end if;
    if uid='22222222-2222-2222-2222-222222222222' and exists(select 1 from public.mio_recordings where department<>'personal_injury') then raise exception 'wrong PI department'; end if;
    if uid='44444444-4444-4444-4444-444444444444' and exists(select 1 from public.mio_recordings where department<>'family_law') then raise exception 'wrong Family department'; end if;
    select count(*) into n from public.mio_recording_audit_events;
    if n<>(case when expected=3 then 3 else 0 end) then raise exception 'audit payload exposed'; end if;
    select count(*) into n from public.mio_recording_import_jobs;
    if n<>(case when expected=3 then 1 else 0 end) then raise exception 'import job exposed'; end if;
    select count(*) into n from public.mio_billing_entries;
    if n<>(case when expected=3 then 1 else 0 end) then raise exception 'billing entries exposed'; end if;
    select count(*) into n from public.mio_billing_rates;
    if n<>(case when expected=3 then 1 else 0 end) then raise exception 'billing rates exposed'; end if;
    if expected<>3 then
      update public.matters set matter_type='UNAUTHORIZED';
      get diagnostics n=row_count;
      if n<>0 then raise exception 'restricted matter update succeeded'; end if;
      delete from public.clients;
      get diagnostics n=row_count;
      if n<>0 then raise exception 'restricted client delete succeeded'; end if;
      begin
        insert into public.mio_billing_entries(user_id) values(uid);
        raise exception 'restricted billing insert succeeded';
      exception when insufficient_privilege then null;
      end;
      begin
        insert into public.matters(matter_type) values('UNAUTHORIZED');
        raise exception 'restricted matter insert succeeded';
      exception when insufficient_privilege then null;
      end;
    end if;
    begin
      insert into public.mio_recordings(provider,account_key,source_recording_id,dedupe_key) values ('sangoma','fixture','unauthorized','unauthorized');
      raise exception 'direct recording insert succeeded';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.mio_department_memberships(user_id,department) values(uid,'unauthorized');
      raise exception 'direct membership insert succeeded';
    exception when insufficient_privilege then null;
    end;
  end loop;
end $$;
reset role;
set local role anon;
do $$ begin
  begin perform count(*) from public.mio_recordings; raise exception 'anon recording access succeeded'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'PASS: six account types, recording/segment, matters, clients, accounting, audit, jobs, restricted writes, anonymous access' as result;
rollback;
