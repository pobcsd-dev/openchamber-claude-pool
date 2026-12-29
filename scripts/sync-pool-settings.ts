/**
 * Sync an explicit allowlist of safe, non-auth keys from ~/.claude/settings.json
 * into every Claude Pool account folder (~/.claude-pool/accounts/<id>/settings.json).
 *
 * Pool accounts run with CLAUDE_CONFIG_DIR pointing at their own folder, so they
 * otherwise ignore ~/.claude/settings.json (autoCompactWindow, permissions.deny,
 * disableWorkflows, switchModelsOnFlag, subagent caps, temp/cache env vars). Auth files, hooks,
 * permissions.allow, enabledPlugins, and remoteControlAtStartup are never copied.
 *
 * Run: bun scripts/sync-pool-settings.ts [--dry-run]
 */
import {
  chmodSync,
  type Dirent,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const SAFE_TOP_LEVEL_KEYS = [
  "autoCompactWindow",
  "modelSettings",
  "disableWorkflows",
  "skipWorkflowUsageWarning",
  "worktree",
  "switchModelsOnFlag",
] as const;

const AGENTS_MD_PLUGIN_ID = "cc-plugin-agents-md@builtin";

const SAFE_ENV_KEYS = new Set([
  "CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS",
  "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH",
  "CLAUDE_CODE_SUBAGENT_MODEL",
  "CLAUDE_CODE_TMPDIR",
  "TEMP",
  "TMP",
  "TMPDIR",
  "UV_CACHE_DIR",
  "PIP_CACHE_DIR",
  "npm_config_cache",
  "YARN_CACHE_FOLDER",
  "PLAYWRIGHT_BROWSERS_PATH",
  "NUGET_PACKAGES",
  "DOTNET_CLI_HOME",
  "XDG_CACHE_HOME",
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

export function extractSafeSettings(source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SAFE_TOP_LEVEL_KEYS) {
    if (key in source && source[key] !== undefined) {
      out[key] = source[key];
    }
  }
  // Allowlist only cc-plugin-agents-md@builtin's instructionFiles option; never
  // copy arbitrary pluginConfigs entries (which can hold tokens or mcpServers).
  if (isPlainObject(source.pluginConfigs)) {
    const entry = source.pluginConfigs[AGENTS_MD_PLUGIN_ID];
    if (isPlainObject(entry) && isPlainObject(entry.options)) {
      const instructionFiles = entry.options.instructionFiles;
      if (
        typeof instructionFiles === "string" ||
        (Array.isArray(instructionFiles) &&
          instructionFiles.every((item) => typeof item === "string"))
      ) {
        out.pluginConfigs = {
          [AGENTS_MD_PLUGIN_ID]: {
            options: { instructionFiles },
          },
        };
      }
    }
  }
  if (isPlainObject(source.permissions) && Array.isArray(source.permissions.deny)) {
    out.permissions = {
      deny: Array.from(
        new Set(source.permissions.deny.filter((item): item is string => typeof item === "string")),
      ),
    };
  }
  if (isPlainObject(source.env)) {
    const env: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(source.env)) {
      if (SAFE_ENV_KEYS.has(k) && typeof v === "string") {
        env[k] = v;
      }
    }
    if (Object.keys(env).length > 0) out.env = env;
  }
  return out;
}

export function mergeSafeSettings(
  existing: Record<string, unknown>,
  safe: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...existing };
  for (const key of SAFE_TOP_LEVEL_KEYS) {
    if (key in safe) merged[key] = safe[key];
  }
  if (isPlainObject(safe.pluginConfigs) && isPlainObject(safe.pluginConfigs[AGENTS_MD_PLUGIN_ID])) {
    const safePlugin = safe.pluginConfigs[AGENTS_MD_PLUGIN_ID] as Record<string, unknown>;
    const existingConfigs = isPlainObject(existing.pluginConfigs) ? existing.pluginConfigs : {};
    const existingPlugin = isPlainObject(existingConfigs[AGENTS_MD_PLUGIN_ID])
      ? (existingConfigs[AGENTS_MD_PLUGIN_ID] as Record<string, unknown>)
      : {};
    const existingOptions = isPlainObject(existingPlugin.options) ? existingPlugin.options : {};
    const safeOptions = isPlainObject(safePlugin.options) ? safePlugin.options : {};
    merged.pluginConfigs = {
      ...existingConfigs,
      [AGENTS_MD_PLUGIN_ID]: {
        ...existingPlugin,
        options: { ...existingOptions, ...safeOptions },
      },
    };
  }
  if (isPlainObject(safe.permissions) && Array.isArray(safe.permissions.deny)) {
    const existingPerms = isPlainObject(existing.permissions) ? existing.permissions : {};
    const existingDeny = Array.isArray(existingPerms.deny)
      ? existingPerms.deny.filter((item): item is string => typeof item === "string")
      : [];
    const safeDeny = safe.permissions.deny.filter(
      (item): item is string => typeof item === "string",
    );
    merged.permissions = {
      ...existingPerms,
      deny: Array.from(new Set([...existingDeny, ...safeDeny])),
    };
  }
  if (isPlainObject(safe.env)) {
    const existingEnv = isPlainObject(existing.env) ? existing.env : {};
    merged.env = { ...existingEnv, ...safe.env };
  }
  return merged;
}

function writeJsonAtomic(
  filePath: string,
  data: Record<string, unknown>,
  rename: (oldPath: string, newPath: string) => void = renameSync,
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  try {
    rename(tmp, filePath);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // best-effort cleanup
    }
    throw err;
  }
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // non-POSIX
  }
}

export function syncPoolSettings(options?: {
  sourcePath?: string;
  accountsDir?: string;
  dryRun?: boolean;
  rename?: (oldPath: string, newPath: string) => void;
}): {
  synced: string[];
  errors: Array<{ path: string; reason: string }>;
  skipped?: string;
  keys: string[];
} {
  const sourcePath = options?.sourcePath ?? join(homedir(), ".claude", "settings.json");
  const accountsDir = options?.accountsDir ?? join(homedir(), ".claude-pool", "accounts");
  let sourceRaw: string;
  try {
    sourceRaw = readFileSync(sourcePath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      return { synced: [], errors: [], skipped: `source missing: ${sourcePath}`, keys: [] };
    }
    const reason = code ? `read failed (${code})` : "read failed";
    return { synced: [], errors: [{ path: sourcePath, reason }], keys: [] };
  }
  let source: Record<string, unknown>;
  try {
    const parsed = JSON.parse(sourceRaw);
    if (!isPlainObject(parsed)) {
      return {
        synced: [],
        errors: [{ path: sourcePath, reason: "settings.json root is not an object" }],
        keys: [],
      };
    }
    source = parsed;
  } catch {
    // Use a fixed message so Bun's parser error cannot echo secret values.
    return { synced: [], errors: [{ path: sourcePath, reason: "invalid JSON" }], keys: [] };
  }
  let dirEntries: Dirent[];
  try {
    dirEntries = readdirSync(accountsDir, { withFileTypes: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      return { synced: [], errors: [], skipped: `accounts dir missing: ${accountsDir}`, keys: [] };
    }
    const reason = code ? `read failed (${code})` : "read failed";
    return { synced: [], errors: [{ path: accountsDir, reason }], keys: [] };
  }
  const safe = extractSafeSettings(source);
  const synced: string[] = [];
  const errors: Array<{ path: string; reason: string }> = [];
  const entries = dirEntries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const name of entries) {
    const dir = join(accountsDir, name);
    const target = join(dir, "settings.json");
    let existing: Record<string, unknown> = {};
    if (existsSync(target)) {
      let raw: string;
      try {
        raw = readFileSync(target, "utf8");
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        errors.push({ path: target, reason: code ? `read failed (${code})` : "read failed" });
        continue;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) {
          errors.push({ path: target, reason: "settings.json root is not an object" });
          continue;
        }
        existing = parsed;
      } catch {
        // Use a fixed message so Bun's parser error cannot echo secret values.
        errors.push({ path: target, reason: "invalid JSON" });
        continue;
      }
    }
    const merged = mergeSafeSettings(existing, safe);
    if (!options?.dryRun) {
      try {
        writeJsonAtomic(target, merged, options?.rename);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        errors.push({ path: target, reason: code ? `write failed (${code})` : "write failed" });
        continue;
      }
    }
    synced.push(target);
  }
  return { synced, errors, keys: Object.keys(safe) };
}

if (import.meta.main) {
  const dryRun = process.argv.includes("--dry-run");
  const result = syncPoolSettings({ dryRun });
  if (result.skipped) {
    console.log(`Skipped: ${result.skipped}`);
    process.exit(0);
  }
  console.log(`${dryRun ? "[dry-run] Would sync" : "Synced"} keys [${result.keys.join(", ")}] to ${result.synced.length} account(s):`);
  for (const p of result.synced) console.log(`  ${p}`);
  if (result.errors.length > 0) {
    console.error(`Could not sync ${result.errors.length} settings file(s):`);
    for (const e of result.errors) console.error(`  ${e.path}: ${e.reason}`);
    process.exit(1);
  }
}
