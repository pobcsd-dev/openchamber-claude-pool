/**
 * Regression: the session store is written only when a binding changes,
 * and transcript lookups find entries anywhere in a large file, including
 * across the border of two read chunks.
 *
 * Run: bun test/store-writes-regression.ts
 */
import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mockHandle, startMockedProxy, textDelta } from "./helpers.ts";

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), "opencode-claude-store-"));
  process.env.XDG_DATA_HOME = tmp;
  const store = await import("../src/session-store.ts");
  const path = join(tmp, "opencode-claude", "sessions.json");

  // Our writes are indented; a compact file shows nothing rewrote it.
  const compact = () => writeFileSync(path, JSON.stringify(JSON.parse(readFileSync(path, "utf8"))));
  const rewritten = () => readFileSync(path, "utf8").includes("\n  ");

  store.setForeignSessionId("chat", "sess-1", { modelId: "m", cwd: "/p", leafUuid: "leaf-1" });
  assert.ok(rewritten());
  compact();
  // Events of the same turn that carry no new leaf, or the same leaf.
  store.setForeignSessionId("chat", "sess-1", { modelId: "m", cwd: "/p" });
  store.setForeignSessionId("chat", "sess-1", { modelId: "m", cwd: "/p", leafUuid: "leaf-1" });
  assert.equal(rewritten(), false, "unchanged binding is not written");
  assert.equal(store.getSessionLeafUuid("chat"), "leaf-1");
  // A new leaf is.
  store.setForeignSessionId("chat", "sess-1", { modelId: "m", cwd: "/p", leafUuid: "leaf-2" });
  assert.ok(rewritten());
  assert.equal(store.getSessionLeafUuid("chat"), "leaf-2");
  compact();
  // So is a new session id, which drops the old chain's leaf.
  store.setForeignSessionId("chat", "sess-2", { modelId: "m", cwd: "/p" });
  assert.ok(rewritten());
  assert.equal(store.getForeignSessionId("chat"), "sess-2");
  assert.equal(store.getSessionLeafUuid("chat"), undefined);
  // Clearing forgets the cache: the same binding set again is written.
  store.clearForeignSessionId("chat");
  assert.equal(store.getForeignSessionId("chat"), undefined);
  store.setForeignSessionId("chat", "sess-2", { modelId: "m", cwd: "/p" });
  assert.equal(store.getForeignSessionId("chat"), "sess-2");

  store.recordTurnStart("cancelled", { count: 1, hash: "discard" });
  store.clearForeignSessionId("cancelled");
  store.setForeignSessionId("cancelled", "new");
  assert.deepEqual(store.getSessionTurns("cancelled"), [], "no boundary from the cancelled turn");

  store.recordTurnStart("pending", { count: 1, hash: "original" });
  process.env.XDG_DATA_HOME = join(tmp, "other");
  store.setForeignSessionId("chat", "sess-2", { modelId: "m", cwd: "/p" });
  assert.equal(store.getForeignSessionId("chat"), "sess-2", "cache is scoped to the store file");
  store.setForeignSessionId("pending", "other");
  assert.deepEqual(store.getSessionTurns("pending"), [], "pending turns stay in their own store");
  store.clearForeignSessionId("pending");
  process.env.XDG_DATA_HOME = tmp;
  store.setForeignSessionId("pending", "original");
  assert.equal(store.getSessionTurns("pending")[0]?.hash, "original");

  // A reader holding the previous file sees a complete snapshot across writes.
  const snapshot = join(tmp, "snapshot");
  linkSync(path, snapshot);
  const original = readFileSync(snapshot, "utf8");
  const writers = ["one", "two", "three"].map((id) => Bun.spawn([process.execPath, "-e", `
    import { recordTurnStart, setForeignSessionId } from "../src/session-store.ts";
    for (let i = 1; i <= 12; i++) {
      recordTurnStart("${id}", { count: i, hash: String(i) });
      setForeignSessionId("${id}", "session-${id}", { leafUuid: String(i) });
    }
  `], { cwd: import.meta.dir, env: { ...process.env, XDG_DATA_HOME: tmp }, stderr: "inherit" }));
  assert.deepEqual(await Promise.all(writers.map((w) => w.exited)), [0, 0, 0]);
  for (const id of ["one", "two", "three"]) {
    assert.equal(store.getForeignSessionId(id), `session-${id}`);
    assert.equal(store.getSessionTurns(id).length, 12);
    assert.equal(store.getSessionLeafUuid(id), "12");
  }
  assert.equal(readFileSync(snapshot, "utf8"), original, "writes replace the file atomically");
  assert.deepEqual(readdirSync(join(tmp, "opencode-claude")), ["sessions.json"]);

  writeFileSync(path, "{");
  store.setForeignSessionId("recovered", "new");
  assert.equal(readFileSync(`${path}.bak`, "utf8"), "{");
  assert.equal(store.getForeignSessionId("recovered"), "new");
  store.setForeignSessionId("chat", "sess-2", { modelId: "m", cwd: "/p" });
  assert.equal(store.getForeignSessionId("chat"), "sess-2", "quarantine invalidates stale writes");
  writeFileSync(path, "[]");
  store.clearForeignSessionId("chat");
  assert.equal(readFileSync(`${path}.bak`, "utf8"), "{", "the earlier backup survives");
  const backup = readdirSync(join(tmp, "opencode-claude")).find((name) => name.startsWith("sessions.json.bak."));
  assert.ok(backup);
  assert.equal(readFileSync(join(tmp, "opencode-claude", backup), "utf8"), "[]");

  // An I/O error is not corrupt JSON. Skip the mutation and keep the original.
  mkdirSync(path);
  assert.doesNotThrow(() => store.setForeignSessionId("io", "session"));
  assert.doesNotThrow(() => store.clearForeignSessionId("io"));
  assert.deepEqual(readdirSync(path), []);

  const { tmp: proxyTmp, post, proxy } = await startMockedProxy("store-recovery");
  try {
    const dir = join(proxyTmp, "opencode-claude");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "sessions.json"), "{");
    proxy.setClaudeQueryStarter(async () => mockHandle((async function* () {
      yield { type: "system", subtype: "init", session_id: "healed" };
      yield textDelta("ok");
      yield { type: "result", is_error: false, usage: {} };
    })()));
    const response = await post("recovery", { messages: [{ role: "user", content: "hello" }] });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).choices[0].message.content, "ok");
    assert.equal(store.getForeignSessionId("recovery"), "healed");
    assert.equal(readFileSync(join(dir, "sessions.json.bak"), "utf8"), "{");
  } finally {
    proxy.setClaudeQueryStarter(null);
    await proxy.stopProxy();
  }

  // Transcript lookup from the end, in small chunks to cross borders.
  const file = join(tmp, "transcript.jsonl");
  const lines: string[] = [];
  for (let i = 0; i < 400; i++) lines.push(JSON.stringify({ uuid: `entry-${i}`, pad: "x".repeat(i % 37) }));
  writeFileSync(file, lines.join("\n") + "\n");
  for (const chunk of [7, 64, 1000, 1 << 20]) {
    for (const i of [0, 1, 199, 200, 398, 399]) {
      assert.ok(store.sessionFileHasEntry(file, `entry-${i}`, chunk), `entry-${i} with ${chunk}-byte chunks`);
    }
    assert.equal(store.sessionFileHasEntry(file, "entry-400", chunk), false);
    assert.equal(store.sessionFileHasEntry(file, "entry-4", chunk), true);
    assert.equal(store.sessionFileHasEntry(file, "ntry-4", chunk), false, "whole uuid only");
  }
  assert.equal(store.sessionFileHasEntry(join(tmp, "missing.jsonl"), "entry-1"), false);
  console.log("ok — store writes regression passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
