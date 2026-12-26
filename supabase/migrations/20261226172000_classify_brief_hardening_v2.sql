-- classify-brief hardening v2
-- (1) per-docket worker lock to prevent concurrent processing of the same docket
-- (2) atomic save RPC: advisory lock + insert issues + insert review + mark run item complete, all-or-nothing

create table if not exists public.mio_tames_brief_lock (
  docket_no text primary key,
  acquired_at timestamptz not null default now()
);

create or replace function public.mio_brief_save_classification(
  p_media_version_id text,
  p_opinion_id text,
  p_docket_no text,
  p_run_id uuid,
  p_issues jsonb,
  p_review_status text,
  p_review_note text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_issue_count int := 0;
begin
  -- serialize writes per docket
  perform pg_advisory_xact_lock(hashtext(p_docket_no));

  if p_issues is null or jsonb_typeof(p_issues) <> 'array' or jsonb_array_length(p_issues) = 0 then
    raise exception 'refusing to save zero issues for docket %', p_docket_no;
  end if;

  -- Idempotent re-classification: replace any prior issues for this brief.
  delete from public.mio_tames_brief_issues
  where media_version_id = p_media_version_id;

  insert into public.mio_tames_brief_issues (
    media_version_id, opinion_id, docket_no, issue_key, brief_issue_reference,
    category, subcategory, challenged_ruling, trial_action, appellate_disposition,
    disposition_detail, brief_pdf_pages, opinion_reference, classified_at,
    confidence, overall_confidence, confidence_assessed_at
  )
  select
    p_media_version_id,
    p_opinion_id,
    p_docket_no,
    i->>'issue_key',
    i->>'brief_issue_reference',
    i->>'category',
    i->>'subcategory',
    i->>'challenged_ruling',
    i->>'trial_action',
    i->>'appellate_disposition',
    i->>'disposition_detail',
    coalesce(
      (select array_agg(x::int) from jsonb_array_elements_text(coalesce(i->'brief_pdf_pages','[]'::jsonb)) x),
      '{}'::int[]
    ),
    i->>'opinion_reference',
    now(),
    coalesce(i->'confidence', '{}'::jsonb),
    coalesce(i->>'overall_confidence', 'unassessed'),
    now()
  from jsonb_array_elements(p_issues) as i;

  get diagnostics v_issue_count = row_count;
  if v_issue_count = 0 then
    raise exception 'failed to save issues for docket %', p_docket_no;
  end if;

  insert into public.mio_tames_brief_issue_reviews (media_version_id, review_status, review_note, reviewed_at)
  values (p_media_version_id, p_review_status, p_review_note, now())
  on conflict (media_version_id) do update set
    review_status = excluded.review_status,
    review_note = excluded.review_note,
    reviewed_at = excluded.reviewed_at;

  if p_run_id is not null then
    update public.mio_tames_brief_run_item
    set status = 'completed', updated_at = now()
    where run_id = p_run_id and media_version_id = p_media_version_id;
  end if;

  return jsonb_build_object('ok', true, 'issues_saved', v_issue_count);
end;
$$;

revoke all on function public.mio_brief_save_classification(text,text,text,uuid,jsonb,text,text) from public;
grant execute on function public.mio_brief_save_classification(text,text,text,uuid,jsonb,text,text) to service_role;
