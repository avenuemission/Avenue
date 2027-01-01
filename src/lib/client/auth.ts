// ============================================
// LEADER AUTH
// Sign-in is an emailed numeric code (Supabase Auth). supabase-js keeps
// the real session. The small cache under avenue_auth_session only lets
// pages render a name without waiting: the server never trusts it.
// ============================================
import { supabase } from "@/lib/client/supabaseBrowser";
import { AUTH_STORAGE_KEY, getCurrentUser } from "@/lib/client/authSession";
import { clearLeaderCache } from "@/lib/client/dedupeFetch";

export interface User {
  id: string;
  email: string;
  name: string;
}

const LEGACY_USERS_KEY = "avenue_users";

async function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

export async function requestCode(email: string): Promise<void> {
  const res = await postJson("/api/auth/request-code", { email });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Could not send a code. Please try again.");
  }
}

export async function verifyCode(email: string, code: string): Promise<User> {
  const cleanEmail = email.trim().toLowerCase();
  // A code works once. If it was accepted but the access check below then
  // failed (patchy wifi), pressing Sign in again carries on from the session
  // this device already holds, rather than needing another code.
  const held = (await supabase.auth.getSession()).data.session;
  let session = held?.user.email?.toLowerCase() === cleanEmail ? held : null;
  if (!session) {
    const { data, error } = await supabase.auth.verifyOtp({ email: cleanEmail, token: code.trim(), type: "email" });
    if (error || !data.session) throw new Error(error?.message || "That code did not work. Please try again.");
    session = data.session;
  }

  const res = await fetch("/api/leader-access", {
    headers: { authorization: `Bearer ${session.access_token}` },
  }).catch(() => null);
  if (!res || res.status >= 500) {
    throw new Error("Your code worked, but the connection dropped. Press Sign in again.");
  }
  const info = await res.json().catch(() => ({}));
  if (!res.ok) {
    await supabase.auth.signOut({ scope: "local" });
    throw new Error(info.error || "This email is not registered as a leader.");
  }

  const user: User = { id: session.user.id, email: cleanEmail, name: info.name || cleanEmail };
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
  localStorage.removeItem(LEGACY_USERS_KEY);
  return user;
}

// Asks for access (a new email becomes a pending leaders row and the admin
// is told; the answer is the same for an email already registered), then
// sends a sign-in code. `company` is the form's honeypot.
export async function requestAccess(name: string, email: string, company = ""): Promise<void> {
  const res = await postJson("/api/leader-access", { email: email.trim().toLowerCase(), name: name.trim(), company });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Could not register. Please try again.");
  }
  await requestCode(email);
}

export const logout = (): void => {
  if (typeof window === "undefined") return;
  localStorage.removeItem(AUTH_STORAGE_KEY);
  localStorage.removeItem(LEGACY_USERS_KEY);
  // The shared leader reads belong to this leader: never hand them to the next.
  clearLeaderCache();
  // Local scope: signing out here never ends the leader's sessions on
  // their other devices.
  void supabase.auth.signOut({ scope: "local" });
};

// Re-exported so existing leader-page imports keep working.
export { getCurrentUser };

