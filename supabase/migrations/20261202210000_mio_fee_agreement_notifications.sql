alter table public.mio_fee_agreement_signatures
  add column notification_state text not null default 'pending'
    check (notification_state in ('pending', 'sending', 'sent', 'failed', 'unconfirmed')),
  add column notification_attempted_at timestamptz,
  add column notification_sent_at timestamptz;
