-- Shared-store token-bucket rate limiting for Tyler e-filing endpoints.
-- The in-memory limiter (lib/efiling/tylerRateLimit.js) is single-instance and
-- best-effort. This table + RPC provides an atomic, database-backed token bucket
-- so limits hold across multiple Vercel instances. Additive and fail-closed: an
-- unavailable store is surfaced by the caller as a rejection, never as an allow.

create table if not exists public.mio_efiling_rate_limits (
  key text primary key,
  tokens double precision not null,
  updated_at timestamptz not null default clock_timestamp()
);

-- Server-only table: no client role may read or write it directly.
alter table public.mio_efiling_rate_limits enable row level security;
revoke all on public.mio_efiling_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on public.mio_efiling_rate_limits to service_role;

-- Atomically refill + decrement a token bucket for one key. Returns
-- {"allowed": bool, "remaining": int, "retry_after_ms": number}. The empty
-- search_path prevents search-path hijacking inside the privileged function.
create or replace function public.mio_efiling_rate_limit_v1(
  p_key text,
  p_capacity integer,
  p_refill_per_second double precision,
  p_now_ms double precision
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_row public.mio_efiling_rate_limits%rowtype;
  v_tokens double precision;
  v_elapsed_sec double precision;
  v_retry_after_ms double precision;
begin
  if p_capacity is null or p_capacity <= 0 then
    raise exception 'Rate limit capacity must be positive.' using errcode = '22023';
  end if;
  if p_refill_per_second is null or p_refill_per_second <= 0 then
    raise exception 'Rate limit refill rate must be positive.' using errcode = '22023';
  end if;
  if p_key is null or length(trim(p_key)) not between 1 and 256 then
    raise exception 'Rate limit key is required and must be 256 characters or fewer.' using errcode = '22023';
  end if;
  if p_now_ms is null or p_now_ms < 0 then
    raise exception 'Rate limit clock is invalid.' using errcode = '22023';
  end if;

  -- Seed the bucket at full capacity if absent, tolerating a concurrent first
  -- request for the same key (ON CONFLICT DO NOTHING).
  insert into public.mio_efiling_rate_limits(key, tokens, updated_at)
  values (p_key, p_capacity, to_timestamp(p_now_ms / 1000.0))
  on conflict (key) do nothing;

  select * into v_row from public.mio_efiling_rate_limits where key = p_key for update;

  v_elapsed_sec := greatest(0.0, (p_now_ms / 1000.0) - extract(epoch from v_row.updated_at));
  v_tokens := least(p_capacity::double precision, v_row.tokens + v_elapsed_sec * p_refill_per_second);

  if v_tokens >= 1.0 then
    update public.mio_efiling_rate_limits
      set tokens = v_tokens - 1.0, updated_at = to_timestamp(p_now_ms / 1000.0)
      where key = p_key;
    return jsonb_build_object('allowed', true, 'remaining', floor(v_tokens - 1.0)::integer, 'retry_after_ms', 0);
  else
    update public.mio_efiling_rate_limits
      set tokens = v_tokens, updated_at = to_timestamp(p_now_ms / 1000.0)
      where key = p_key;
    v_retry_after_ms := greatest(1000.0, ceil((1.0 - v_tokens) / p_refill_per_second * 1000.0));
    return jsonb_build_object('allowed', false, 'remaining', 0, 'retry_after_ms', v_retry_after_ms);
  end if;
end;
$$;

revoke all on function public.mio_efiling_rate_limit_v1(text, integer, double precision, double precision) from public, anon, authenticated;
grant execute on function public.mio_efiling_rate_limit_v1(text, integer, double precision, double precision) to service_role;
