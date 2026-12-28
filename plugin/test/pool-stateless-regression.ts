/**
 * Regression: stateless Generate.text calls bypass session hooks and arrive
 * without any x-claude-pool-* or x-opencode-claude-* headers. In pool mode
 * with enabled accounts they route through the pool with failover and no
 * conversation binding; pool mode off, empty accounts, or hooked requests keep
 * their existing pass-through behavior.
 * Run: bun plugin/test/pool-stateless-regression.ts
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "pool-stateless-"));
const emptyHome = mkdtempSync(join(tmpdir(), "pool-stateless-empty-"));
const A_DIR = mkdtempSync(join(tmpdir(), "pool-stateless-a-"));
const B_DIR = mkdtempSync(join(tmpdir(), "pool-stateless-b-"));
const EXPLICIT_DIR = mkdtempSync(join(tmpdir(), "pool-stateless-exp-"));
process.env.CLAUDE_POOL_HOME = home;

const { updateAccounts } = await import("../../shared/accounts.ts");
const { readState, recordWindow, updateState } = await import("../../shared/state.ts");
const { isPoolMode, setPoolMode } = await import("../src/config-dir.ts");
const { handlePoolChat } = await import("../src/pool-proxy.ts");
const { ACCOUNT_HEADER, CONFIG_DIR_HEADER, KIND_HEADER, SESSION_HEADER } = await import("../src/constants.ts");

updateAccounts((f) => {
  f.accounts.push({ id: "aaaaaa", label: "a", configDir: A_DIR, order: 0, enabled: true });
  f.accounts.push({ id: "bbbbbb", label: "b", configDir: B_DIR, order: 1, enabled: true });
}, home);

const now = Date.now();
updateState((s) => {
  recordWindow(s, "aaaaaa", "five_hour", { usedPercent: 80, resetsAt: now + 3600_000, updatedAt: now });
  recordWindow(s, "bbbbbb", "five_hour", { usedPercent: 10, resetsAt: now + 3600_000, updatedAt: now });
}, home);

const mkReq = (headers: Record<string, string> = {}) =>
  new Request("http://127.0.0.1/v1/chat/completions", { method: "POST", headers });

const limit429 = (resetsAt: number) =>
  Response.json(
    { error: { code: "claude_session_limit", resets_at: new Date(resetsAt).toISOString(), retry_after: 1 } },
    { status: 429 },
  );

try {
  // 1. Pool mode off: pass through untouched.
  assert.equal(isPoolMode(), false);
  const seen: Array<string | null> = [];
  const recorder = async (r: Request) => {
    seen.push(r.headers.get(CONFIG_DIR_HEADER));
    return new Response("ok");
  };
  let res = await handlePoolChat(mkReq(), {}, recorder, home);
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [null]);

  // 2. Pool mode on, zero enabled accounts: pass through instead of 400.
  setPoolMode(true);
  seen.length = 0;
  res = await handlePoolChat(mkReq(), {}, recorder, emptyHome);
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [null]);

  // 3. Pool mode on, no plugin headers: picks most headroom without binding a conversation.
  seen.length = 0;
  res = await handlePoolChat(mkReq(), {}, recorder, home);
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [encodeURIComponent(B_DIR)]);
  assert.deepEqual(readState(home).conversations, {});

  // 4. Empty account header with no other plugin headers also routes through pool.
  seen.length = 0;
  res = await handlePoolChat(mkReq({ [ACCOUNT_HEADER]: "" }), {}, recorder, home);
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [encodeURIComponent(B_DIR)]);

  // 5. Missing account header with any plugin header passes through untouched.
  for (const headers of [
    { [SESSION_HEADER]: "legacy-session" },
    { [KIND_HEADER]: "generate" },
    { [CONFIG_DIR_HEADER]: encodeURIComponent(EXPLICIT_DIR) },
  ]) {
    seen.length = 0;
    res = await handlePoolChat(mkReq(headers), {}, recorder, home);
    assert.equal(res.status, 200);
    assert.deepEqual(seen, [headers[CONFIG_DIR_HEADER] ?? null]);
  }

  // 6. Explicit account header still pins to that account.
  seen.length = 0;
  res = await handlePoolChat(mkReq({ [ACCOUNT_HEADER]: "aaaaaa" }), {}, recorder, home);
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [encodeURIComponent(A_DIR)]);

  // 7. Stateless pool request fails over to the next account on 429.
  seen.length = 0;
  const reset = Date.now() + 3600_000;
  res = await handlePoolChat(
    mkReq(),
    {},
    async (r: Request) => {
      const dir = r.headers.get(CONFIG_DIR_HEADER);
      seen.push(dir);
      return dir === encodeURIComponent(B_DIR) ? limit429(reset) : new Response("ok");
    },
    home,
  );
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [encodeURIComponent(B_DIR), encodeURIComponent(A_DIR)]);
  assert.equal(readState(home).accounts.bbbbbb.limitedUntil, reset);

  console.log("pool-stateless-regression: ok");
} finally {
  setPoolMode(false);
  delete process.env.CLAUDE_POOL_HOME;
  for (const dir of [home, emptyHome, A_DIR, B_DIR, EXPLICIT_DIR]) {
    rmSync(dir, { recursive: true, force: true });
  }
}
