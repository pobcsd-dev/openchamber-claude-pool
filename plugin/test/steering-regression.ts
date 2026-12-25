/**
 * Regression: a user message sent while a bridged tool is running (OpenCode
 * puts it after the tool result in the resume request) must reach Claude
 * instead of being dropped. It goes into the turn's open input as a user
 * message (`priority: "next"`), not into the tool result, where Claude read
 * it as an injected instruction. OpenCode's promoted-media
 * marker message is not steering. (Ported from the fork's 4ca2338.)
 *
 * Run: bun test/steering-regression.ts
 */
import {
  assert,
  bashTool,
  callTool,
  mockHandle,
  startMockedProxy,
  textDelta,
} from "./helpers.ts";

async function main() {
  const { collectSteering, createTurnInput, SYNTHETIC_TOOL_MEDIA_PROMPT, userHistoryFingerprints } = await import(
    "../src/prompt.ts"
  );
  const texts = (messages: unknown[]) =>
    collectSteering(messages as any).map((b) => (b.type === "text" ? b.text : b.type));
  assert.deepEqual(texts([{ role: "user", content: "hi" }]), []);
  assert.deepEqual(texts([{ role: "user", content: "old" }, { role: "tool", content: "r" }]), []);
  assert.deepEqual(
    texts([
      { role: "user", content: "old" },
      { role: "tool", content: "r" },
      { role: "user", content: [{ type: "text", text: "use port 8080" }] },
      { role: "user", content: "and skip tests" },
    ]),
    ["use port 8080", "and skip tests"],
  );
  assert.deepEqual(
    texts([
      { role: "user", content: "old" },
      { role: "tool", content: "r" },
      { role: "user", content: SYNTHETIC_TOOL_MEDIA_PROMPT },
    ]),
    [],
  );

  const { post, proxy } = await startMockedProxy("steer");
  const { getSessionTurns, matchTurnHistory } = await import("../src/session-store.ts");
  const { findBridgeByConversation } = await import("../src/bridge-pool.ts");
  const update = { role: "user", content: "<system-update>old context</system-update>" };
  const user = { role: "user", content: "run it" };
  const prints = userHistoryFingerprints([user]);
  for (const history of [
    [update, user],
    [user, update],
    [{ ...user, content: "run <system-update>new context</system-update> it" }],
    [{ ...user, content: [{ type: "text", text: update.content }, { type: "text", text: user.content }] }],
  ]) {
    assert.deepEqual(userHistoryFingerprints(history), prints);
    assert.equal(matchTurnHistory([{ count: 1, hash: prints[0] }], userHistoryFingerprints(history)).kind, "latest");
  }

  /** Messages the turn's input carries after its prompt, as the SDK reads them. */
  function drainInput(params: { prompt: unknown }, sink: any[], onSteer?: () => void) {
    const prompt = params.prompt as AsyncIterable<any>;
    assert.ok(typeof prompt !== "string" && Symbol.asyncIterator in prompt, "a chat turn with tools keeps its input open");
    void (async () => {
      let first = true;
      for await (const m of prompt) {
        if (!first) {
          sink.push(m);
          onSteer?.();
        }
        first = false;
      }
    })();
  }
  const inputText = (sink: any[]) =>
    sink.map((m) => (typeof m.message.content === "string" ? m.message.content : JSON.stringify(m.message.content))).join("\n");

  async function run(session: string, afterResult: unknown[], sink: any[] | null = [], onSteer?: () => void) {
    let received: string | null = null;
    proxy.setClaudeQueryStarter(async (params) => {
      if (sink) drainInput(params, sink, onSteer);
      return mockHandle(
        (async function* () {
          yield { type: "system", subtype: "init", session_id: `${session}-sess` };
          const res = await callTool(params, "bash", { command: "sleep 40" });
          received = res.content.map((b) => b.text ?? b.type).join("\n");
          // Like the real SDK, the tool result comes back as a user message
          // before the next assistant output.
          yield { type: "user", message: { role: "user", content: [] } };
          yield textDelta("DONE");
          yield { type: "result", is_error: false, usage: {} };
        })(),
      );
    });
    const first = (await (await post(session, {
      tools: [bashTool],
      messages: [{ role: "user", content: "run it" }],
    })).json()) as any;
    const call = first.choices[0].message.tool_calls[0];
    assert.equal(call.function.name, "bash");
    const resume = (await (await post(session, {
      tools: [bashTool],
      messages: [
        { role: "user", content: "run it" },
        { role: "assistant", content: null, tool_calls: [call] },
        { role: "tool", tool_call_id: call.id, content: "exit 0" },
        ...afterResult,
      ],
    })).json()) as any;
    assert.match(String(resume.choices[0].message.content), /DONE/);
    return received as string | null;
  }

  try {
    const sink: any[] = [];
    const steered = await run("steer-yes", [
      { role: "user", content: "Actually, the secret word is PINEAPPLE." },
    ], sink);
    assert.equal(steered, "exit 0", "the tool result stays the tool's own");
    assert.equal(sink.length, 1);
    assert.equal(sink[0].message.content, "Actually, the secret word is PINEAPPLE.");
    assert.equal(sink[0].priority, "next", "added after the running tool, within the turn");
    assert.deepEqual(getSessionTurns("steer-yes").map((t) => t.count), [1, 2]);

    // The SDK stops reading while the next message's image is being prepared.
    const early: any[] = [];
    const fallback = await run("steer-ended", [
      { role: "user", content: "first message" },
      { role: "user", content: [
        { type: "text", text: "see picture" },
        { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } },
      ] },
      { role: "user", content: "last message" },
    ], early, () => findBridgeByConversation("steer-ended")!.input!.end());
    assert.equal(inputText(early), "first message");
    assert.doesNotMatch(fallback!, /first message/);
    assert.match(fallback!, /see picture[\s\S]*last message[\s\S]*image/);

    // No reader: a timed-out message goes in the result exactly once, and
    // cannot be delivered again if the SDK starts reading later.
    const stalled = createTurnInput("initial");
    await stalled.stream.next();
    const timeout = stalled.push("expired");
    const missed = await run("steer-timeout", [
      { role: "user", content: "expired" }, { role: "user", content: "also pending" },
    ], null);
    assert.match(missed!, /expired[\s\S]*also pending/);
    assert.equal(await timeout, false);
    const taken = stalled.push("next");
    assert.equal((await stalled.stream.next()).value?.message.content, "next");
    assert.equal(await taken, true);
    const queued = stalled.push("unread");
    stalled.end();
    assert.equal(await queued, false);
    assert.equal(await stalled.push("closed"), false);
    assert.equal((await stalled.stream.next()).done, true);

    const plain = await run("steer-no", []);
    assert.equal(plain, "exit 0");

    // Results of one park arriving over several resume requests: the queued
    // message rides the first resolved result only, never both.
    const got: string[] = [];
    const splitSink: any[] = [];
    proxy.setClaudeQueryStarter(async (params) => {
      drainInput(params, splitSink);
      return mockHandle(
        (async function* () {
          yield { type: "system", subtype: "init", session_id: "steer-split-sess" };
          yield { type: "stream_event", event: { type: "message_start" } };
          const a = callTool(params, "bash", { command: "a" });
          const b = callTool(params, "bash", { command: "b" });
          const c = callTool(params, "bash", { command: "c" });
          yield { type: "stream_event", event: { type: "message_stop" } };
          for (const res of await Promise.all([a, b, c])) {
            got.push(res.content.map((c) => c.text ?? "").join("\n"));
          }
          yield textDelta("DONE");
          yield { type: "result", is_error: false, usage: {} };
        })(),
      );
    });
    const turn = [{ role: "user", content: "run both" }];
    const parked = (await (await post("steer-split", { tools: [bashTool], messages: turn })).json()) as any;
    const calls = parked.choices[0].message.tool_calls;
    assert.equal(calls.length, 3);
    const asst = { role: "assistant", content: null, tool_calls: calls };
    const firstResult = { role: "tool", tool_call_id: calls[0].id, content: "ra" };
    const before = getSessionTurns("steer-split");
    const updated = await post("steer-split", {
      tools: [bashTool],
      // Even if the history before this tool grew, the update alone must
      // not claim the extra user message as steering delivered to Claude.
      messages: [...turn, { role: "user", content: "queued elsewhere" }, asst, firstResult, update],
    });
    assert.equal((await updated.json()).choices[0].finish_reason, "tool_calls");
    assert.equal(inputText(splitSink), update.content, "host update is forwarded");
    assert.deepEqual(getSessionTurns("steer-split"), before, "host update does not add a boundary");
    const secondResult = { role: "tool", tool_call_id: calls[1].id, content: "rb" };
    const steer = { role: "user", content: "Use MANGO instead." };
    const partial = (await (await post("steer-split", {
      tools: [bashTool],
      messages: [...turn, asst, firstResult, secondResult, steer],
    })).json()) as any;
    assert.equal(partial.choices[0].finish_reason, "tool_calls");
    const done = (await (await post("steer-split", {
      tools: [bashTool],
      messages: [
        ...turn,
        asst,
        firstResult, secondResult,
        { role: "tool", tool_call_id: calls[2].id, content: "rc" },
        steer,
      ],
    })).json()) as any;
    assert.match(String(done.choices[0].message.content), /DONE/);
    assert.equal(inputText(splitSink).match(/MANGO/g)?.length, 1, "steering forwarded once");
    assert.ok(!got.join("\n").includes("MANGO"), "never inside a tool result");
  } finally {
    proxy.setClaudeQueryStarter(null);
    await proxy.stopProxy();
  }
  console.log("ok — steering regression passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
