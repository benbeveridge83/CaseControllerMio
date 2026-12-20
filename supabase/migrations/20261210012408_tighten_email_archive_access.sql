-- Supabase default grants can grant anon execute independently of PUBLIC.
revoke all on function public.claim_email_archive(text,text,jsonb,uuid) from anon;
