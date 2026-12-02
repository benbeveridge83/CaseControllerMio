create table public.mio_fee_agreement_signatures (
  id uuid primary key,
  matter_id uuid not null,
  user_id uuid not null,
  recipient_email text not null,
  recipient_name text not null,
  subject text not null,
  message text not null,
  signature_fields jsonb not null,
  original_sha256 text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  sent_at timestamptz,
  signed_at timestamptz,
  revoked_at timestamptz,
  signed_file text,
  signed_sha256 text,
  evidence jsonb,
  check (original_sha256 ~ '^[0-9a-f]{64}$'),
  check ((signed_at is null and signed_file is null and signed_sha256 is null and evidence is null)
    or (signed_at is not null and signed_file is not null and signed_sha256 is not null
      and signed_sha256 ~ '^[0-9a-f]{64}$' and evidence is not null and revoked_at is null))
);

alter table public.mio_fee_agreement_signatures enable row level security;
revoke all on public.mio_fee_agreement_signatures from public, anon, authenticated;
grant select, insert, update on public.mio_fee_agreement_signatures to service_role;
create index mio_fee_agreements_by_matter on public.mio_fee_agreement_signatures (matter_id);
create unique index mio_fee_agreement_pending on public.mio_fee_agreement_signatures(matter_id)
  where signed_at is null and revoked_at is null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mio-fee-agreements', 'mio-fee-agreements', false, 26214400, array['application/pdf']);

create function public.mio_fee_agreement_create(p_agreement jsonb, p_revision integer)
returns boolean language plpgsql set search_path = '' as $$
declare
  agreement public.mio_fee_agreement_signatures;
  workflow public.mio_pnc_workflows;
begin
  agreement := jsonb_populate_record(null::public.mio_fee_agreement_signatures, p_agreement);
  select * into workflow from public.mio_pnc_workflows
    where matter_id = agreement.matter_id and user_id = agreement.user_id for update;
  if not found or workflow.revision <> p_revision or workflow.state #>> '{signature,id}' is not null then
    return false;
  end if;
  if not exists (select from public.matters where id = agreement.matter_id
      and client_id = workflow.client_id and matter_status = 'Consult- Need to Client') then
    return false;
  end if;
  insert into public.mio_fee_agreement_signatures (
    id, matter_id, user_id, recipient_email, recipient_name, subject, message, signature_fields, original_sha256
  ) values (
    agreement.id, agreement.matter_id, agreement.user_id, agreement.recipient_email,
    agreement.recipient_name, agreement.subject, agreement.message, agreement.signature_fields, agreement.original_sha256
  );
  update public.mio_pnc_workflows set state = state || jsonb_build_object(
      'signature_sending', null, 'signature', jsonb_build_object(
        'id', agreement.id, 'provider', 'mio', 'status', 'awaiting_signature')),
    revision = revision + 1, updated_at = now() where matter_id = agreement.matter_id;
  return true;
end;
$$;
revoke all on function public.mio_fee_agreement_create(jsonb, integer) from public, anon, authenticated;
grant execute on function public.mio_fee_agreement_create(jsonb, integer) to service_role;

create function public.mio_fee_agreement_event(
  p_id uuid, p_kind text, p_signed_at timestamptz default null, p_file text default null,
  p_sha256 text default null, p_evidence jsonb default null
) returns boolean language plpgsql set search_path = '' as $$
declare
  workflow public.mio_pnc_workflows;
  agreement public.mio_fee_agreement_signatures;
  previous jsonb;
  signature jsonb;
begin
  select * into agreement from public.mio_fee_agreement_signatures where id = p_id;
  if not found then return false; end if;
  select * into workflow from public.mio_pnc_workflows
    where matter_id = agreement.matter_id and user_id = agreement.user_id for update;
  if not found or workflow.state #>> '{signature,id}' is distinct from p_id::text
    or workflow.state #>> '{signature,provider}' is distinct from 'mio' then return false; end if;
  select * into agreement from public.mio_fee_agreement_signatures where id = p_id for update;
  if agreement.revoked_at is not null then return false; end if;
  previous := workflow.state->'signature';
  if p_kind = 'signed' then
    if agreement.signed_at is not null or agreement.expires_at <= now() then return false; end if;
    update public.mio_fee_agreement_signatures
      set signed_at = p_signed_at, signed_file = p_file, signed_sha256 = p_sha256, evidence = p_evidence where id = p_id;
    signature := previous || jsonb_build_object('status', 'signed', 'signed_at', p_signed_at);
  elsif p_kind = 'sent' then
    if agreement.sent_at is not null then return true; end if;
    update public.mio_fee_agreement_signatures set sent_at = now() where id = p_id;
    signature := previous || jsonb_build_object('sent_at', now());
  elsif p_kind = 'revoked' then
    if agreement.signed_at is not null then return false; end if;
    update public.mio_fee_agreement_signatures set revoked_at = now() where id = p_id;
    signature := jsonb_build_object('status', 'not_sent');
    workflow.state := workflow.state || jsonb_build_object('signature_history',
      coalesce(workflow.state->'signature_history', '[]'::jsonb) || jsonb_build_array(
        previous || jsonb_build_object('status', 'revoked', 'revoked_at', now())));
  else
    return false;
  end if;
  update public.mio_pnc_workflows set state = workflow.state || jsonb_build_object('signature', signature),
    revision = revision + 1, updated_at = now() where matter_id = agreement.matter_id;
  return true;
end;
$$;
revoke all on function public.mio_fee_agreement_event(uuid, text, timestamptz, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.mio_fee_agreement_event(uuid, text, timestamptz, text, text, jsonb) to service_role;
