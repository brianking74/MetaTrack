-- ============================================================
-- add_claim_contacts.sql - expense_claims contact fields
-- ============================================================
-- Adds the two contact columns the claim form now captures (mandatory
-- for every new claim):
--   contact_name      - the person at the customer the expense was for
--   contact_position  - that person's position / title
--
-- RUN THIS BEFORE deploying the matching portal code (patch 0031):
-- claim inserts reference these columns, so submissions fail with a
-- "column not found" error until the columns exist.
--
-- Legacy rows keep NULL; the display code treats missing values as
-- absent, so old claims look unchanged.
--
-- SAFE + IDEMPOTENT: running it twice is harmless.
-- ============================================================

alter table public.expense_claims
  add column if not exists contact_name text;
alter table public.expense_claims
  add column if not exists contact_position text;

comment on column public.expense_claims.contact_name is 'Mandatory contact person at the customer for this expense (claim form)';
comment on column public.expense_claims.contact_position is 'Position / title of the contact person (claim form)';

-- Expected result: two rows (contact_name, contact_position).
select column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and table_name = 'expense_claims'
  and column_name in ('contact_name', 'contact_position')
order by column_name;
