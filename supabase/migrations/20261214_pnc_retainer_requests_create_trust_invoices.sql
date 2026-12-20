-- Keep PNC trust retainer requests visible as trust-request invoices.
-- The payment request remains the source of truth for collection; this is not a fee invoice.
CREATE OR REPLACE FUNCTION public.mio_invoice_for_pnc_retainer()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_amount numeric;
BEGIN
  IF NEW.account_key <> 'trust'
     OR NEW.reference NOT LIKE 'PNC-retainer-%'
     OR NEW.invoice_number <> NEW.reference
     OR NEW.created_by IS NULL
     OR NEW.matter_id IS NULL
     OR NEW.amount_cents <= 0 THEN
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM public.mio_invoices WHERE payment_request_id = NEW.id::text) THEN
    RETURN NEW;
  END IF;

  v_amount := NEW.amount_cents::numeric / 100;
  INSERT INTO public.mio_invoices (
    user_id, invoice_number, invoice_type, matter_id, client_id,
    client_name, matter_name, matter_number, matter_description,
    issue_date, status, subtotal, total, amount_paid, balance, line_items,
    recipient_email, email_subject, payment_url, payment_request_id,
    created_at, updated_at
  ) VALUES (
    NEW.created_by, NEW.invoice_number, 'trust_request', NEW.matter_id, NEW.client_id,
    NEW.client_name, NEW.matter_name, '', 'Initial trust retainer request',
    (NEW.created_at AT TIME ZONE 'America/Chicago')::date,
    'outstanding', v_amount, v_amount, 0, v_amount,
    jsonb_build_array(jsonb_build_object(
      'date', (NEW.created_at AT TIME ZONE 'America/Chicago')::date,
      'description', 'Initial trust / IOLTA retainer',
      'amount', v_amount
    )),
    NEW.payer_email, 'Initial trust retainer request', NEW.payment_url, NEW.id::text,
    NEW.created_at, now()
  )
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mio_pnc_retainer_invoice_insert ON public.lawpay_payment_requests;
CREATE TRIGGER mio_pnc_retainer_invoice_insert
AFTER INSERT ON public.lawpay_payment_requests
FOR EACH ROW EXECUTE FUNCTION public.mio_invoice_for_pnc_retainer();

-- The Dec. 2 Lucas request predates this trigger; link it without issuing or sending a second request.
INSERT INTO public.mio_invoices (
  user_id, invoice_number, invoice_type, matter_id, client_id,
  client_name, matter_name, matter_number, matter_description,
  issue_date, status, subtotal, total, amount_paid, balance, line_items,
  recipient_email, email_subject, payment_url, payment_request_id,
  created_at, updated_at
)
SELECT r.created_by, r.invoice_number, 'trust_request', r.matter_id, r.client_id,
       r.client_name, r.matter_name, '', 'Initial trust retainer request',
       (r.created_at AT TIME ZONE 'America/Chicago')::date,
       'outstanding', r.amount_cents::numeric / 100, r.amount_cents::numeric / 100,
       0, r.amount_cents::numeric / 100,
       jsonb_build_array(jsonb_build_object(
         'date', (r.created_at AT TIME ZONE 'America/Chicago')::date,
         'description', 'Initial trust / IOLTA retainer',
         'amount', r.amount_cents::numeric / 100
       )),
       r.payer_email, 'Initial trust retainer request', r.payment_url, r.id::text,
       r.created_at, now()
FROM public.lawpay_payment_requests r
WHERE r.id = '8c09107e-88c2-4770-90ec-85766527d6d1'::uuid
  AND r.account_key = 'trust'
  AND r.reference LIKE 'PNC-retainer-%'
  AND r.status = 'created'
  AND NOT EXISTS (SELECT 1 FROM public.mio_invoices i WHERE i.payment_request_id = r.id::text)
ON CONFLICT DO NOTHING;