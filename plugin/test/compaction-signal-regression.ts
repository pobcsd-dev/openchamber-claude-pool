/**
 * Regression: when Claude Code compacts a chat by itself, the proxy leaves a
 * small file other tools can read (`<dir>/<sessionID>.json`).
 * - Chat turns only: not titles, summaries or one-shot text.
 * - Ids and numbers only, readable by the user alone.
 * - The same boundary seen again writes nothing.
 * - A failed write never reaches Claude's answer.
 *
 * Run: bun test/compaction-signal-regression.ts
 */
import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { assert, mockHandle, startMockedProxy, textDelta } from "./helpers.ts";

const boundary = (uuid: string, metadata: Record<string, unknown> = {}, session_id = "sdk-1") => ({
  type: "system",
  subtype: "compact_boundary",
  uuid,
  session_id,
  compact_metadata: { trigger: "auto", pre_tokens: 180_000, ...metadata },
});

async function main() {
  const keepAlive = setInterval(() => {}, 1000);
  const { port, tmp, proxy } = await startMockedProxy("signal");
  const { compactionSignalDir, compactionSignalFile } = await import("../src/compaction-signal.ts");
  const dir = join(tmp, "compactions");
  assert.equal(compactionSignalDir(), dir);
  const read = (session: string) => JSON.parse(readFileSync(join(dir, `${session}.json`), "utf8"));

  /** One turn that compacts, asked for as `kind`. Always answers. */
  const turn = async (session: string, events: unknown[], kind = "primary") => {
    proxy.setClaudeQueryStarter(async () =>
      mockHandle(
        (async function* () {
          yield* events;
          yield textDelta("the answer");
          yield { type: "result", is_error: false, usage: {}, session_id: "sdk-1" };
        })(),
      ),
    );
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-opencode-claude-session": session,
        "x-opencode-claude-kind": kind,
      },
      body: JSON.stringify({ model: "sonnet", stream: false, messages: [{ role: "user", content: "secret question" }] }),
    });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as any).choices[0].message.content, "the answer");
  };

  try {
    await turn("ses_none", []);
    assert.ok(!existsSync(dir), "no compaction, no file");

    const before = Date.now();
    await turn("ses_a", [boundary("b1", { post_tokens: 30_000, summary: "secret summary" })]);
    const { timestamp, ...signal } = read("ses_a");
    assert.deepEqual(signal, {
      uuid: "b1",
      sdkSessionId: "sdk-1",
      conversationKey: "ses_a",
      sessionID: "ses_a",
      trigger: "auto",
      preTokens: 180_000,
      postTokens: 30_000,
    });
    assert.equal(new Date(timestamp).toISOString(), timestamp);
    assert.ok(Date.parse(timestamp) >= before - 1 && Date.parse(timestamp) <= Date.now());
    if (process.platform !== "win32") assert.equal(statSync(join(dir, "ses_a.json")).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(dir), ["ses_a.json"], "no temporary file left");

    // Seen again: unchanged, also by a plugin copy that knows only the file.
    const first = readFileSync(join(dir, "ses_a.json"), "utf8");
    await new Promise((r) => setTimeout(r, 5));
    await turn("ses_a", [boundary("b1")]);
    assert.equal(readFileSync(join(dir, "ses_a.json"), "utf8"), first, "same boundary, same file");
    // @ts-ignore a second module instance
    const copy = (await import("../src/compaction-signal.ts?copy")) as typeof import("../src/compaction-signal.ts");
    copy.recordCompactionSignal(boundary("b1"), { conversationKey: "ses_a", sessionID: "ses_a" });
    assert.equal(readFileSync(join(dir, "ses_a.json"), "utf8"), first, "same after a plugin reload");

    // The next compaction replaces it; an old one showing up again doesn't.
    await turn("ses_a", [boundary("b2"), boundary("b1")]);
    assert.equal(read("ses_a").uuid, "b2");
    assert.ok(!("postTokens" in read("ses_a")), "post_tokens is optional");
    // The same uuid in another Claude session is another compaction.
    await turn("ses_a", [boundary("b2", {}, "sdk-2")]);
    assert.equal(read("ses_a").sdkSessionId, "sdk-2");

    for (const kind of ["title", "compaction", "generate"]) await turn(`ses_${kind}`, [boundary(`b-${kind}`)], kind);
    assert.deepEqual(readdirSync(dir), ["ses_a.json"], "chat turns only");

    // Ids become file names, never paths.
    assert.equal(compactionSignalFile("../../x"), join(dir, "______x.json"));

    // The directory can't be created: Claude's answer arrives all the same,
    // and the compaction is written once the problem is gone.
    rmSync(dir, { recursive: true });
    writeFileSync(dir, "in the way");
    await turn("ses_b", [boundary("b3")]);
    assert.equal(readFileSync(dir, "utf8"), "in the way");
    assert.match(readFileSync(join(tmp, "opencode-claude", "debug.log"), "utf8"), /could not write the compaction signal/);
    rmSync(dir);
    await turn("ses_b", [boundary("b3")]);
    assert.equal(read("ses_b").uuid, "b3");
    // A broken file is replaced.
    writeFileSync(join(dir, "ses_b.json"), "{ broken");
    await turn("ses_b", [boundary("b4")]);
    assert.equal(read("ses_b").uuid, "b4");
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      chmodSync(dir, 0o500);
      try {
        await turn("ses_b", [boundary("b5")]);
      } finally {
        chmodSync(dir, 0o700);
      }
      assert.equal(read("ses_b").uuid, "b4", "read-only directory: the old file stays");
    }

    // Where it goes without the override.
    delete process.env.CLAUDE_POOL_COMPACTION_DIR;
    process.env.XDG_CACHE_HOME = join(tmp, "cache");
    assert.equal(compactionSignalDir(), join(tmp, "cache", "claude-pool", "compactions"));
    delete process.env.XDG_CACHE_HOME;
    assert.equal(compactionSignalDir(), join(homedir(), ".cache", "claude-pool", "compactions"));

    console.log("compaction-signal regression ok");
  } finally {
    clearInterval(keepAlive);
    await proxy.stopProxy();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
