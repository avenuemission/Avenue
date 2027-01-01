import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Supabase and leaderFetch are replaced, so nothing touches the network.
const h = vi.hoisted(() => ({ signOut: vi.fn(), leaderFetch: vi.fn(), getSession: vi.fn(), verifyOtp: vi.fn() }));
vi.mock("@/lib/client/supabaseBrowser", () => ({
  supabase: { auth: { signOut: h.signOut, getSession: h.getSession, verifyOtp: h.verifyOtp } },
}));
vi.mock("@/lib/client/leaderFetch", () => ({ leaderFetch: h.leaderFetch }));

import { logout, verifyCode } from "./auth";
import { dedupedLeaderJson } from "./dedupeFetch";

beforeEach(() => {
  h.signOut.mockReset().mockResolvedValue({ error: null });
  h.leaderFetch.mockReset().mockImplementation(async () => new Response(JSON.stringify({ full_access: true }), { status: 200 }));
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { removeItem: vi.fn(), getItem: vi.fn(), setItem: vi.fn() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("logout", () => {
  it("drops the shared leader reads, so the next leader never sees the last one's answers", async () => {
    await dedupedLeaderJson("/api/leader-access");
    logout();
    await dedupedLeaderJson("/api/leader-access");
    expect(h.leaderFetch).toHaveBeenCalledTimes(2);
  });

  it("still clears the cached user and signs out locally", () => {
    logout();
    expect(localStorage.removeItem).toHaveBeenCalledWith("avenue_auth_session");
    expect(h.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});

describe("verifyCode", () => {
  const session = { access_token: "t", user: { id: "u1", email: "ana@example.com" } };
  const fetchMock = vi.fn();

  beforeEach(() => {
    h.getSession.mockReset().mockResolvedValue({ data: { session: null } });
    h.verifyOtp.mockReset().mockResolvedValue({ data: { session }, error: null });
    fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify({ name: "Ana" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  it("signs in with the code", async () => {
    await expect(verifyCode(" Ana@Example.com ", "123456")).resolves.toEqual({ id: "u1", email: "ana@example.com", name: "Ana" });
  });

  it("keeps the session when the connection drops, so a second press needs no new code", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(verifyCode("ana@example.com", "123456")).rejects.toThrow(/Press Sign in again/);
    expect(h.signOut).not.toHaveBeenCalled();

    h.getSession.mockResolvedValue({ data: { session } });
    await expect(verifyCode("ana@example.com", "123456")).resolves.toMatchObject({ name: "Ana" });
    expect(h.verifyOtp).toHaveBeenCalledTimes(1);
  });

  it("never reuses a session that belongs to someone else", async () => {
    h.getSession.mockResolvedValue({ data: { session: { access_token: "x", user: { id: "u2", email: "ben@example.com" } } } });
    await verifyCode("ana@example.com", "123456");
    expect(h.verifyOtp).toHaveBeenCalledTimes(1);
  });

  it("signs out an email that is not a leader", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Not a leader account" }), { status: 403 }));
    await expect(verifyCode("ana@example.com", "123456")).rejects.toThrow("Not a leader account");
    expect(h.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
