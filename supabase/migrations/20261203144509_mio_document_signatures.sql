create table if not exists public.mio_document_signatures (
  id uuid primary key,
  user_id uuid not null,
  matter_id uuid,
  recipient_kind text not null check (recipient_kind in ('client', 'non_client')),
  recipient_name text not null,
  recipient_email text not null,
  document_name text not null,
  subject text not null,
  message text not null,
  fields jsonb not null,
  original_sha256 text not null check (original_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  delivery_state text not null default 'pending'
    check (delivery_state in ('pending', 'sending', 'failed', 'unconfirmed', 'sent')),
  delivery_attempted_at timestamptz,
  sent_at timestamptz,
  revoked_at timestamptz,
  signed_at timestamptz,
  signed_file text,
  signed_sha256 text,
  evidence jsonb,
  notification_state text not null default 'pending'
    check (notification_state in ('pending', 'sending', 'failed', 'unconfirmed', 'sent')),
  notification_attempted_at timestamptz,
  notification_sent_at timestamptz,
  check (recipient_kind <> 'client' or matter_id is not null),
  check ((signed_at is null and signed_file is null and signed_sha256 is null and evidence is null)
    or (signed_at is not null and signed_file is not null and signed_sha256 is not null
      and signed_sha256 ~ '^[0-9a-f]{64}$' and evidence is not null and revoked_at is null))
);

alter table public.mio_document_signatures enable row level security;
revoke all on public.mio_document_signatures from public, anon, authenticated;
grant select, insert, update on public.mio_document_signatures to service_role;

create index if not exists mio_document_signatures_owner_recent
  on public.mio_document_signatures (user_id, created_at desc, id desc);
create index if not exists mio_document_signatures_matter_recent
  on public.mio_document_signatures (user_id, matter_id, created_at desc, id desc);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mio-document-signatures', 'mio-document-signatures', false, 26214400, array['application/pdf'])
on conflict (id) do nothing;
