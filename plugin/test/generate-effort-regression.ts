/**
 * Regression: a one-off request (llm(), session or stateless generate) ran
 * without the effort its caller picked. The effort now applies; with none
 * picked the request stays as cheap as before. Titles never take one.
 *
 * Run: bun test/generate-effort-regression.ts
 */
import { assert, mockHandle, startMockedProxy, textDelta } from "./helpers.ts";

async function main() {
  const { port, proxy } = await startMockedProxy("generate-effort");
  const { buildProviderModel } = await import("../src/index.ts");
  const { getClaudeModels } = await import("../src/models.ts");
  let started: any;
  proxy.setClaudeQueryStarter(async (params: any) => {
    started = params;
    return mockHandle((async function* () {
      yield textDelta("ok");
      yield { type: "result", is_error: false, usage: {} };
    })());
  });
  const model = getClaudeModels().find((m) => m.efforts?.includes("high"))!;
  // Stateless requests skip the model.request hook, so the picked variant
  // itself has to carry the effort.
  const high = (buildProviderModel(model, model.id, "claude-pool") as any).variants.find((v: any) => v.id === "high");
  const ask = async (headers: Record<string, string>) => {
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ model: model.id, stream: false, messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(res.status, 200, await res.text());
    return { effort: started.effort, thinking: started.thinking, model: started.model };
  };
  try {
    const plain = await ask({});
    assert.equal(plain.effort, undefined);
    assert.deepEqual(plain.thinking, { type: "disabled" });

    assert.deepEqual(await ask(high.headers), { effort: "high", thinking: undefined, model: plain.model });
    assert.equal((await ask({ ...high.headers, "x-opencode-claude-kind": "generate", "x-opencode-claude-session": "ses_one" })).effort, "high");

    const title = await ask({ ...high.headers, "x-opencode-claude-kind": "title" });
    assert.equal(title.effort, undefined);
    assert.deepEqual(title.thinking, { type: "disabled" });
    console.log("generate-effort regression ok");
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
