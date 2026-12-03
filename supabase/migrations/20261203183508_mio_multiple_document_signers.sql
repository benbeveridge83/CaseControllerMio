alter table public.mio_document_signatures
  add column if not exists signers jsonb
    check (case when signers is null then true
      when jsonb_typeof(signers) = 'array' then jsonb_array_length(signers) between 1 and 20
      else false end),
  add column if not exists signers_revision integer not null default 0;
