-- =====================================================================
-- add_receipt_onedrive.sql - receipts in the client's own Microsoft 365
-- MetaBev Expense Portal / MetaTrack - 2026-12-03
--
-- Adds nullable OneDrive pointers to expense_claims so receipt files can
-- live in the client's own OneDrive folder ("E-T Expense Database")
-- instead of the Supabase Storage bucket, per the client's requirement
-- that receipt images stay inside their own Microsoft tenant.
--
-- What changes:
--   receipt_drive_id  - informational OneDrive drive id (the functions
--                       always read the live value from Netlify env)
--   receipt_file_id   - stable OneDrive item id of the receipt file
--   receipt_path      - becomes NULLABLE: OneDrive claims leave it empty;
--                       legacy claims keep their Supabase Storage path
--
-- Compatibility:
--   - Existing rows are untouched: receipt_path stays populated and
--     receipt_file_id stays NULL, and the portal keeps serving those
--     receipts via signed URLs exactly as before.
--   - The new columns ride the existing row policies (RLS grants on the
--     table, not per column), so no additional policies are needed.
--   - Only claims submitted AFTER the portal is switched to OneDrive
--     mode (VITE_RECEIPT_STORAGE=onedrive in Netlify) populate the new
--     columns.
--
-- Zero-downtime: safe to run while the portal is live (same pattern as
-- add_claim_fields.sql / add_gm_stage.sql). Idempotent.
-- =====================================================================

alter table public.expense_claims
  add column if not exists receipt_drive_id text;

alter table public.expense_claims
  add column if not exists receipt_file_id text;

alter table public.expense_claims
  alter column receipt_path drop not null;

-- Proof for the operator: all three columns must be listed, with
-- receipt_path now nullable and the two new columns nullable text.
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'expense_claims'
  and column_name in ('receipt_path', 'receipt_drive_id', 'receipt_file_id')
order by column_name;
