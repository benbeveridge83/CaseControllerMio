-- Downloaded court filings (retrieved from a district clerk portal and saved to a
-- matter folder). Distinct from mio_efiling_filing_receipts, which stores e-filing
-- clerk/fee/file-stamped/rejection receipts — downloaded pleadings are NOT receipts.
create table if not exists public.mio_court_documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  matter_id text,
  cause_number text,
  document_key text,
  title text,
  file_name text,
  storage_path text,
  sha256 text,
  source text not null default 'court',
  retrieved_at timestamptz not null default now()
);
create index if not exists mio_court_documents_owner_idx on public.mio_court_documents (owner_id, retrieved_at desc);

alter table public.mio_court_documents enable row level security;
revoke all on public.mio_court_documents from public, anon, authenticated;
grant select on public.mio_court_documents to authenticated;
grant all on public.mio_court_documents to service_role;

drop policy if exists "court documents owner read" on public.mio_court_documents;
create policy "court documents owner read" on public.mio_court_documents
  for select to authenticated
  using (owner_id = (select auth.uid()) and public.is_firm_staff());
