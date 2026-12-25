/**
 * Regression: only one side compacts a chat. With OpenCode set to compact
 * early (a lower input limit in its catalog), Claude Code still compacted on
 * its own: the proxy passed `autoCompactEnabled` as an SDK option, which the
 * SDK ignores, and always as `true`.
 * - The limit comes from OpenCode's catalog after every transform, never from
 *   the request, whose Model.Ref has no limits.
 * - Unknown or unset: Claude Code keeps the user's own setting.
 * Checked on the final options and child env handed to the SDK's query().
 *
 * Run: bun test/compaction-owner-regression.ts
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Model } from "@opencode/schema/model";
import { assert, bashTool, callTool, mockHandle, startMockedProxy, textDelta } from "./helpers.ts";

const CAP = 470_588;
const BIG = "claude-opus-5-6";
const SMALL = "claude-haiku-4-5";

async function main() {
  const keepAlive = setInterval(() => {}, 1000);
  const home = mkdtempSync(join(tmpdir(), "opencode-claude-owner-"));
  const project = join(home, "work", "project");
  const moved = join(home, "work", "moved");
  const config = join(home, "config", "opencode");
  for (const dir of [project, moved, config]) mkdirSync(dir, { recursive: true });
  process.env.HOME = home;
  process.env.XDG_CONFIG_HOME = join(home, "config");
  // No claude CLI: setup must not ask a real one for its models.
  process.env.PATH = join(home, "bin");
  for (const key of ["OPENCODE_CONFIG", "OPENCODE_CONFIG_DIR", "OPENCODE_CONFIG_CONTENT", "OPENCODE_CONFIG_PROJECT_DISABLE", "OPENCODE_DISABLE_PROJECT_CONFIG", "DISABLE_AUTO_COMPACT", "CLAUDE_CONFIG_DIR"]) {
    delete process.env[key];
  }
  process.env.CLAUDE_POOL_HOME = join(home, "pool");
  const { updateAccounts } = await import("../../shared/accounts.ts");
  updateAccounts((f) => {
    f.accounts.push({ id: "aaaaaa", label: "work", configDir: "~/.claude", order: 0, enabled: true });
  });

  const { proxy } = await startMockedProxy("owner");
  const { startClaudeQuery } = await import("../src/query.ts");
  const { getClaudeModels, setDiscoveredModels } = await import("../src/models.ts");
  const big = getClaudeModels().find((m) => m.id === BIG)!;
  const FAST = `${BIG}-fast-test`;
  setDiscoveredModels([...getClaudeModels(), { ...big, id: FAST, resolvedId: BIG, fast: true }]);
  const plugin = (await import("../src/index.ts")).default;
  const { systemConfig } = await import("../src/opencode-compaction.ts");
  if (process.platform === "linux") assert.equal(systemConfig.directory, "/etc/opencode");
  systemConfig.directory = join(home, "system");

  /** What the SDK's query() was called with, newest last. */
  const calls: Array<{ options: any }> = [];
  type Turn = (params: any) => AsyncGenerator<unknown>;
  const plainTurn: Turn = async function* () {
    yield textDelta("ok");
    yield { type: "result", is_error: false, usage: {} };
  };
  let turn = plainTurn;
  proxy.setClaudeQueryStarter((params) =>
    startClaudeQuery({
      ...params,
      pathToClaudeCodeExecutable: "/unused/claude",
      queryImpl: () => (input: { options: any }) => {
        calls.push(input);
        return turn(params);
      },
    }),
  );

  /** One OpenCode location: our plugin plus a catalog other plugins changed. */
  const location = async (directory: string, options: Record<string, unknown> = {}) => {
    let hook!: (request: any) => Promise<void>;
    const catalog = { cap: undefined as number | undefined, fails: false, hidden: false };
    const list = async () => {
      if (catalog.fails) throw new Error("catalog not ready");
      const data: any[] = [];
      if (!catalog.hidden) await register({ add: (p: any) => data.push(...p.models) });
      const { cap } = catalog;
      if (cap !== undefined) {
        // A `ctx.model.transform` cap: it lowers only what is above it.
        for (const m of data) {
          if (Math.min(m.limit.input ?? Infinity, m.limit.context) > cap) m.limit = { ...m.limit, input: cap };
        }
      }
      return { location: { directory }, data };
    };
    let register!: (editor: any) => void | Promise<void>;
    const dispose = await plugin.setup({
      options,
      location: { directory, project: { id: "prj_test", directory } },
      model: { list },
      provider: { transform: async (fn: any) => void (register = fn), reload: async () => {} },
      session: { hook: async (_: string, fn: any) => void (hook = fn), switchModel: async () => {} },
      event: { subscribe: () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) }) },
    } as any);
    /** Like OpenCode: run the hook on a real Model.Ref, then send the request. */
    const send = async (session: string, { model = BIG, kind = "primary", ...body }: Record<string, any> = {}) => {
      const ref = Model.Ref.parse(`claude-pool-aaaaaa/${model}`);
      assert.ok(!("limit" in ref), "a real Model.Ref names the model and nothing else");
      const request: any = { sessionID: session, agent: "build", model: ref, kind, headers: {} };
      await hook(request);
      const res = await fetch(`${request.baseURL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...request.headers },
        body: JSON.stringify({ model, stream: false, messages: [{ role: "user", content: "hi" }], ...body }),
      });
      assert.equal(res.status, 200);
      return { headers: request.headers as Record<string, string>, body: (await res.json()) as any, sdk: calls.at(-1)!.options };
    };
    return { catalog, send, dispose: dispose as () => Promise<void> };
  };

  const off = (sdk: any, why: string) => {
    assert.equal(sdk.settings.autoCompactEnabled, false, why);
    assert.equal(sdk.settings.idleCompaction, false, why);
    assert.equal(sdk.settings.precomputeCompactionEnabled, false, why);
    assert.equal(sdk.env.DISABLE_AUTO_COMPACT, "1", why);
    assert.ok(!("autoCompactEnabled" in sdk), "not an SDK option");
  };
  const untouched = (sdk: any, why: string) => {
    for (const key of ["autoCompactEnabled", "idleCompaction", "precomputeCompactionEnabled"]) {
      assert.ok(!(key in (sdk.settings ?? {})), `${why}: ${key}`);
    }
    assert.ok(!("DISABLE_AUTO_COMPACT" in sdk.env), why);
    assert.ok(!("autoCompactEnabled" in sdk), "not an SDK option");
  };

  const auto = (value: boolean) => JSON.stringify({ compaction: { auto: value } });
  const configFile = join(config, "opencode.json");
  writeFileSync(configFile, auto(true));

  const disposers: Array<() => Promise<void>> = [];
  try {
    const main = await location(project);
    disposers.push(main.dispose);

    // No early limit anywhere.
    untouched((await main.send("plain")).sdk, "uncapped chat keeps the user's setting");

    // Another plugin capped the catalog. The same plugin instance sees it on
    // the next request: nothing is remembered from before the reload.
    main.catalog.cap = CAP;
    const capped = await main.send("capped");
    assert.equal(capped.headers["x-opencode-claude-disable-auto-compact"], "1");
    off(capped.sdk, "OpenCode compacts first");
    assert.equal(capped.sdk.settings.disableClaudeAiConnectors, true, "other settings survive");
    assert.equal(capped.sdk.settings.showThinkingSummaries, true, "other settings survive");
    const fast = await main.send("fast", { model: FAST });
    off(fast.sdk, "fast model");
    assert.equal(fast.sdk.settings.fastMode, true, "other settings survive");

    // A model whose own window is below the cap is not compacted early.
    untouched((await main.send("small", { model: SMALL })).sdk, "smaller model");

    // Titles, summaries and one-shot text never compact, capped or not.
    for (const cap of [CAP, undefined]) {
      main.catalog.cap = cap;
      for (const kind of ["title", "compaction", "generate"]) {
        const meta = await main.send(`meta-${kind}-${cap}`, { kind });
        off(meta.sdk, kind);
        assert.equal(meta.headers["x-opencode-claude-disable-auto-compact"], undefined, "only chat turns ask");
      }
    }
    untouched((await main.send("reloaded")).sdk, "cap gone after a reload");

    // Unknown limits.
    main.catalog.cap = CAP;
    main.catalog.fails = true;
    untouched((await main.send("fails")).sdk, "catalog can't be read");
    main.catalog.fails = false;
    main.catalog.hidden = true;
    untouched((await main.send("hidden")).sdk, "model not in the catalog");
    main.catalog.hidden = false;
    for (const bad of [0, -1, NaN]) {
      main.catalog.cap = bad;
      untouched((await main.send(`cap-${bad}`)).sdk, `input limit ${bad}`);
    }
    main.catalog.cap = CAP;

    // OpenCode's automatic compaction must be known to be on.
    rmSync(configFile);
    untouched((await main.send("auto-unset")).sdk, "no local config says so; a remote one could say no");
    writeFileSync(configFile, "{ not json");
    untouched((await main.send("auto-unknown")).sdk, "config can't be read");
    writeFileSync(
      configFile,
      '{\n  // "auto": false\n  "$schema": "https://example.com/config.json", /* note */\n  "compaction": { "auto": true, "buffer": "10%", },\n}\n',
    );
    off((await main.send("auto-on")).sdk, "comments and trailing commas");

    // Every place OpenCode reads, lowest priority first. Each one, set against
    // all those below it, decides alone, whichever way it points.
    const sources: Array<[name: string, set: (text: string) => void]> = [
      ...[
        configFile,
        join(config, "opencode.jsonc"),
        join(home, "explicit.json"),
        join(home, "work", "opencode.json"),
        join(project, "opencode.json"),
        join(project, "opencode.jsonc"),
        join(home, "work", ".opencode", "opencode.json"),
        join(project, ".opencode", "opencode.json"),
      ].map((file): [string, (text: string) => void] => [
        file.slice(home.length + 1),
        (text) => {
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, text);
        },
      ]),
      ["OPENCODE_CONFIG_CONTENT", (text) => void (process.env.OPENCODE_CONFIG_CONTENT = text)],
      [
        "system-wide",
        (text) => {
          mkdirSync(systemConfig.directory, { recursive: true });
          writeFileSync(join(systemConfig.directory, "opencode.json"), text);
        },
      ],
    ];
    process.env.OPENCODE_CONFIG = join(home, "explicit.json");
    for (const [i, [name, set]] of sources.entries()) {
      for (const value of [true, false]) {
        for (const [, below] of sources.slice(0, i)) below(auto(!value));
        set(auto(value));
        (value ? off : untouched)((await main.send(`${name}-${value}`)).sdk, `${name}: ${value} beats what is below it`);
      }
      // A config that sets other things leaves the value below it alone.
      if (i > 0) {
        set('{ "compaction": { "background": true } }');
        off((await main.send(`${name}-silent`)).sdk, `${name} says nothing`);
      }
    }

    // Project configs switched off: OpenCode skips them, and so do we.
    for (const [, set] of sources) set("{}");
    writeFileSync(configFile, auto(false));
    writeFileSync(join(project, "opencode.json"), auto(true));
    off((await main.send("project-configs")).sdk, "project configs count");
    process.env.OPENCODE_DISABLE_PROJECT_CONFIG = "true";
    untouched((await main.send("no-project-configs")).sdk, "project configs disabled");
    delete process.env.OPENCODE_DISABLE_PROJECT_CONFIG;

    // An overlay counts only behind an OpenCode experiment: unknown.
    writeFileSync(configFile, auto(true));
    const overlay = join(config, "project", "prj_test");
    mkdirSync(overlay, { recursive: true });
    untouched((await main.send("overlay")).sdk, "project overlay");
    rmSync(overlay, { recursive: true });
    const projectFile = join(project, "opencode.json");
    writeFileSync(projectFile, auto(false));

    // A moved session's requests come from its new location's instance.
    const other = await location(moved);
    disposers.push(other.dispose);
    other.catalog.cap = CAP;
    const before = await main.send("mover");
    const after = await other.send("mover");
    assert.equal(before.sdk.cwd, project);
    assert.equal(after.sdk.cwd, moved, "the new directory, not the one it moved from");
    off(after.sdk, "the new location's config decides");
    writeFileSync(projectFile, "{}");

    // The compactAt option alone.
    for (const [compactAt, early] of [
      [400_000, true],
      [undefined, false],
      ["400000", false],
      [NaN, false],
      [0, false],
      [-5, false],
      [Infinity, false],
      [2_000_000, false],
    ] as const) {
      const place = await location(project, { compactAt });
      disposers.push(place.dispose);
      const { sdk } = await place.send(`compactAt-${compactAt}`);
      (early ? off : untouched)(sdk, `compactAt ${compactAt}`);
      untouched((await place.send(`compactAt-small-${compactAt}`, { model: SMALL })).sdk, `compactAt ${compactAt}, smaller model`);
    }

    // A turn already waiting on a tool keeps running as it was started; the
    // chat's next turn follows the new limit.
    main.catalog.cap = undefined;
    turn = async function* (params) {
      const result = await callTool(params, "bash", { command: "ls" });
      yield textDelta(`done: ${result.content[0]!.text}`);
      yield { type: "result", is_error: false, usage: {} };
    };
    const ask = { role: "user", content: "list files" };
    const parked = await main.send("parked", { tools: [bashTool], messages: [ask] });
    untouched(parked.sdk, "started without a cap");
    const call = parked.body.choices[0].message.tool_calls[0];
    main.catalog.cap = CAP;
    const spawned = calls.length;
    const history = [ask, { role: "assistant", content: null, tool_calls: [call] }, { role: "tool", tool_call_id: call.id, content: "a.txt" }];
    const resumed = await main.send("parked", { tools: [bashTool], messages: history });
    assert.equal(resumed.body.choices[0].message.content, "done: a.txt");
    assert.equal(calls.length, spawned, "the parked turn went on");
    turn = plainTurn;
    const next = await main.send("parked", {
      tools: [bashTool],
      messages: [...history, { role: "assistant", content: "done: a.txt" }, { role: "user", content: "thanks" }],
    });
    off(next.sdk, "the next turn");

    console.log("compaction-owner regression ok");
  } finally {
    clearInterval(keepAlive);
    for (const dispose of disposers) await dispose();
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
