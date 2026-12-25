/**
 * Regression: a chat that no longer fits Claude's window must reach OpenCode
 * as a context overflow on every path, so it compacts instead of storing
 * "[claude-code error] Prompt is too long" as Claude's answer:
 *   1. a new streamed turn, before any output   -> HTTP 400
 *   2. a buffered turn                          -> HTTP 400
 *   3. a streamed turn after partial output     -> stream error
 *   4. a turn continuing after a tool call      -> stream error, no tool run twice
 *   5. the compaction summary itself            -> one bounded failure
 * The streamed answers are read back with OpenCode's own chat decoder.
 *
 * Run: bun test/context-overflow-regression.ts
 */
import { protocol } from "@opencode/ai/protocols/openai-chat";
import { classifyProviderFailure } from "@opencode/ai/provider-error";
import { Effect, Exit } from "effect";
import { assert, bashTool, callTool, mockHandle, startMockedProxy, textDelta } from "./helpers.ts";

/** What Claude Code emits: an error message, an error result, then a throw. */
async function* overflow(text: string, assistantError = "invalid_request"): AsyncGenerator<unknown> {
  yield { type: "assistant", error: assistantError, parent_tool_use_id: null, message: { content: [{ type: "text", text }] } };
  yield { type: "result", subtype: "success", is_error: true, result: text, stop_reason: "stop_sequence", usage: {} };
  throw new Error(`Claude Code returned an error result: ${text}`);
}
const TOO_LONG = "Prompt is too long";
/** The window filled while Claude was writing (stop_reason model_context_window_exceeded). */
const WINDOW_FULL = "API Error: The model has reached its context window limit.";

const user = (content: string) => ({ role: "user", content });

/** Read a streamed answer the way OpenCode does. */
async function openCodeReads(sse: string) {
  const chunks = sse
    .split("\n")
    .filter((line) => line.startsWith("data: {"))
    .map((line) => JSON.parse(line.slice(6)));
  let state = protocol.stream.initial({ model: { provider: "claude-pool", route: {} } } as any);
  const output: string[] = [];
  let failure: { _tag: string; classification?: string } | undefined;
  for (const chunk of chunks) {
    const exit = await Effect.runPromiseExit(protocol.stream.step(state, chunk) as Effect.Effect<any, any>);
    if (Exit.isFailure(exit)) {
      failure = (exit.cause as any).reasons[0].error.reason;
      break;
    }
    state = exit.value[0];
    output.push(...exit.value[1].map((e: { type: string }) => e.type));
  }
  return { chunks, output, failure };
}

/** The stream ends on one error OpenCode takes for an overflow, and nothing calls it a success. */
async function assertOverflowStream(res: Response) {
  assert.equal(res.status, 200);
  const sse = await res.text();
  assert.ok(!sse.includes("[claude-code error]"), "the error is not answer text");
  const read = await openCodeReads(sse);
  assert.equal(read.failure?._tag, "InvalidRequest");
  assert.equal(read.failure?.classification, "context-overflow");
  const errors = read.chunks.filter((c) => c.error);
  assert.equal(errors.length, 1, "reported once, though Claude Code repeats it");
  assert.equal(errors[0].error.code, "context_length_exceeded");
  assert.equal(read.chunks.at(-1), errors[0], "nothing follows the error");
  assert.ok(!read.chunks.some((c) => c.choices?.[0]?.finish_reason), "no finish_reason");
  assert.ok(sse.trimEnd().endsWith("data: [DONE]"), "the stream is closed properly");
  return read;
}

async function assertOverflow400(res: Response) {
  assert.equal(res.status, 400);
  const raw = await res.text();
  const { error } = JSON.parse(raw);
  assert.equal(error.code, "context_length_exceeded");
  const reason = classifyProviderFailure({ message: error.message, status: 400, rawBody: raw }) as any;
  assert.equal(reason.classification, "context-overflow");
}

async function main() {
  const keepAlive = setInterval(() => {}, 1000);
  const { port, post, proxy } = await startMockedProxy("overflow");
  let spawns: any[] = [];
  const turns = (...bodies: Array<(params: any) => AsyncGenerator<unknown>>) => {
    spawns = [];
    proxy.setClaudeQueryStarter(async (params) => {
      const body = bodies[Math.min(spawns.length, bodies.length - 1)]!;
      spawns.push(params);
      return mockHandle(body(params));
    });
  };

  try {
    // 1 and 2: nothing was answered yet.
    for (const text of [TOO_LONG, WINDOW_FULL]) {
      for (const stream of [true, false]) {
        turns(() => overflow(text));
        await assertOverflow400(await post(`new-${stream}-${text}`, { stream, messages: [user("hi")] }));
        assert.equal(spawns.length, 1);
      }
    }
    // The CLI's own check, before it calls the API at all.
    turns(async function* () {
      yield { type: "result", subtype: "error_during_execution", is_error: true, errors: [], terminal_reason: "blocking_limit" };
    });
    await assertOverflow400(await post("blocking", { stream: true, messages: [user("hi")] }));

    // 2 and 3: after partial output. Buffered, no head was sent, so it is
    // still a 400.
    for (const [text, error] of [
      [TOO_LONG, "invalid_request"],
      // Claude Code flags this one like a truncated answer.
      [WINDOW_FULL, "max_output_tokens"],
    ] as const) {
      const partial = async function* () {
        yield textDelta("part of the answer");
        yield* overflow(text, error);
      };
      turns(partial);
      const read = await assertOverflowStream(await post(`mid-${error}`, { stream: true, messages: [user("hi")] }));
      assert.ok(read.output.includes("text-delta"), "the partial answer arrived first");
      turns(partial);
      await assertOverflow400(await post(`mid-buffered-${error}`, { stream: false, messages: [user("hi")] }));
    }

    // 4: the tool ran, and its result no longer fits.
    for (const stream of [true, false]) {
      const session = `tool-${stream}`;
      let toolRuns = 0;
      turns(
        async function* (params) {
          await callTool(params, "bash", { command: "deploy" });
          yield* overflow(TOO_LONG);
        },
        async function* () {
          yield textDelta("deployed");
          yield { type: "result", is_error: false, usage: {} };
        },
      );
      const ask = user("deploy it");
      const first = (await (await post(session, { tools: [bashTool], messages: [ask] })).json()) as any;
      const calls = first.choices[0].message.tool_calls;
      toolRuns += calls.length;
      const step = [
        { role: "assistant", content: null, tool_calls: calls },
        { role: "tool", tool_call_id: calls[0].id, content: "deploy finished" },
      ];
      const res = await post(session, { stream, tools: [bashTool], messages: [ask, ...step] });
      if (stream) {
        const read = await assertOverflowStream(res);
        // OpenCode compacts and repeats the step by itself only then.
        assert.deepEqual(read.output, [], "no output before the error");
      } else {
        await assertOverflow400(res);
      }
      assert.equal(spawns.length, 1, "no second turn behind OpenCode's back");

      // OpenCode compacted and repeats the step, with the result it has.
      const again = (await (
        await post(session, { tools: [bashTool], messages: [user("Summary: the user wants a deploy"), ...step] })
      ).json()) as any;
      toolRuns += again.choices[0].message.tool_calls?.length ?? 0;
      assert.equal(again.choices[0].message.content, "deployed");
      assert.equal(toolRuns, 1, "the tool ran once");
      assert.equal(spawns.length, 2);
      let prompt = "";
      for await (const message of spawns[1].prompt) {
        prompt = JSON.stringify(message);
        break;
      }
      assert.ok(prompt.includes("deploy finished"), "Claude gets the result it already has");
    }

    // 5: the summary overflows. OpenCode shrinks the history and tries again
    // a few times; each try is one Claude turn here and ends as a failure.
    const summarize = (stream: boolean) =>
      fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-opencode-claude-session": "chat",
          "x-opencode-claude-kind": "compaction",
        },
        body: JSON.stringify({ model: "sonnet", stream, messages: [user("one"), { role: "assistant", content: "1" }, user("Summarize.")] }),
      });
    for (const stream of [true, false]) {
      turns(() => overflow(TOO_LONG));
      await assertOverflow400(await summarize(stream));
      assert.equal(spawns.length, 1, "no retry inside the proxy");
      assert.equal(spawns[0].autoCompactEnabled, false, "and no compaction inside the summary");
      assert.ok(spawns[0].maxTurns <= 2);
    }
    // Half a summary must not become the chat's checkpoint.
    const half = async function* () {
      yield textDelta("## Objective\n- half");
      yield* overflow(WINDOW_FULL, "max_output_tokens");
    };
    turns(half);
    await assertOverflowStream(await summarize(true));
    assert.equal(spawns.length, 1);
    turns(half);
    await assertOverflow400(await summarize(false));
    assert.equal(spawns.length, 1);

    // Other failures after output are reported as before.
    turns(async function* () {
      yield textDelta("part");
      yield { type: "result", is_error: true, subtype: "error_during_execution", errors: ["something else broke"] };
    });
    const other = await (await post("other", { stream: true, messages: [user("hi")] })).text();
    assert.ok(other.includes("[claude-code error] something else broke"));
    assert.ok(other.includes('"finish_reason":"stop"'));

    console.log("context-overflow regression ok");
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
