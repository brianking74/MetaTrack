-- ============================================================
-- EXPENSE CLAIM FIELD: guest company (patch 0037)
-- ============================================================
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
-- Run this BEFORE deploying the app update that uses the field.
-- IDEMPOTENT: safe to run multiple times, does not touch existing rows'
-- other values or any policies.
--
-- Background: the claim form's guest fields were relabelled
--   Customer Name    -> Outlet Name (Meal Location)
--   Contact Name     -> Guest Name
--   Contact Position -> Guest Position
-- and a new optional field was added:
--   Guest Company Name (if not the same as the Outlet Name)
--   -> stored in expense_claims.contact_company; left blank when the
--      guest's company is the same as the outlet.
-- The existing customer_name / contact_name / contact_position columns
-- keep their names (no data migration needed) - only the on-screen
-- labels changed.
-- No RLS changes are needed: row policies apply to the new column
-- automatically.

-- 1) Add the nullable column
alter table public.expense_claims
  add column if not exists contact_company text;

-- 2) Document the column
comment on column public.expense_claims.contact_company is
  'Optional guest company name when different from the outlet (meal location); empty when the same';

-- ------------------------------------------------------------
-- Verification - must return exactly 1 row:
--   contact_company | text
-- ------------------------------------------------------------
select column_name, data_type
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'expense_claims'
   and column_name = 'contact_company';
