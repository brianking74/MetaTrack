
import { createClient } from '@supabase/supabase-js';
import { Assessment } from '../types';
import { mapDbError } from './dbErrors.ts';

// Credentials are injected at build time from environment variables
// (Netlify -> Site settings -> Environment variables, or .env.local for dev).
// Never hardcode them here: this file ships to every visitor's browser.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

const isConfigured = () => {
return !!SUPABASE_URL && !!SUPABASE_ANON_KEY && SUPABASE_URL.includes('supabase.co') && SUPABASE_ANON_KEY.length > 20;};

// Exported for the expense module (storage uploads, claim queries) so the
// client is created exactly once with the same env-var checks.
export const supabase = isConfigured() ? createClient(SUPABASE_URL!, SUPABASE_ANON_KEY!) : null;

const NOT_CONFIGURED_ERROR = 'Supabase environment variables are missing (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY). Set them in Netlify -> Site settings -> Environment variables, then redeploy.';

// Translate raw Auth errors into safe, actionable messages.
// Supabase returns the same generic error for "no such user" and "wrong
// password" on purpose (prevents account enumeration), so we do too.
const mapAuthError = (message: string): string => {
  if (message.includes('Invalid login credentials')) {
    return 'Email or password is incorrect. If your account was just created or the password was reset, contact your administrator.';
  }
  if (message.includes('Email not confirmed')) {
    return 'This account has not been confirmed yet. Contact your administrator.';
  }
  if (message.includes('Too many requests') || message.includes('rate limit')) {
    return 'Too many login attempts. Please wait a minute and try again.';
  }
  // Unknown auth errors (platform outages, misconfiguration) must not show
  // raw platform text on the sign-in screen.
  return 'Sign-in is temporarily unavailable. Please try again in a minute, and contact the administrator if it keeps failing.';
};

// Passwords must never travel back into the database inside the JSON blob.
// (They are removed from the type system in Stage 2, but old records fetched
// from the DB or legacy CSV uploads may still carry them - strip defensively.)
const stripSecrets = (a: Assessment): Assessment => {
  const { managerPassword: _mp, employeePassword: _ep, ...rest } = a as Assessment & Record<string, unknown>;
  return rest as Assessment;
};

/**
 * Fresh access token for privileged calls. supabase.auth.getSession()
 * returns the CACHED session without checking the clock - a tab that
 * sat idle past the 1-hour access-token expiry (laptop asleep, tab in
 * the background, refresh-token rotation race) still hands out the old
 * token, and the Netlify functions then answer 401 "Invalid or expired
 * session". Refresh proactively whenever the token is missing or has
 * expired (with a small clock-skew margin). If the refresh itself
 * fails, the session is unsalvageable - clear it so the app's
 * onSignedOut handler resets the UI to the login screen.
 */
export const freshAccessToken = async (): Promise<{ token: string; error?: string }> => {
  if (!supabase) return { token: '', error: NOT_CONFIGURED_ERROR };
  const { data } = await supabase.auth.getSession();
  const session = data?.session;
  const expiresAtMs = (session?.expires_at ?? 0) * 1000;
  if (session?.access_token && expiresAtMs > Date.now() + 30_000) {
    return { token: session.access_token };
  }
  const { data: refreshed, error } = await supabase.auth.refreshSession();
  const newSession = refreshed?.session;
  if (error || !newSession?.access_token) {
    try { await supabase.auth.signOut(); } catch { /* already cleared */ }
    return { token: '', error: 'Your session has expired - please log in again.' };
  }
  return { token: newSession.access_token };
};

export const supabaseService = {
  /** True when a Supabase Auth session exists (or can be restored). */
  async getSession(): Promise<{ email: string | null }> {
    if (!supabase) return { email: null };
    try {
      const { data } = await supabase.auth.getSession();
      return { email: data.session?.user?.email?.toLowerCase() ?? null };
    } catch {
      return { email: null };
    }
  },

  /** Real server-side login. Replaces the old browser-side password checks. */
  async signIn(email: string, password: string): Promise<{ success: boolean; error?: string }> {
    if (!supabase) return { success: false, error: NOT_CONFIGURED_ERROR };
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.toLowerCase().trim(),
        password
      });
      if (error) return { success: false, error: mapAuthError(error.message) };
      return { success: true };
    } catch (err: any) {
      if (err.message === 'Failed to fetch') {
        return { success: false, error: 'Network Error: Cannot reach Supabase. Check your connection or ad-blocker.' };
      }
      return { success: false, error: 'Something went wrong while contacting the sign-in service. Please try again in a minute.' };
    }
  },

  async signOut(): Promise<void> {
    if (!supabase) return;
    try {
      await supabase.auth.signOut();
    } catch {
      // Signing out must never block the UI.
    }
  },

  /** Fires when this tab (or another tab) signs out, so we can reset the UI. */
  onSignedOut(callback: () => void): () => void {
    if (!supabase) return () => {};
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') callback();
    });
    return () => data.subscription.unsubscribe();
  },

  /** Fires PASSWORD_RECOVERY when the app is opened via a reset-email link. */
  onPasswordRecovery(callback: () => void): () => void {
    if (!supabase) return () => {};
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') callback();
    });
    return () => data.subscription.unsubscribe();
  },

  /**
   * Sends the self-service "set a new password" email. Supabase replies
   * with success even for unknown addresses (prevents account
   * enumeration) - the caller must show a generic confirmation.
   */
  async sendPasswordReset(email: string): Promise<{ success: boolean; error?: string }> {
    if (!supabase) return { success: false, error: NOT_CONFIGURED_ERROR };
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.toLowerCase().trim(), {
        // The email link lands back on this same SPA; Supabase appends the
        // recovery token as a URL fragment. The site URL must be whitelisted
        // under Supabase -> Authentication -> URL Configuration -> Redirect URLs.
        redirectTo: window.location.origin + window.location.pathname,
      });
      if (error) return { success: false, error: mapAuthError(error.message) };
      return { success: true };
    } catch (err: any) {
      if (err.message === 'Failed to fetch') {
        return { success: false, error: 'Network Error: Cannot reach Supabase. Check your connection or ad-blocker.' };
      }
      return { success: false, error: 'Could not send the reset email. Please try again in a minute.' };
    }
  },

  /** Sets a new password for the user whose recovery link created the session. */
  async updatePassword(newPassword: string): Promise<{ success: boolean; error?: string }> {
    if (!supabase) return { success: false, error: NOT_CONFIGURED_ERROR };
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        if (error.message.includes('Auth session') || error.message.includes('session missing')) {
          return { success: false, error: 'This reset link has expired or was already used. Request a new link and try again.' };
        }
        return { success: false, error: 'Could not update the password. Please try again in a minute. (' + mapDbError(error, 'updatePassword') + ')' };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: 'Could not update the password. Please try again in a minute.' };
    }
  },

  async checkConnection(): Promise<{ success: boolean; error?: string }> {
    if (!supabase) return { success: false, error: NOT_CONFIGURED_ERROR };
    try {
      // Under RLS an anonymous/unauthorised select returns an empty page with
      // no error - that still proves the API is reachable.
      const { error } = await supabase.from('assessments').select('id').limit(1);

      if (error) {
        if (error.code === 'PGRST301') return { success: false, error: 'Database project is likely paused or key is invalid.' };
        return { success: false, error: mapDbError(error, 'checkConnection') };
      }
      return { success: true };
    } catch (err: any) {
      // This is where "Failed to fetch" usually originates
      if (err.message === 'Failed to fetch') {
        return { success: false, error: 'Network Error: Cannot reach Supabase. Your project might be paused or blocked by an ad-blocker.' };
      }
      return { success: false, error: mapDbError(err, 'checkConnection') };
    }
  },

  /**
   * Returns every row the signed-in user is allowed to see (Row Level
   * Security decides): staff -> own reviews, managers -> their reports,
   * admin -> everything. Anonymous callers get an empty array.
   */
  async getAllAssessments(): Promise<{ data: Assessment[]; error?: string }> {
    if (!supabase) return { data: [], error: NOT_CONFIGURED_ERROR };
    try {
      const { data, error } = await supabase.from('assessments').select('data');
      if (error) throw error;
      return { data: (data || []).map(row => stripSecrets(row.data as Assessment)) };
    } catch (err: any) {
      return { data: [], error: mapDbError(err, 'getAllAssessments') };
    }
  },

  async bulkSaveAssessments(assessments: Assessment[]): Promise<{ success: boolean; error?: string }> {
    if (!supabase) return { success: false, error: NOT_CONFIGURED_ERROR };
    if (assessments.length === 0) return { success: true };

    try {
      const payload = assessments.map(a => ({
        id: a.id,
        email: (a.employeeDetails.email || '').toLowerCase().trim(),
        manager_email: (a.managerEmail || '').toLowerCase().trim(),
        data: stripSecrets(a),
        updated_at: new Date().toISOString()
      }));

      const { error } = await supabase
        .from('assessments')
        .upsert(payload, { onConflict: 'id' });

      if (error) {
        return { success: false, error: mapDbError(error, 'bulkSaveAssessments') };
      }

      return { success: true };
    } catch (err: any) {
      const userError = err.message === 'Failed to fetch'
        ? 'Network Error: Connection to Database failed. Please check if your Supabase project is paused or if you are offline.'
        : mapDbError(err, 'bulkSaveAssessments');
      return { success: false, error: userError };
    }
  },

  async saveAssessment(assessment: Assessment): Promise<{ success: boolean; error?: string }> {
    if (!supabase) return { success: false, error: NOT_CONFIGURED_ERROR };

    try {
      const payload = {
        id: assessment.id,
        email: (assessment.employeeDetails.email || '').toLowerCase().trim(),
        manager_email: (assessment.managerEmail || '').toLowerCase().trim(),
        data: stripSecrets(assessment),
        updated_at: new Date().toISOString()
      };

      const { error } = await supabase
        .from('assessments')
        .upsert(payload, { onConflict: 'id' });

      if (error) throw error;
      return { success: true };
    } catch (err: any) {
      const userError = err.message === 'Failed to fetch'
        ? 'Network Error: Connection to Database failed. Please check if your Supabase project is paused or if you are offline.'
        : mapDbError(err, 'saveAssessment');
      return { success: false, error: userError };
    }
  },

  async deleteAssessment(id: string): Promise<{ success: boolean; error?: string }> {
    if (!supabase) return { success: false, error: NOT_CONFIGURED_ERROR };
    const { error } = await supabase.from('assessments').delete().eq('id', id);
    if (error) return { success: false, error: mapDbError(error, 'deleteAssessment') };
    return { success: true };
  },

  // Creates the Supabase Auth account for a new staff member via the
  // create-staff Netlify Function (the service_role key stays on the
  // server). The registry rows themselves are written separately by the
  // regular bulk-upload path - this call ONLY provisions the login.
  async createStaffAuth(
    payload: { fullName: string; email: string; password: string; managerName: string }
  ): Promise<{ success: boolean; authCreated?: boolean; message?: string; error?: string }> {
    if (!supabase) return { success: false, error: NOT_CONFIGURED_ERROR };
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) {
        return { success: false, error: 'Your session has expired - please log in again.' };
      }
      const res = await fetch('/.netlify/functions/create-staff', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, error: body.error || `Server error ${res.status}` };
      }
      return { success: true, authCreated: body.authCreated, message: body.message };
    } catch (err: any) {
      const userError = err?.message === 'Failed to fetch'
        ? 'Network error: could not reach the create-staff function.'
        : String(err?.message || err);
      return { success: false, error: userError };
    }
  },

  /**
   * ADMIN: set a new password for an existing staff member's login
   * via the set-staff-password Netlify function (service_role stays
   * server-side). Used from the Admin Hub's inline edit panel, next
   * to the name corrections - no email reset link needed.
   */
  async setStaffPassword(
    email: string,
    newPassword: string
  ): Promise<{ success: boolean; message?: string; error?: string }> {
    if (!supabase) return { success: false, error: NOT_CONFIGURED_ERROR };
    try {
      const { token, error: sessionError } = await freshAccessToken();
      if (sessionError || !token) {
        return { success: false, error: sessionError || 'Your session has expired - please log in again.' };
      }
      const res = await fetch('/.netlify/functions/set-staff-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ email: email.toLowerCase().trim(), password: newPassword }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, error: body.error || `Server error ${res.status}` };
      }
      return { success: true, message: body.message };
    } catch (err: any) {
      const userError = err?.message === 'Failed to fetch'
        ? 'Network error: could not reach the set-staff-password function.'
        : String(err?.message || err);
      return { success: false, error: userError };
    }
  }
};
