import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quotaProviderSchemasV1 } from "@openchamber/sdk/schemas";
import { updateAccounts } from "../../shared/accounts.ts";
import { parseCredentialBlob } from "../../shared/creds.ts";
import { readState, setNeedsLogin, updateState } from "../../shared/state.ts";
import { quotaRoute } from "./quota-route.ts";
import { refreshAllUsage, resetUsageCooldownsForTests } from "./usage.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pool-refresh-"));
  resetUsageCooldownsForTests();
  updateAccounts((f) => {
    f.accounts.push(
      { id: "aaaaaa", label: "a", configDir: join(dir, "a"), order: 0, enabled: true },
      { id: "bbbbbb", label: "b", configDir: join(dir, "b"), order: 1, enabled: true },
    );
  }, dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const readCredential = async (d: string) => ({ accessToken: /[\\/]a$/.test(d) ? "ta" : "tb", expiresAt: null, subscriptionType: "pro" });
const body = { limits: [{ kind: "session", percent: 40, resets_at: "2030-01-01T00:00:00Z" }] };
type Mode = "ok" | "401" | "throw";
const fetchBy = (modes: { a: Mode; b: Mode }) => (async (_u: any, init: any) => {
  const mode = new Headers(init.headers).get("authorization") === "Bearer ta" ? modes.a : modes.b;
  if (mode === "throw") throw new Error("network down");
  return mode === "401" ? new Response("", { status: 401 }) : Response.json(body);
}) as any;

describe("refreshAllUsage", () => {
  it("after a 401, only an expired renewable login can return to rotation without a usage response", async () => {
    const read = async (d: string) => parseCredentialBlob(JSON.stringify({
      claudeAiOauth: { ...await readCredential(d), expiresAt: 2000, refreshToken: d === join(dir, "a") ? "renew" : undefined },
    }));
    const fetch = fetchBy({ a: "401", b: "401" });
    await refreshAllUsage(dir, { readCredential: read, fetch, now: () => 1000 });
    expect(readState(dir).accounts.aaaaaa.needsLogin).toBe(true);
    const expired = { readCredential: read, fetch: (async () => { throw new Error("unexpected fetch"); }) as any, now: () => 2000 };
    const results = await refreshAllUsage(dir, expired);
    expect(results.aaaaaa.ok).toBe(false);
    expect(results.aaaaaa).toMatchObject({ error: expect.stringContaining("token expired") });
    const { accounts } = readState(dir);
    expect(accounts.aaaaaa.needsLogin).toBe(false);
    expect(accounts.bbbbbb.needsLogin).toBe(true);
    // A failed turn is stronger evidence than a failed usage probe.
    updateState((s) => setNeedsLogin(s, "aaaaaa", true), dir);
    await refreshAllUsage(dir, expired);
    expect(readState(dir).accounts.aaaaaa.needsLogin).toBe(true);
  });

  it("one failing account does not affect the other; a later success clears needsLogin", async () => {
    await refreshAllUsage(dir, { readCredential, fetch: fetchBy({ a: "ok", b: "401" }) });
    let s = readState(dir);
    expect(s.accounts.aaaaaa.windows.five_hour?.usedPercent).toBe(40);
    expect(s.accounts.aaaaaa.needsLogin).toBe(false);
    expect(s.accounts.bbbbbb.needsLogin).toBe(true);
    expect(s.accounts.bbbbbb.windows.five_hour).toBeUndefined();
    await refreshAllUsage(dir, { readCredential, fetch: fetchBy({ a: "ok", b: "ok" }) });
    s = readState(dir);
    expect(s.accounts.bbbbbb.needsLogin).toBe(false);
    expect(s.accounts.bbbbbb.windows.five_hour?.usedPercent).toBe(40);
  });

  it("a network failure keeps the previous windows and the needsLogin flag", async () => {
    await refreshAllUsage(dir, { readCredential, fetch: fetchBy({ a: "ok", b: "401" }), now: () => 1000 });
    await refreshAllUsage(dir, { readCredential, fetch: fetchBy({ a: "throw", b: "throw" }), now: () => 2000 });
    const s = readState(dir);
    expect(s.accounts.aaaaaa.windows.five_hour?.usedPercent).toBe(40);
    expect(s.accounts.aaaaaa.needsLogin).toBe(false);
    expect(s.accounts.bbbbbb.needsLogin).toBe(true);
  });

  it("a credential read error leaves needsLogin and the windows alone; not-found sets needsLogin", async () => {
    await refreshAllUsage(dir, { readCredential, fetch: fetchBy({ a: "ok", b: "ok" }), now: () => 1000 });
    const errored = async () => ({ cred: null, reason: "error" as const, message: "Keychain access failed (exit 51)" });
    const out = await refreshAllUsage(dir, { readCredentialDetailed: errored, fetch: fetchBy({ a: "ok", b: "ok" }), now: () => 2000 });
    expect(out.aaaaaa).toMatchObject({ ok: false });
    expect((out.aaaaaa as any).needsLogin).toBeUndefined();
    let s = readState(dir);
    expect(s.accounts.aaaaaa.needsLogin).toBe(false);
    expect(s.accounts.bbbbbb.needsLogin).toBe(false);
    expect(s.accounts.aaaaaa.windows.five_hour?.usedPercent).toBe(40);
    const missing = async () => ({ cred: null, reason: "not-found" as const });
    await refreshAllUsage(dir, { readCredentialDetailed: missing, fetch: fetchBy({ a: "ok", b: "ok" }), now: () => 3000 });
    s = readState(dir);
    expect(s.accounts.aaaaaa.needsLogin).toBe(true);
    expect(s.accounts.aaaaaa.windows.five_hour?.usedPercent).toBe(40);
  });

  it("a corrupt accounts.json at write time does not block on the lock", async () => {
    const corrupting = (async () => {
      writeFileSync(join(dir, "accounts.json"), "{bad");
      return Response.json(body);
    }) as any;
    const started = Date.now();
    const out = await refreshAllUsage(dir, { readCredential, fetch: corrupting });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(Object.keys(out).sort()).toEqual(["aaaaaa", "bbbbbb"]);
  });

  it("a 429 cooldown is kept in state.json, so another process skips the account too", async () => {
    let calls = 0;
    const limited = (async () => { calls++; return new Response("", { status: 429, headers: { "retry-after": "120" } }); }) as any;
    await refreshAllUsage(dir, { readCredential, fetch: limited, now: () => 1000 });
    expect(readState(dir).accounts.aaaaaa.usageCooldownUntil).toBe(1000 + 120_000);
    resetUsageCooldownsForTests(); // a fresh process has no in-memory cooldown
    calls = 0;
    const out = await refreshAllUsage(dir, { readCredential, fetch: limited, now: () => 2000 });
    expect(calls).toBe(0);
    expect(out.aaaaaa).toMatchObject({ ok: false, error: expect.stringContaining("rate-limited") });
    await refreshAllUsage(dir, { readCredential, fetch: fetchBy({ a: "ok", b: "ok" }), now: () => 1000 + 120_001 });
    expect(readState(dir).accounts.aaaaaa.windows.five_hour?.usedPercent).toBe(40);
  });

  it("does not write state for an account removed while the reads were in flight", async () => {
    const slow = (async () => {
      updateAccounts((f) => { f.accounts = f.accounts.filter((a) => a.id !== "bbbbbb"); }, dir);
      return Response.json(body);
    }) as any;
    await refreshAllUsage(dir, { readCredential, fetch: slow });
    expect(readState(dir).accounts.bbbbbb).toBeUndefined();
    expect(readState(dir).accounts.aaaaaa).toBeDefined();
  });
});

const goodBody = JSON.stringify({ v: 1, requestId: "r1", method: "usage.read", provider: "ext-claude-pool", input: { credentials: {} } });
const req = (b: string) => ({ method: "POST", path: "/quota", query: new URLSearchParams(), body: b });

describe("POST /quota route", () => {
  it("rejects a body that is not a usage call with 400", async () => {
    const r = await quotaRoute({ dataDir: dir, readCredential, fetch: fetchBy({ a: "ok", b: "ok" }) })(req("{}"));
    expect(r.status).toBe(400);
  });

  it("answers a valid call with ok:true and a schema-valid, configured answer", async () => {
    const r = await quotaRoute({ dataDir: dir, readCredential, fetch: fetchBy({ a: "ok", b: "401" }) })(req(goodBody));
    expect(r.status).toBe(200);
    const out = r.body as { ok: boolean; data: any };
    expect(out.ok).toBe(true);
    expect(out.data.configured).toBe(true);
    expect(quotaProviderSchemasV1.usage.safeParse(out.data).success).toBe(true);
    expect(Object.keys(out.data.usage.models)).toContain("b (sign in again)");
  });
});
