// ============================================================
// Shared helpers for the OneDrive receipt functions
// ============================================================
// Lives in a subdirectory without an index file, so Netlify treats it
// as a plain module (NOT a deployable function) and bundles it into
// whichever function imports it.
//
// Required Netlify environment variables (Site configuration ->
// Environment variables; values come from the client's OneDrive
// developer handoff guide):
//   MS_TENANT_ID        - Entra Directory (tenant) ID
//   MS_CLIENT_ID        - application (client) ID of the E_T Expense app
//   MS_CLIENT_SECRET    - the client secret VALUE (never the Secret ID)
//   ONEDRIVE_DRIVE_ID   - driveId of the storage OneDrive
//   ONEDRIVE_FOLDER_ID  - item id of the granted folder
//                         ("E-T Expense Database"; point it at the UAT
//                         sibling folder during UAT, at the production
//                         folder for go-live)
// Optional:
//   EXPENSE_PILOT_EMAILS - comma-separated allowlist; when set, only
//                          these accounts may UPLOAD receipts (mirrors
//                          EXPENSES_PILOT_EMAILS in constants.ts). Unset
//                          = any signed-in user may upload.
//
// Test-only overrides (never set in production; used by the offline
// mock tests to point the functions at a local fake Graph):
//   ONEDRIVE_TOKEN_URL, ONEDRIVE_GRAPH_BASE

const DEFAULT_TOKEN_URL_BASE = 'https://login.microsoftonline.com';
const DEFAULT_GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

// Read once per Lambda instance (env is stable for the instance's life).
const TOKEN_URL_BASE = process.env.ONEDRIVE_TOKEN_URL || DEFAULT_TOKEN_URL_BASE;
const GRAPH_BASE = process.env.ONEDRIVE_GRAPH_BASE || DEFAULT_GRAPH_BASE;
export const TEST_MODE = TOKEN_URL_BASE !== DEFAULT_TOKEN_URL_BASE || GRAPH_BASE !== DEFAULT_GRAPH_BASE;

export const onedriveConfig = () => {
  const tenantId = process.env.MS_TENANT_ID || '';
  const clientId = process.env.MS_CLIENT_ID || '';
  const clientSecret = process.env.MS_CLIENT_SECRET || '';
  const driveId = process.env.ONEDRIVE_DRIVE_ID || '';
  const folderId = process.env.ONEDRIVE_FOLDER_ID || '';
  const missing = [
    ['MS_TENANT_ID', tenantId],
    ['MS_CLIENT_ID', clientId],
    ['MS_CLIENT_SECRET', clientSecret],
    ['ONEDRIVE_DRIVE_ID', driveId],
    ['ONEDRIVE_FOLDER_ID', folderId],
  ]
    .filter(([, v]) => !v)
    .map(([k]) => k);
  return { tenantId, clientId, clientSecret, driveId, folderId, missing, configured: missing.length === 0 };
};

// ---------------------------------------------------------------------------
// Application token (client credentials), cached in module memory.
// OneDrive is called per claim submission/view, so the cache avoids a
// token round-trip on every request. Tokens live ~1 hour; refresh happens
// with a 60-second safety margin. The client secret is NEVER logged and
// never leaves the server.
// ---------------------------------------------------------------------------
let cachedToken = null; // { token, expiresAtMs }

export async function getAppToken(config) {
  if (cachedToken && cachedToken.expiresAtMs > Date.now() + 60_000) {
    return cachedToken.token;
  }
  const form = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });
  const res = await fetch(`${TOKEN_URL_BASE}/${config.tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.access_token) {
    const detail = body?.error ? `${body.error}: ${body.error_description || ''}` : `HTTP ${res.status}`;
    throw new Error(`OneDrive token request failed (${detail})`);
  }
  cachedToken = {
    token: body.access_token,
    expiresAtMs: Date.now() + Math.max(60, Number(body.expires_in) || 3600) * 1000,
  };
  return cachedToken.token;
}

/** One Graph call with the application bearer token attached. */
export async function graphCall(config, token, method, path, init = {}) {
  const headers = { Authorization: `Bearer ${token}`, ...(init.headers || {}) };
  const options = { method, headers };
  if (init.body !== undefined) options.body = init.body;
  return fetch(`${GRAPH_BASE}${path}`, options);
}

// ---------------------------------------------------------------------------
// File naming
// ---------------------------------------------------------------------------
// Every receipt file is owner-stamped so ownership can be verified later
// WITHOUT a database row (needed for the orphan cleanup after a failed
// insert): <claimId>-<email slug>-<sanitized original name>.
// Example: 0d21...-siksikc-meta-bev-com-receipt-march.png

/** Email -> URL/OneDrive-safe slug used inside receipt file names. */
export const emailSlug = (email) =>
  (email || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'user';

/** Keep only characters that are safe in a URL path segment on OneDrive. */
export const sanitizeFileName = (name) => {
  const cleaned = String(name || '')
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'receipt').slice(-80);
};

export const buildReceiptFileName = (claimId, email, originalName) =>
  `${claimId}-${emailSlug(email)}-${sanitizeFileName(originalName)}`;
