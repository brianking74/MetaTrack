// ============================================================
// Central database-error translator
// ============================================================
// Every Supabase/PostgREST error used to be forwarded to the UI
// verbatim, so a paused project, a missing migration or an RLS
// policy change showed staff screens raw Postgres text such as
// "Could not find the 'contact_name' column of 'expense_claims'
// in the schema cache". The rule from now on:
//   1. The raw error is ALWAYS logged to the browser console with
//      the call context, so support can still diagnose it.
//   2. The string returned to the UI is short, plain English and
//      actionable - never Postgres internals.

/** Log the untouched error for diagnosis (browser console only). */
export const logRawDbError = (context: string, error: unknown): void => {
  if (!error) return;
  const e = error as { code?: string; message?: string; details?: string | null; hint?: string | null };
  console.error(`[MetaTrack/DB] ${context}`, {
    code: e.code || '',
    message: e.message || String(error),
    details: e.details || '',
    hint: e.hint || ''
  });
};

const GENERIC_DB_ERROR =
  'The system hit an unexpected database error. Please try again in a minute - if it keeps failing, contact the administrator.';

/**
 * Translate any Supabase (PostgREST / Postgres / Storage / Auth-adjacent)
 * error into a safe, actionable message. `context` names the call site
 * and only ever reaches the console log, never the screen.
 */
export const mapDbError = (error: unknown, context: string): string => {
  logRawDbError(context, error);
  const e = (error || {}) as { code?: string; message?: string };
  const msg: string = e.message || String(error || '');
  const code: string = e.code || '';

  if (msg === 'Failed to fetch' || /fetch failed|networkerror|load failed/i.test(msg)) {
    return 'Network error: the connection to the database failed. Check your internet connection and try again.';
  }
  if (code === 'PGRST301' || /jwt expired|token is expired|invalid jwt/i.test(msg)) {
    return 'Your session has expired - please log in again.';
  }
  // Missing table / column: the SQL migration has not been applied
  // (e.g. add_claim_contacts.sql), or the schema cache has not picked
  // the change up yet.
  if (
    code === 'PGRST204' || code === 'PGRST205' || code === '42703' || code === '42P01' ||
    /schema cache|does not exist|could not find the/i.test(msg)
  ) {
    return 'The database is missing a required update. Please contact the administrator to apply the latest SQL migration, then try again.';
  }
  // Row Level Security or grant problems.
  if (code === '42501' || /row-level security|permission denied|insufficient privilege/i.test(msg)) {
    return 'You do not have permission to do that. Contact the administrator if you believe this is a mistake.';
  }
  // Data rejected by a constraint.
  if (code === '23502' || code === '23514' || /violates (a )?(not-null|check) constraint/i.test(msg)) {
    return 'One of the values was rejected by the database. Please check the form and try again.';
  }
  if (code === '23503') {
    return 'This entry refers to a record that no longer exists. Please refresh the page and try again.';
  }
  if (code === '23505' || /duplicate key|unique constraint/i.test(msg)) {
    return 'This record already exists.';
  }
  if (/overloaded|timeout|temporar|internal error|service unavailable|bad gateway|internal server error/i.test(msg)) {
    return 'The database service reported a temporary problem. Please try again in a minute.';
  }
  // Anything that still smells like Postgres internals must never reach
  // the screen, even without a recognised code.
  if (code || /PGRST|relation|column|constraint|postgres|pg_|stack|schema/i.test(msg)) {
    return GENERIC_DB_ERROR;
  }
  // Plain-English messages (ours, or storage's human-readable ones) pass through.
  return msg || GENERIC_DB_ERROR;
};
