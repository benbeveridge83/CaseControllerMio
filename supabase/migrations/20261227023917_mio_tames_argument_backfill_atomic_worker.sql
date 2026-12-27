alter table public.mio_tames_brief_argument_item add column reserved_est_cost_usd numeric(12,6) not null default 0 check(reserved_est_cost_usd>=0);
create function public.mio_tames_claim_argument_item(p_run_id uuid, p_reserve numeric, p_media_version_id text default null)
returns setof public.mio_tames_brief_argument_item language plpgsql security invoker set search_path=public,pg_temp as $$
declare r public.mio_tames_brief_argument_run; q public.mio_tames_brief_argument_item; v_commit numeric;
begin
 select * into r from public.mio_tames_brief_argument_run where id=p_run_id for update;
 if not found or r.status<>'running' or p_reserve<>1 then return; end if;
 select coalesce(sum(est_cost_usd+reserved_est_cost_usd),0) into v_commit from public.mio_tames_brief_argument_item where run_id=p_run_id;
 if v_commit+p_reserve>r.max_est_cost_usd then return; end if;
 select * into q from public.mio_tames_brief_argument_item where run_id=p_run_id and status='pending' and (p_media_version_id is null or media_version_id=p_media_version_id) order by case source_kind when 'live_review' then 0 else 1 end, docket_no,media_version_id limit 1 for update skip locked;
 if not found then return; end if;
 return query update public.mio_tames_brief_argument_item set status='processing',attempts=attempts+1,started_at=now(),reserved_est_cost_usd=p_reserve where run_id=q.run_id and media_version_id=q.media_version_id returning *;
end;$$;
create function public.mio_tames_finish_argument_item(p_run_id uuid,p_media_version_id text,p_status text,p_metrics jsonb,p_arguments jsonb)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare q public.mio_tames_brief_argument_item; a jsonb; v_cost numeric; v_reserve numeric;
begin
 if p_status not in ('candidate','partial','failed','skipped') then raise exception 'invalid result status'; end if;
 select * into q from public.mio_tames_brief_argument_item where run_id=p_run_id and media_version_id=p_media_version_id for update;
 if not found or q.status<>'processing' then raise exception 'item is not claimed'; end if;
 v_cost=coalesce((p_metrics->>'est_cost_usd')::numeric,0);
 if v_cost<0 or v_cost>q.reserved_est_cost_usd then raise exception 'cost exceeds reservation'; end if;
 v_reserve=case when coalesce((p_metrics->>'unknown_charge')::boolean,false) then greatest(0,q.reserved_est_cost_usd-v_cost) else 0 end;
 if p_status in ('candidate','partial') then
  if jsonb_typeof(p_arguments)<>'array' or jsonb_array_length(p_arguments)=0 then raise exception 'no arguments'; end if;
  for a in select value from jsonb_array_elements(p_arguments) loop
   insert into public.mio_tames_brief_arguments(run_id,media_version_id,argument_key,existing_ruling_keys,brief_issue_label,argument_text,legal_basis,trial_ruling,relief_requested,ruling_appellate_disposition,treatment,merits_review,decisional_effect,explanation,brief_pdf_pages,brief_quote,opinion_quote,brief_quote_valid,opinion_quote_valid,confidence,verification_status)
   values(p_run_id,p_media_version_id,a->>'argument_key',array(select jsonb_array_elements_text(coalesce(a->'existing_ruling_keys','[]'::jsonb))),a->>'brief_issue_label',a->>'argument_text',coalesce(a->>'legal_basis',''),a->>'trial_ruling',a->>'relief_requested',a->>'ruling_appellate_disposition',a->>'treatment',a->>'merits_review',a->>'decisional_effect',a->>'explanation',array(select jsonb_array_elements_text(coalesce(a->'brief_pdf_pages','[]'::jsonb))::integer),a->>'brief_quote',a->>'opinion_quote',coalesce((a->>'brief_quote_valid')::boolean,false),coalesce((a->>'opinion_quote_valid')::boolean,false),a->>'confidence','candidate');
  end loop;
 end if;
 update public.mio_tames_brief_argument_item set status=p_status,finished_at=now(),input_tokens=coalesce((p_metrics->>'input_tokens')::bigint,0),output_tokens=coalesce((p_metrics->>'output_tokens')::bigint,0),est_cost_usd=v_cost,reserved_est_cost_usd=v_reserve,latency_ms=(p_metrics->>'latency_ms')::int,retrieved_sha256=p_metrics->>'retrieved_sha256',actual_page_count=(p_metrics->>'actual_page_count')::int,brief_chars=(p_metrics->>'brief_chars')::int,opinion_chars=(p_metrics->>'opinion_chars')::int,opinion_sha256=p_metrics->>'opinion_sha256',coverage_note=p_metrics->>'coverage_note',error=p_metrics->>'error' where run_id=p_run_id and media_version_id=p_media_version_id;
end;$$;
revoke all on function public.mio_tames_claim_argument_item(uuid,numeric,text),public.mio_tames_finish_argument_item(uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.mio_tames_claim_argument_item(uuid,numeric,text),public.mio_tames_finish_argument_item(uuid,text,text,jsonb,jsonb) to service_role;
