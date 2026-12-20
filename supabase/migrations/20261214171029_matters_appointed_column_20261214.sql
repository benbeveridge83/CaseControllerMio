-- The matter form persists its court-appointed flag with every insert and update.
alter table public.matters add column if not exists appointed boolean not null default false;
comment on column public.matters.appointed is 'Court-appointed matter; used to exclude from weekly billing and trust-based withdrawal review.';
