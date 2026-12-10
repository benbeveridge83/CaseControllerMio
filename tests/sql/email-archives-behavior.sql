-- All synthetic archive records are rolled back; no mail, files, or billing is touched.
begin;
select set_config('request.jwt.claim.sub',(select id::text from auth.users order by created_at limit 1),true);
set local role authenticated;
do $$
declare first_row public.mio_email_archives; repeated public.mio_email_archives; owner uuid := auth.uid(); token uuid := gen_random_uuid(); other_token uuid := gen_random_uuid(); key text := 'synthetic-test-' || gen_random_uuid()::text; blocked boolean := false;
begin
 first_row := public.claim_email_archive('synthetic-test-matter',key,'{"test":true}'::jsonb,token);
 repeated := public.claim_email_archive('synthetic-test-matter',key,'{"test":false}'::jsonb,token);
 if first_row.id <> repeated.id or repeated.payload->>'test' <> 'true' then raise exception 'Duplicate receipt regression'; end if;
 begin
  perform public.claim_email_archive('synthetic-test-matter',key,'{}'::jsonb,other_token);
 exception when others then
  if sqlerrm like '%another window%' then blocked := true; else raise; end if;
 end;
 if not blocked then raise exception 'Lease allowed concurrent save'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 if exists(select 1 from public.mio_email_archives where id=first_row.id) then raise exception 'Archive leaked across owners'; end if;
 perform set_config('request.jwt.claim.sub',owner::text,true);
 if not exists(select 1 from public.mio_email_archives where id=first_row.id) then raise exception 'Owner cannot read receipt'; end if;
end $$;
rollback;
