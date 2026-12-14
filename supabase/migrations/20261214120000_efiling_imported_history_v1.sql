-- Additive only. Read-only cache for imported Tyler EFM filing history and firm
-- service contacts. No submission, e-service, or payment path is enabled by this
-- migration. Rows are populated by a future read-only sync (API route backed by
-- lib/efiling/tylerDataRetrieval.js + tylerFirmServiceClient.js), which requires
-- Tyler authorization and is currently gated off.

create table if not exists public.mio_efiling_imported_filings (
  id uuid not null default gen_random_uuid() primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  filing_id text not null,
  envelope_id text,
  case_number text,
  case_tracking_id text,
  case_title text,
  court text,
  filing_description text,
  filer_name text,
  filer_firm text,
  filing_provider text,
  sending_mde_location_id text,
  filed_date timestamptz,
  status text,
  status_text text,
  docket_date timestamptz,
  accept_date timestamptz,
  assessed_cents integer not null default 0,
  paid_cents integer not null default 0,
  payment_recorded boolean not null default false,
  fee_lines jsonb not null default '[]'::jsonb,
  documents jsonb not null default '[]'::jsonb,
  service_recipients jsonb not null default '[]'::jsonb,
  matter_id uuid references public.matters(id) on delete set null,
  resolution_state text not null default 'auto' check (resolution_state in ('auto','manual','unmatched')),
  source text not null default 'tyler',
  synced_at timestamptz not null default now(),
  unique (owner_id, filing_id)
);

create table if not exists public.mio_efiling_imported_contacts (
  id uuid not null default gen_random_uuid() primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  service_contact_id text not null,
  firm_id text,
  name text,
  email text,
  firm text,
  address text,
  is_in_firm_master_list text,
  source text not null default 'tyler',
  synced_at timestamptz not null default now(),
  unique (owner_id, service_contact_id)
);

create index if not exists mio_efiling_imported_filings_owner_idx on public.mio_efiling_imported_filings (owner_id, filed_date desc);
create index if not exists mio_efiling_imported_filings_matter_idx on public.mio_efiling_imported_filings (owner_id, matter_id);
create index if not exists mio_efiling_imported_contacts_owner_idx on public.mio_efiling_imported_contacts (owner_id);

alter table public.mio_efiling_imported_filings enable row level security;
alter table public.mio_efiling_imported_contacts enable row level security;

create policy mio_efiling_imported_filings_read_own on public.mio_efiling_imported_filings

-- Upsert a synced batch of read-only filings and contacts for one owner. The
-- caller (a future API route) authenticates against Tyler separately and passes
-- already-redacted data here; this function never contacts Tyler.
create or replace function public.mio_upsert_efiling_import_v1(
  p_owner_id uuid,
  p_filings jsonb,
  p_contacts jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  f jsonb;
  c jsonb;
  inserted_filings integer := 0;
  inserted_contacts integer := 0;
begin
  if auth.uid() is null or auth.uid() is distinct from p_owner_id then
    raise exception 'Account mismatch.' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_filings, '[]'::jsonb)) is distinct from 'array' then
    raise exception 'Invalid filings payload.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_contacts, '[]'::jsonb)) is distinct from 'array' then
    raise exception 'Invalid contacts payload.' using errcode = '22023';
  end if;

  for f in select * from jsonb_array_elements(coalesce(p_filings, '[]'::jsonb)) loop
    insert into public.mio_efiling_imported_filings (
      owner_id, filing_id, envelope_id, case_number, case_tracking_id, case_title,
      court, filing_description, filer_name, filer_firm, filing_provider,
      sending_mde_location_id, filed_date, status, status_text, docket_date,
      accept_date, assessed_cents, paid_cents, payment_recorded, fee_lines,
      documents, service_recipients, matter_id, resolution_state, source, synced_at
    ) values (
      p_owner_id,
      nullif(btrim(coalesce(f ->> 'filingId', '')), ''),
      nullif(btrim(coalesce(f ->> 'envelopeId', '')), ''),
      nullif(btrim(coalesce(f ->> 'caseNumber', '')), ''),
      nullif(btrim(coalesce(f ->> 'caseTrackingId', '')), ''),
      nullif(btrim(coalesce(f ->> 'caseTitle', '')), ''),
      nullif(btrim(coalesce(f ->> 'court', '')), ''),
      nullif(btrim(coalesce(f ->> 'filingDescription', '')), ''),
      nullif(btrim(coalesce(f ->> 'filerName', '')), ''),
      nullif(btrim(coalesce(f ->> 'filerFirm', '')), ''),
      nullif(btrim(coalesce(f ->> 'filingProvider', '')), ''),
      nullif(btrim(coalesce(f ->> 'sendingMdeLocationId', '')), ''),
      nullif(btrim(coalesce(f ->> 'filedDate', '')), '')::timestamptz,
      nullif(btrim(coalesce(f ->> 'status', '')), ''),
      nullif(btrim(coalesce(f ->> 'statusText', '')), ''),
      nullif(btrim(coalesce(f ->> 'docketDate', '')), '')::timestamptz,
      nullif(btrim(coalesce(f ->> 'acceptDate', '')), '')::timestamptz,
      coalesce((f ->> 'assessedCents')::integer, 0),
      coalesce((f ->> 'paidCents')::integer, 0),
      coalesce((f ->> 'paymentRecorded')::boolean, false),
      coalesce(f -> 'feeLines', '[]'::jsonb),
      coalesce(f -> 'documents', '[]'::jsonb),
      coalesce(f -> 'serviceRecipients', '[]'::jsonb),
      nullif(btrim(coalesce(f ->> 'matterId', '')), '')::uuid,
      coalesce(nullif(btrim(coalesce(f ->> 'resolutionState', '')), ''), 'auto'),
      'tyler',
      now()
    )
    on conflict (owner_id, filing_id) do update set
      case_number = excluded.case_number,
      case_tracking_id = excluded.case_tracking_id,
      case_title = excluded.case_title,
      court = excluded.court,
      status = excluded.status,
      status_text = excluded.status_text,
      assessed_cents = excluded.assessed_cents,
      paid_cents = excluded.paid_cents,
      payment_recorded = excluded.payment_recorded,
      fee_lines = excluded.fee_lines,
      documents = excluded.documents,
      service_recipients = excluded.service_recipients,
      matter_id = excluded.matter_id,
      resolution_state = excluded.resolution_state,
      synced_at = now();
    inserted_filings := inserted_filings + 1;
  end loop;

  for c in select * from jsonb_array_elements(coalesce(p_contacts, '[]'::jsonb)) loop
    insert into public.mio_efiling_imported_contacts (
      owner_id, service_contact_id, firm_id, name, email, firm, address,
      is_in_firm_master_list, source, synced_at
    ) values (
      p_owner_id,
      nullif(btrim(coalesce(c ->> 'serviceContactId', c ->> 'id', '')), ''),
      nullif(btrim(coalesce(c ->> 'firmId', '')), ''),
      nullif(btrim(coalesce(c ->> 'name', '')), ''),
      nullif(btrim(coalesce(c ->> 'email', '')), ''),
      nullif(btrim(coalesce(c ->> 'firm', '')), ''),
      nullif(btrim(coalesce(c ->> 'address', '')), ''),
      nullif(btrim(coalesce(c ->> 'isInFirmMasterList', '')), ''),
      'tyler',
      now()
    )
    on conflict (owner_id, service_contact_id) do update set
      name = excluded.name,
      email = excluded.email,
      firm = excluded.firm,
      address = excluded.address,
      is_in_firm_master_list = excluded.is_in_firm_master_list,
      synced_at = now();
    inserted_contacts := inserted_contacts + 1;
  end loop;

  return jsonb_build_object('filings', inserted_filings, 'contacts', inserted_contacts);
end;
$$;

  for select to authenticated using ((select auth.uid()) = owner_id);
create policy mio_efiling_imported_contacts_read_own on public.mio_efiling_imported_contacts
  for select to authenticated using ((select auth.uid()) = owner_id);

revoke all on public.mio_efiling_imported_filings, public.mio_efiling_imported_contacts from anon, authenticated;
grant select on public.mio_efiling_imported_filings, public.mio_efiling_imported_contacts to authenticated;
