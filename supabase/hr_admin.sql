-- ============================================================
-- hr_admin.sql: add hr@meta-bev.com as a portal administrator
-- ============================================================
-- WHY: HR needs to maintain the staff registry themselves - fix
-- misspelled names / manager details (the 0018 "Edit registry
-- entry" feature) and add new staff (Add Staff / CSV import).
--
-- Until now admin@metabev.com was the only administrator on BOTH
-- halves of the stack:
--   1. Frontend role gate  - App.tsx hard-coded SUPER_ADMIN_EMAIL
--      (patch 0019 turns this into the ADMIN_EMAILS list).
--   2. Database RLS        - every write policy calls the single
--      public.is_admin() function below, which hard-coded
--      admin@metabev.com.
--
-- This file is half 2. One function covers EVERY admin policy in
-- the database, because they all call public.is_admin():
--   * assessments      (secure_rls.sql)      - registry rows
--   * expense_claims   (setup_expenses.sql, add_gm_stage.sql)
--   * expense_fx_rates (add_fx_rates.sql)    - company FX rates
--   * budget tables    (add_budget.sql)
--   * dashboard viewers(add_dashboard.sql)
--
-- Run this in: Supabase Dashboard -> SQL Editor -> New query ->
-- paste -> Run. IDEMPOTENT - safe to run any number of times.
--
-- DEPLOY TOGETHER with frontend patch 0019. Order does not
-- matter, but if hr@ signs in as admin BEFORE this ran, the UI
-- would load and every save would be rejected by row-level
-- security.
--
-- To REVOKE hr@ later, re-run this with the single-email select:
--   select public.auth_email() = 'admin@metabev.com';

create or replace function public.is_admin()
returns boolean
language sql
stable
as $$
  select public.auth_email() in ('admin@metabev.com', 'hr@meta-bev.com');
$$;

-- Proof: shows the function body now lists both mailboxes.
select prosrc from pg_proc
where proname = 'is_admin' and pronamespace = 'public'::regnamespace;
