-- Retain audit history for failures before email sending begins; allow a
-- conditional claim retry only from this recorded state.
alter table public.mio_replenishment_send_claims
  drop constraint mio_replenishment_send_claims_status_check;
alter table public.mio_replenishment_send_claims
  add constraint mio_replenishment_send_claims_status_check
  check (status in ('claimed','sent','needs_review','failed_before_send'));
