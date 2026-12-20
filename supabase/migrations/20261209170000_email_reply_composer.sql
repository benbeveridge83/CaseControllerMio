create table if not exists public.mio_email_reply_drafts (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  account_email text not null,
  source_message_id text not null,
  reply_all boolean not null default false,
  graph_draft_id text,
  quote_html text not null default '',
  reply_html text not null default '',
  state text not null default 'creating' check (state in ('creating','draft','saving','sending','accepted','uncertain','failed','discarded')),
  has_reply_content boolean not null default false,
  upload_sessions jsonb not null default '{}'::jsonb,
  send_request_id uuid,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, account_email, graph_draft_id)
);
create index if not exists mio_email_reply_drafts_user_created on public.mio_email_reply_drafts(user_id, created_at desc);
alter table public.mio_email_reply_drafts enable row level security;
revoke all on public.mio_email_reply_drafts from public, anon, authenticated;
grant all on public.mio_email_reply_drafts to service_role;
comment on table public.mio_email_reply_drafts is 'Server-only Outlook reply draft ownership, attachment sessions and durable send-attempt state. No public/browser access.';
