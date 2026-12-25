/** Session forks must read and write the selected account's projects. */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { CONFIG_DIR_HEADER, SESSION_HEADER } from "../src/constants.ts";
import { assert, mockHandle, startMockedProxy, textDelta } from "./helpers.ts";

// Bun caches homedir() at startup. Isolate the default account before loading the SDK.
if (process.argv[2] !== "--isolated") {
  const home = mkdtempSync(join(tmpdir(), "claude-fork-"));
  try {
    const child = Bun.spawnSync([process.execPath, import.meta.path, "--isolated", home], {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      stdout: "inherit",
      stderr: "inherit",
    });
    assert.equal(child.exitCode, 0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  process.exit(0);
}

const home = process.argv[3];
assert.equal(homedir(), home);
const otherDir = join(home, "other");
const dirA = join(home, "account A");
const dirB = join(home, "account B");
process.env.CLAUDE_CONFIG_DIR = otherDir;

const file = (dir: string, id: string) => join(dir, "projects", "project", `${id}.jsonl`);
function writeSession(dir: string) {
  const sessionId = randomUUID();
  const root = randomUUID();
  const leaf = randomUUID();
  const entry = (type: string, uuid: string, parentUuid: string | null, content: string) =>
    JSON.stringify({ sessionId, type, uuid, parentUuid, isSidechain: false, message: { role: type, content } });
  mkdirSync(join(dir, "projects", "project"), { recursive: true });
  writeFileSync(file(dir, sessionId), [
    entry("user", root, null, "first"),
    entry("assistant", leaf, root, "answer"),
    entry("assistant", randomUUID(), root, "other branch"),
    "",
  ].join("\n"));
  return { sessionId, leaf };
}

const { port, proxy } = await startMockedProxy("fork-config-dir");
const { setPoolMode } = await import("../src/config-dir.ts");
const { forkClaudeSession } = await import("../src/query.ts");
const { setForeignSessionId } = await import("../src/session-store.ts");
try {
  const a = writeSession(dirA);
  const b = writeSession(dirB);
  const ambient = writeSession(otherDir);
  const initial = await forkClaudeSession(a.sessionId, a.leaf, dirA);
  assert.notEqual(initial, a.sessionId);
  assert.ok(existsSync(file(dirA, initial)));
  assert.ok(!existsSync(file(otherDir, initial)));
  assert.equal(process.env.CLAUDE_CONFIG_DIR, otherDir);

  // Outside pool mode an unspecified directory still uses the server's account.
  const forkAmbient = await forkClaudeSession(ambient.sessionId, ambient.leaf);
  assert.ok(existsSync(file(otherDir, forkAmbient)));

  setPoolMode(true);
  const reloaded = await import("../src/query.ts?reload");
  assert.notEqual(reloaded.forkClaudeSession, forkClaudeSession);
  await reloaded.loadClaudeAgentSdk();
  const [forkA, forkB] = await Promise.all([
    forkClaudeSession(a.sessionId, a.leaf, dirA),
    reloaded.forkClaudeSession(b.sessionId, b.leaf, dirB),
  ]);
  assert.ok(existsSync(file(dirA, forkA)));
  assert.ok(existsSync(file(dirB, forkB)));
  assert.equal(process.env.CLAUDE_CONFIG_DIR, otherDir);

  // In pool mode the default account ignores the server's directory. A failed
  // lookup must restore the environment and leave the queue usable.
  await assert.rejects(forkClaudeSession(ambient.sessionId, ambient.leaf), /not found/);
  assert.equal(process.env.CLAUDE_CONFIG_DIR, otherDir);
  const defaultDir = join(home, ".claude");
  const fallback = writeSession(defaultDir);
  const forkDefault = await forkClaudeSession(fallback.sessionId, fallback.leaf);
  assert.ok(existsSync(file(defaultDir, forkDefault)));
  assert.equal(process.env.CLAUDE_CONFIG_DIR, otherDir);

  setForeignSessionId("branched", a.sessionId, { leafUuid: a.leaf });
  let forkDir: string | undefined;
  let forkId: string | undefined;
  proxy.setClaudeSessionForker(async (id, at, configDir) => {
    forkDir = configDir;
    forkId = await forkClaudeSession(id, at, configDir);
    return forkId;
  });
  let resume: string | undefined;
  let prompt = "";
  proxy.setClaudeQueryStarter(async (params) => {
    resume = params.resume;
    prompt = String(params.prompt);
    return mockHandle((async function* () {
      yield textDelta("ok");
      yield { type: "result", is_error: false, usage: {} };
    })());
  });
  const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [SESSION_HEADER]: "branched",
      [CONFIG_DIR_HEADER]: encodeURIComponent(dirA),
    },
    body: JSON.stringify({
      model: "sonnet",
      stream: false,
      messages: [
        { role: "user", content: "first" },
        { role: "assistant", content: "answer" },
        { role: "user", content: "next" },
      ],
    }),
  });
  assert.equal(response.status, 200);
  await response.text();
  assert.equal(forkDir, dirA);
  assert.ok(forkId && existsSync(file(dirA, forkId)));
  assert.equal(resume, forkId);
  assert.doesNotMatch(prompt, /<conversation_history>/);
  assert.equal(process.env.CLAUDE_CONFIG_DIR, otherDir);

  delete process.env.CLAUDE_CONFIG_DIR;
  await forkClaudeSession(b.sessionId, b.leaf, dirB);
  assert.equal(process.env.CLAUDE_CONFIG_DIR, undefined);
} finally {
  proxy.setClaudeSessionForker(null);
  proxy.setClaudeQueryStarter(null);
  await proxy.stopProxy();
}
