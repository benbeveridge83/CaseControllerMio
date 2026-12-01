-- Pack small records into fewer requests and allow larger slices of large records.
-- Older clients can continue to use mio_cloud_state_read_chunks_v297.
create function public.mio_cloud_state_read_startup_chunks_v1(
  p_user_id uuid,
  p_keys text[],
  p_offset integer,
  p_chunk_chars integer
)
returns table (
  key text,
  raw_value text,
  updated_at timestamptz,
  chunk_offset integer,
  next_offset integer,
  total_chars integer,
  complete boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  key_count integer := cardinality(p_keys);
  chunk_limit integer;
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'Sign in to the same account before loading its workspace.' using errcode = '42501';
  end if;

  if key_count is null or key_count not between 1 and 32
      or p_offset is null or p_offset < 0 or p_offset > 2147483646
      or p_chunk_chars is null or p_chunk_chars < 1
      or exists (select 1 from unnest(p_keys) k where k is null or length(k) not between 1 and 500)
      or (select count(distinct k) from unnest(p_keys) k) <> key_count then
    raise exception 'Invalid startup read bounds.' using errcode = '22023';
  end if;

  chunk_limit := least(p_chunk_chars, 524288 / key_count);
  return query
  with source as materialized (
    select s.key, s.updated_at,
      coalesce(s.raw_value, case when jsonb_typeof(s.json_value) = 'string'
        then s.json_value #>> '{}' else s.json_value::text end, 'null') as text_value
    from public.case_mio_user_state s
    where s.user_id = p_user_id and s.key = any(p_keys) and s.key <> '__mio_live_state_snapshot__'
  ), fragments as (
    select s.key, s.updated_at, char_length(s.text_value) as full_length,
      substring(s.text_value from p_offset + 1 for chunk_limit) as fragment
    from source s
  )
  select f.key, f.fragment, f.updated_at, p_offset,
    p_offset + char_length(f.fragment), f.full_length,
    p_offset + char_length(f.fragment) = f.full_length
  from fragments f
  order by f.key;
end;
$function$;

revoke execute on function public.mio_cloud_state_read_startup_chunks_v1(uuid, text[], integer, integer)
  from public, anon;
grant execute on function public.mio_cloud_state_read_startup_chunks_v1(uuid, text[], integer, integer)
  to authenticated;
