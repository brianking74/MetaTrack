// ============================================================
// Netlify Function: onedrive-receipt-view
// ============================================================
// Mints a fresh, short-lived OneDrive download URL for a receipt.
//
//   GET /.netlify/functions/onedrive-receipt-view?claimId=<uuid>
//   Authorization: Bearer <caller's Supabase access token>
//
// Authorization is delegated ENTIRELY to the database RLS: the claim row
// is queried with the CALLER'S OWN token (anon client + Authorization
// header), so exactly the rows the caller can see in the portal are the
// rows whose receipts this function will serve - staff their own,
// managers their team's, the GM their queue, admins everything. The
// service-role key is used only to verify the session itself.
//
// The returned @microsoft.graph.downloadUrl is preauthenticated and
// expires quickly. It is generated per view and NEVER stored - the
// claim row keeps the stable receipt_file_id, and every view gets a
// fresh URL.
//
// Legacy claims (receipt_path set, no receipt_file_id) are served by
// the original Supabase signed-URL path in services/expenses.ts and
// never reach this function.

import { createClient } from '@supabase/supabase-js';
import { onedriveConfig, getAppToken, graphCall, TEST_MODE } from './_lib/onedrive-graph.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
// RLS-scoped reads happen with the anon key + the caller's bearer token.
const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

export default async (req) => {
  if (req.method !== 'GET') {
    return json(405, { error: 'GET only' });
  }

  const config = onedriveConfig();
  if (!config.configured) {
    return json(500, {
      error:
        'Receipt storage is not configured yet: missing Netlify environment variable(s): ' +
        config.missing.join(', ') +
        '. See supabase/EXPENSES_RUNBOOK.md, OneDrive section.',
    });
  }
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !ANON_KEY) {
    return json(500, {
      error:
        'Receipt storage is not configured: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and VITE_SUPABASE_ANON_KEY are all required (they are already set for the rest of the portal).',
    });
  }

  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return json(401, { error: 'Missing session token. Please log in again.' });
  }

  // 1) Verify the session (service-role client, same as create-staff).
  let callerEmail = '';
  try {
    const authClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data?.user) {
      return json(401, { error: 'Invalid or expired session. Please log in again.' });
    }
    callerEmail = (data.user.email || '').toLowerCase();
  } catch (err) {
    return json(500, { error: 'Could not verify your session: ' + String(err?.message || err) });
  }

  const claimId = (new URL(req.url).searchParams.get('claimId') || '').trim();
  if (!claimId) {
    return json(400, { error: 'Missing claimId query parameter.' });
  }

  // 2) Visibility through RLS: query the claim AS the caller. If the row
  //    does not come back, the caller must not see this receipt - same
  //    rules as every list and queue in the portal.
  let claimRow = null;
  try {
    const rlsClient = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data, error } = await rlsClient
      .from('expense_claims')
      .select('id, receipt_file_id')
      .eq('id', claimId)
      .maybeSingle();
    if (error) {
      return json(500, { error: 'Could not check claim access: ' + (error.message || 'database error') });
    }
    claimRow = data;
  } catch (err) {
    return json(500, { error: 'Could not check claim access: ' + String(err?.message || err) });
  }

  const fileId = claimRow?.receipt_file_id;
  if (!claimRow || !fileId) {
    return json(404, {
      error: 'Receipt not found (or your account cannot see this claim).',
    });
  }

  // 3) Mint a fresh temporary download URL.
  let token2;
  try {
    token2 = await getAppToken(config);
  } catch (err) {
    return json(502, { error: 'OneDrive authentication failed: ' + String(err?.message || err) });
  }
  const meta = await graphCall(config, token2, 'GET', `/drives/${config.driveId}/items/${fileId}`);
  const metaBody = await meta.json().catch(() => null);
  if (!meta.ok || !metaBody) {
    return json(502, { error: `OneDrive metadata request failed: HTTP ${meta.status}` });
  }
  const downloadUrl = metaBody['@microsoft.graph.downloadUrl'];
  const httpsOk = typeof downloadUrl === 'string' && downloadUrl.startsWith('https://');
  // The http allowance exists ONLY for the offline mock tests, where the
  // Graph base is pointed at a local server. Live endpoints must be https.
  const testOk = TEST_MODE && typeof downloadUrl === 'string' && downloadUrl.startsWith('http://');
  if (!httpsOk && !testOk) {
    return json(502, { error: 'OneDrive did not return a usable download URL.' });
  }

  return json(200, { ok: true, url: downloadUrl, name: metaBody.name || 'receipt' });
};
