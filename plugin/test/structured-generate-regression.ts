/**
 * Regression: OpenCode asks for a one-off answer in a fixed format by forcing
 * a tool call (`tool_choice` names the tool). One-off turns run without tools,
 * so Claude never saw it and the answer came back as plain text. Claude's own
 * structured output now produces the value, returned as that tool call.
 *
 * Run: bun test/structured-generate-regression.ts
 */
import { assert, mockHandle, sleep, startMockedProxy, textDelta } from "./helpers.ts";

const schema = { type: "object", properties: { color: { type: "string" } }, required: ["color"] };
const respond = { type: "function", function: { name: "respond", description: "Return your answer.", parameters: schema } };
const forced = { type: "function", function: { name: "respond" } };

async function main() {
  const { port, proxy } = await startMockedProxy("structured-generate");
  const { bridgeRuntime } = await import("../src/bridge-pool.ts");
  let started: any;
  let closed = 0;
  const turn = (events: unknown[]) =>
    proxy.setClaudeQueryStarter(async (params: any) => {
      started = params;
      return mockHandle((async function* () { yield* events; })(), () => closed++);
    });
  const ask = (body: Record<string, unknown>) =>
    fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-opencode-claude-session": "ses_one", "x-opencode-claude-kind": "generate" },
      body: JSON.stringify({ model: "sonnet", messages: [{ role: "user", content: "Which color?" }], ...body }),
    });
  const answer = { type: "result", is_error: false, structured_output: { color: "blue" }, usage: { input_tokens: 5, output_tokens: 3 } };
  try {
    turn([answer]);
    const whole = (await (await ask({ stream: false, tools: [respond], tool_choice: forced })).json()) as any;
    assert.deepEqual(started.outputSchema, schema);
    assert.equal(started.mcpServers, undefined);
    assert.equal(whole.choices[0].finish_reason, "tool_calls");
    const call = whole.choices[0].message.tool_calls[0].function;
    assert.equal(call.name, "respond");
    assert.deepEqual(JSON.parse(call.arguments), { color: "blue" });
    assert.equal(whole.usage.completion_tokens, 3);
    assert.equal(closed, 1, "the claude process is closed");
    assert.equal(bridgeRuntime.bridges.size, 0);

    turn([answer]);
    const sse = await (await ask({ stream: true, tools: [respond], tool_choice: forced })).text();
    assert.match(sse, /"name":"respond"/);
    assert.match(sse, /"finish_reason":"tool_calls"/);
    assert.match(sse, /"completion_tokens":3/);
    assert.equal(closed, 2, "the claude process is closed");
    assert.equal(bridgeRuntime.bridges.size, 0);

    // A script may run several at once from one chat: none stops another.
    let interrupted = 0;
    proxy.setClaudeQueryStarter(async () => ({
      ...mockHandle((async function* () { await sleep(150); yield answer; })()),
      interrupt: async () => { interrupted++; },
    }));
    const both = await Promise.all([1, 2].map(() => ask({ stream: false, tools: [respond], tool_choice: forced })));
    assert.deepEqual(both.map((r) => r.status), [200, 200]);
    assert.equal(interrupted, 0);

    // Without a forced tool a one-off request stays plain text.
    turn([textDelta("Blue"), { type: "result", is_error: false, usage: {} }]);
    const plain = (await (await ask({ stream: false, tools: [respond] })).json()) as any;
    assert.equal(started.outputSchema, undefined);
    assert.equal(plain.choices[0].message.content, "Blue");
    console.log("structured-generate regression ok");
  } finally {
    await proxy.stopProxy?.();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
