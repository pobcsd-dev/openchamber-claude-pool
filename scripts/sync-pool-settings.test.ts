import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractSafeSettings, syncPoolSettings } from "./sync-pool-settings.ts";

describe("sync-pool-settings", () => {
  test("copies only safe non-auth keys and skips hooks/allow/plugins/secrets", () => {
    const safe = extractSafeSettings({
      autoCompactWindow: 400000,
      modelSettings: { "claude-opus-5-6": { autoCompactWindow: "auto" } },
      disableWorkflows: true,
      remoteControlAtStartup: true,
      enabledPlugins: { "foo@bar": true },
      hooks: { SessionStart: [{ matcher: "*" }] },
      pluginConfigs: {
        "cc-plugin-agents-md@builtin": {
          options: {
            instructionFiles: "AGENTS.md",
            apiToken: "should-never-copy",
          },
          mcpServers: { secret: { command: "x" } },
        },
        "other-plugin@custom": {
          options: { apiToken: "should-never-copy" },
        },
      },
      permissions: {
        allow: ["Bash(git push *)"],
        deny: ["ScheduleWakeup", "SearchPlugins"],
        defaultMode: "acceptEdits",
      },
      env: {
        CLAUDE_CODE_SUBAGENT_MODEL: "sonnet",
        CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "4",
        TEMP: "/tmp/example",
        ANTHROPIC_API_KEY: "should-never-copy",
      },
    });
    expect(safe).toEqual({
      autoCompactWindow: 400000,
      modelSettings: { "claude-opus-5-6": { autoCompactWindow: "auto" } },
      disableWorkflows: true,
      pluginConfigs: {
        "cc-plugin-agents-md@builtin": {
          options: { instructionFiles: "AGENTS.md" },
        },
      },
      permissions: { deny: ["ScheduleWakeup", "SearchPlugins"] },
      env: {
        CLAUDE_CODE_SUBAGENT_MODEL: "sonnet",
        CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "4",
        TEMP: "/tmp/example",
      },
    });
  });

  test("syncs switchModelsOnFlag: false over an account's own value", () => {
    const root = mkdtempSync(join(tmpdir(), "pool-sync-"));
    try {
      const src = join(root, "settings.json");
      const accounts = join(root, "accounts");
      const unset = join(accounts, "new111");
      const on = join(accounts, "old222");
      mkdirSync(unset, { recursive: true });
      mkdirSync(on, { recursive: true });
      writeFileSync(src, JSON.stringify({ switchModelsOnFlag: false }));
      writeFileSync(join(on, "settings.json"), JSON.stringify({ switchModelsOnFlag: true }));

      syncPoolSettings({ sourcePath: src, accountsDir: accounts });

      for (const dir of [unset, on]) {
        const written = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
        expect(written.switchModelsOnFlag).toBe(false);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("preserves existing account-local keys and merges deny rules without dropping local ones", () => {
    const root = mkdtempSync(join(tmpdir(), "pool-sync-"));
    try {
      const src = join(root, "settings.json");
      const accounts = join(root, "accounts");
      const acct = join(accounts, "abc123");
      mkdirSync(acct, { recursive: true });
      writeFileSync(
        src,
        JSON.stringify({
          autoCompactWindow: 400000,
          permissions: { deny: ["SearchPlugins", "ScheduleWakeup"] },
          pluginConfigs: {
            "cc-plugin-agents-md@builtin": {
              options: { instructionFiles: "AGENTS.md" },
            },
          },
        }),
      );
      writeFileSync(
        join(acct, "settings.json"),
        JSON.stringify({
          theme: "dark",
          permissions: {
            allow: ["Read"],
            deny: ["Bash(rm *)", "SearchPlugins"],
          },
          pluginConfigs: {
            "cc-plugin-agents-md@builtin": {
              options: { localOpt: true },
            },
            "local-plugin": { enabled: true },
          },
        }),
      );
      // Stray file inside accounts/ should be ignored cleanly.
      writeFileSync(join(accounts, "README.txt"), "not an account dir");

      const res = syncPoolSettings({ sourcePath: src, accountsDir: accounts });
      expect(res.synced).toHaveLength(1);
      expect(res.errors).toEqual([]);
      const written = JSON.parse(readFileSync(join(acct, "settings.json"), "utf8"));
      expect(written).toEqual({
        theme: "dark",
        autoCompactWindow: 400000,
        permissions: {
          allow: ["Read"],
          deny: ["Bash(rm *)", "SearchPlugins", "ScheduleWakeup"],
        },
        pluginConfigs: {
          "cc-plugin-agents-md@builtin": {
            options: { localOpt: true, instructionFiles: "AGENTS.md" },
          },
          "local-plugin": { enabled: true },
        },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("skips malformed target settings.json without overwriting and reports error", () => {
    const root = mkdtempSync(join(tmpdir(), "pool-sync-err-"));
    try {
      const src = join(root, "settings.json");
      const accounts = join(root, "accounts");
      const bad = join(accounts, "bad-acct");
      const good = join(accounts, "good-acct");
      mkdirSync(bad, { recursive: true });
      mkdirSync(good, { recursive: true });
      writeFileSync(src, JSON.stringify({ autoCompactWindow: 400000 }));
      writeFileSync(join(bad, "settings.json"), '{"k": secretword');
      writeFileSync(join(good, "settings.json"), JSON.stringify({ theme: "light" }));

      const res = syncPoolSettings({ sourcePath: src, accountsDir: accounts });
      expect(res.synced).toEqual([join(good, "settings.json")]);
      expect(res.errors).toHaveLength(1);
      expect(res.errors[0]?.path).toBe(join(bad, "settings.json"));
      expect(res.errors[0]?.reason).toBe("invalid JSON");
      expect(res.errors[0]?.reason).not.toContain("secretword");
      expect(readFileSync(join(bad, "settings.json"), "utf8")).toBe('{"k": secretword');
      expect(JSON.parse(readFileSync(join(good, "settings.json"), "utf8"))).toEqual({
        theme: "light",
        autoCompactWindow: 400000,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("supports dryRun without writing files", () => {
    const root = mkdtempSync(join(tmpdir(), "pool-sync-dry-"));
    try {
      const src = join(root, "settings.json");
      const accounts = join(root, "accounts");
      const acct = join(accounts, "a1");
      mkdirSync(acct, { recursive: true });
      writeFileSync(src, JSON.stringify({ autoCompactWindow: 400000 }));
      const original = JSON.stringify({ theme: "dark" });
      writeFileSync(join(acct, "settings.json"), original);

      const res = syncPoolSettings({ sourcePath: src, accountsDir: accounts, dryRun: true });
      expect(res.synced).toEqual([join(acct, "settings.json")]);
      expect(res.errors).toEqual([]);
      expect(readFileSync(join(acct, "settings.json"), "utf8")).toBe(original);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("records read failure when target settings.json is a directory and continues", () => {
    const root = mkdtempSync(join(tmpdir(), "pool-sync-rw-"));
    try {
      const src = join(root, "settings.json");
      const accounts = join(root, "accounts");
      const bad = join(accounts, "a-bad");
      const good = join(accounts, "b-good");
      mkdirSync(join(bad, "settings.json"), { recursive: true });
      mkdirSync(good, { recursive: true });
      writeFileSync(src, JSON.stringify({ autoCompactWindow: 400000 }));
      writeFileSync(join(good, "settings.json"), JSON.stringify({ theme: "dark" }));

      const res = syncPoolSettings({ sourcePath: src, accountsDir: accounts });
      expect(res.synced).toEqual([join(good, "settings.json")]);
      expect(res.errors).toHaveLength(1);
      expect(res.errors[0]?.path).toBe(join(bad, "settings.json"));
      expect(res.errors[0]?.reason).toMatch(/^read failed/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("R1: reports fixed error for malformed source settings.json without leaking content", () => {
    const root = mkdtempSync(join(tmpdir(), "pool-sync-src-"));
    try {
      const src = join(root, "settings.json");
      const accounts = join(root, "accounts");
      const acct = join(accounts, "a1");
      mkdirSync(acct, { recursive: true });
      writeFileSync(src, '{"k": secretword');
      const original = JSON.stringify({ theme: "dark" });
      writeFileSync(join(acct, "settings.json"), original);

      const res = syncPoolSettings({ sourcePath: src, accountsDir: accounts });
      expect(res.synced).toEqual([]);
      expect(res.errors).toEqual([{ path: src, reason: "invalid JSON" }]);
      expect(res.errors[0]?.reason).not.toContain("secretword");
      expect(readFileSync(join(acct, "settings.json"), "utf8")).toBe(original);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("R1: reports ENOTDIR source read error instead of skipping as missing", () => {
    const root = mkdtempSync(join(tmpdir(), "pool-sync-enotdir-"));
    try {
      const regularFile = join(root, "not-a-dir");
      writeFileSync(regularFile, "x");
      const src = join(regularFile, "settings.json");
      const accounts = join(root, "accounts");
      mkdirSync(accounts, { recursive: true });

      const res = syncPoolSettings({ sourcePath: src, accountsDir: accounts });
      expect(res.skipped).toBeUndefined();
      expect(res.synced).toEqual([]);
      expect(res.errors).toHaveLength(1);
      expect(res.errors[0]?.path).toBe(src);
      expect(res.errors[0]?.reason).toBe("read failed (ENOTDIR)");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("R4: cleans up temp file when rename fails and continues to remaining accounts", () => {
    const root = mkdtempSync(join(tmpdir(), "pool-sync-wfail-"));
    try {
      const src = join(root, "settings.json");
      const accounts = join(root, "accounts");
      const bad = join(accounts, "a-rename-fail");
      const good = join(accounts, "b-good");
      mkdirSync(bad, { recursive: true });
      mkdirSync(good, { recursive: true });
      writeFileSync(src, JSON.stringify({ autoCompactWindow: 400000 }));
      const original = JSON.stringify({ theme: "dark" });
      writeFileSync(join(bad, "settings.json"), original);
      writeFileSync(join(good, "settings.json"), JSON.stringify({ theme: "light" }));

      let renameAttempts = 0;
      let sawTmpBeforeThrow = false;
      const res = syncPoolSettings({
        sourcePath: src,
        accountsDir: accounts,
        rename(from, to) {
          if (to === join(bad, "settings.json")) {
            renameAttempts++;
            sawTmpBeforeThrow = existsSync(from);
            const err = new Error("simulated rename failure") as NodeJS.ErrnoException;
            err.code = "EACCES";
            throw err;
          }
          renameSync(from, to);
        },
      });
      expect(renameAttempts).toBe(1);
      expect(sawTmpBeforeThrow).toBe(true);
      expect(res.synced).toEqual([join(good, "settings.json")]);
      expect(res.errors).toEqual([{ path: join(bad, "settings.json"), reason: "write failed (EACCES)" }]);
      expect(readdirSync(bad).filter((name) => name.includes(".tmp."))).toEqual([]);
      expect(readFileSync(join(bad, "settings.json"), "utf8")).toBe(original);
      expect(JSON.parse(readFileSync(join(good, "settings.json"), "utf8"))).toEqual({
        theme: "light",
        autoCompactWindow: 400000,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
