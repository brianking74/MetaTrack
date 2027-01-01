// ============================================================
// Netlify Function: set-staff-password
// ============================================================
// Lets a portal administrator set a NEW password for a staff member's
// login straight from the Admin Hub's inline edit panel ("Edit registry
// entry" -> "Login password (optional)"), replacing the email-reset-link
// detour when the admin simply needs to hand someone a working password.
//
// If the person has NO login account yet (they were added to the Staff
// Registry via the CSV upload, and "+ Add Staff" refuses duplicates), the
// account is CREATED here with the password the admin typed - the edit
// panel is the single place where registry entries get connected to logins.
//
// WHY A SERVER FUNCTION: changing a password requires the
// service_role key (auth.admin.updateUserById), which must NEVER be
// shipped to the browser. Same verification pattern as create-staff.
//
// Required Netlify environment variables (Site configuration ->
// Environment variables):
//   SUPABASE_SERVICE_ROLE_KEY - secret service_role key
//                               (Supabase -> Settings -> API)
//   SUPABASE_URL or VITE_SUPABASE_URL - project URL (the VITE_ one
//                               is normally already set for the build)
//   ADMIN_EMAILS - optional comma-separated override; defaults to
//                               admin@metabev.com,hr@meta-bev.com (the
//                               legacy single-recipient ADMIN_EMAIL is
//                               still honored if set)
//
// Called by the portal as:
//   POST /.netlify/functions/set-staff-password
//   Authorization: Bearer <the admin's Supabase access token>
//   { "email": "staff@meta-bev.com", "password": "new-password",
//     "fullName": "Lavie Ko" }   <- fullName optional, used for the
//                                   profile of a newly created account
//
// NOTE: sessions already open on another device keep working until
// their access token expires (at most one hour); the NEXT sign-in
// needs the new password.

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const ADMIN_EMAILS = (
  process.env.ADMIN_EMAILS ||
  process.env.ADMIN_EMAIL ||
  'admin@metabev.com,hr@meta-bev.com'
)
  .split(',')
  .map((e) => e.toLowerCase().trim())
  .filter(Boolean);

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Find the auth user by email (listUsers is paginated). */
const findAuthUser = async (adminClient, email) => {
  const perPage = 200;
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
    if (error) {
      return { error: 'Could not look up the login account: ' + (error.message || String(error)) };
    }
    const users = data?.users || [];
    const user = users.find((u) => (u.email || '').toLowerCase().trim() === email) || null;
    if (user) return { user };
    if (users.length < perPage) break; // last page
  }
  return { user: null };
};

export default async (req) => {
  if (req.method !== 'POST') {
    return json(405, { error: 'POST only' });
  }

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return json(500, {
      error:
        'Password reset is not configured yet: add SUPABASE_SERVICE_ROLE_KEY (secret key from Supabase -> Settings -> API) in Netlify -> Site configuration -> Environment variables, then redeploy the site.',
    });
  }

  // ---- 1) Verify the caller is logged in AND is a portal administrator ----
  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return json(401, { error: 'Missing admin session token. Please log in again.' });
  }

  // Client construction can throw on a misconfigured runtime (e.g. a Node
  // version without native WebSocket, which newer @supabase/realtime-js
  // requires). Catch it so the portal gets a readable error instead of a
  // bare Netlify 502.
  let adminClient;
  try {
    adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  } catch (err) {
    return json(500, {
      error:
        'Could not start the Supabase client inside the function: ' +
        String(err?.message || err) +
        ' - check the Netlify function runtime (Node 22+ required).',
    });
  }

  let callerEmail = '';
  try {
    const { data, error } = await adminClient.auth.getUser(token);
    if (error || !data?.user) {
      return json(401, { error: 'Invalid or expired session. Please log in again.' });
    }
    callerEmail = (data.user.email || '').toLowerCase();
  } catch (err) {
    return json(401, { error: 'Could not verify your session: ' + String(err) });
  }

  if (!ADMIN_EMAILS.includes(callerEmail)) {
    return json(403, { error: 'Only portal administrators can set passwords.' });
  }

  // ---- 2) Validate the input ----
  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'Invalid JSON body.' });
  }

  const email = String(body.email || '').toLowerCase().trim();
  const password = String(body.password || '');
  const fullName = String(body.fullName || '').trim();

  if (!emailRe.test(email)) return json(400, { error: 'Enter a valid email address.' });
  if (password.length < 6) {
    return json(400, { error: 'Password must be at least 6 characters.' });
  }

  // ---- 3) Find the login account by email ----
  let user = null;
  try {
    const found = await findAuthUser(adminClient, email);
    if (found.error) return json(500, { error: found.error });
    user = found.user;
  } catch (err) {
    return json(500, { error: 'Could not look up the login account: ' + String(err) });
  }

  // ---- 4) No login yet? Create it now with the password entered. ----
  // A person can exist in the Staff Registry (mid-year + final rows from
  // the CSV upload) without ever being given a login - "+ Add Staff"
  // refuses duplicates, so the edit panel is the only place that can
  // connect the registry entry to a login. Create the auth account here.
  let created = false;
  if (!user) {
    try {
      const { error } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true, // pre-provisioned by the admin - no verification email
        user_metadata: {
          full_name: fullName || email.split('@')[0],
          position: 'Staff Member',
          division: 'MetaBev',
          is_admin: false,
        },
      });
      if (error) {
        const msg = error.message || '';
        // Raced with another admin creating the same account: fall through
        // to the password update below (the account now exists).
        if (!msg.includes('already been registered') && error.code !== 'email_exists') {
          return json(400, { error: 'Supabase rejected the account: ' + msg });
        }
      } else {
        created = true;
      }
    } catch (err) {
      return json(500, { error: 'Account creation failed: ' + String(err) });
    }
  }

  // ---- 5) Set the new password (keeps the account confirmed) ----
  if (!created) {
    if (!user) {
      // The creation above hit the already-registered race - re-find.
      try {
        const found = await findAuthUser(adminClient, email);
        if (found.error) return json(500, { error: found.error });
        user = found.user;
      } catch (err) {
        return json(500, { error: 'Could not look up the login account: ' + String(err) });
      }
      if (!user) {
        return json(500, { error: `The login account for ${email} could not be found - please try again.` });
      }
    }
    try {
      const { error } = await adminClient.auth.admin.updateUserById(user.id, {
        password,
        email_confirm: true,
      });
      if (error) {
        return json(400, { error: 'Supabase rejected the new password: ' + (error.message || String(error)) });
      }
    } catch (err) {
      return json(500, { error: 'Password update failed: ' + String(err) });
    }
  }

  return json(200, {
    ok: true,
    email,
    created,
    message: created
      ? `Login account created for ${email} with the password you entered. Share it with them for their first sign-in.`
      : `Password updated for ${email}. Their next sign-in needs the new password; share it with them directly.`,
  });
};
