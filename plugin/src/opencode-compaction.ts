/**
 * Who compacts a chat: OpenCode or Claude Code. Both can, and when OpenCode
 * is set to do it early (an input limit below the model's window) a second,
 * hidden compaction by Claude Code only loses detail OpenCode still counts
 * on. These checks say when OpenCode reliably gets there first.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Plugin } from "@opencode/plugin";
import { log } from "./log.js";
import { getClaudeModels } from "./models.js";

const CONFIG_NAMES = ["opencode.json", "opencode.jsonc"];

/** JSON with comments and trailing commas; strings are left alone. */
function parseJsonc(text: string): unknown {
  const plain = text
    .replace(/^\uFEFF/, "")
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string?: string) => string ?? "")
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string?: string) => string ?? "");
  return JSON.parse(plain);
}

/** The config files OpenCode reads for a project directory. */
function configFiles(directory: string): string[] {
  const env = process.env;
  const dirs = [env.OPENCODE_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode")];
  for (let dir = resolve(directory); ; dir = dirname(dir)) {
    dirs.push(dir, join(dir, ".opencode"));
    if (dirname(dir) === dir) break;
  }
  return [
    ...dirs.flatMap((dir) => CONFIG_NAMES.map((name) => join(dir, name))),
    ...(env.OPENCODE_CONFIG ? [resolve(env.OPENCODE_CONFIG)] : []),
  ];
}

/**
 * Whether OpenCode's automatic compaction is on. It is unless a config says
 * `compaction.auto: false`. Plugins can't ask OpenCode for this setting, so
 * the files are read here, and any "false" counts, whichever file would win.
 * Throws when a config can't be read: the setting is then unknown.
 */
export function openCodeAutoCompacts(directory: string): boolean {
  const configs = configFiles(directory)
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, "utf8"));
  if (process.env.OPENCODE_CONFIG_CONTENT) configs.push(process.env.OPENCODE_CONFIG_CONTENT);
  return configs.every((text) => {
    const config = parseJsonc(text) as { compaction?: { auto?: unknown } } | null;
    return config?.compaction?.auto !== false;
  });
}

const isTokenCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

/**
 * True when OpenCode compacts this model's chats before Claude's own window
 * fills. The request names the model only (a Model.Ref carries no limits), so
 * the limits come from OpenCode's catalog, after every plugin and config
 * changed it: our `compactAt` option and another plugin's cap both show up
 * there. Read for each request, so a reload needs no invalidation. False
 * whenever something is unknown, which leaves Claude Code's own defaults.
 */
export async function openCodeCompactsFirst(
  ctx: Pick<Plugin.Context, "model">,
  ref: { providerID: string; id: string },
  directory: string,
): Promise<boolean> {
  try {
    const window = getClaudeModels().find((model) => model.id === ref.id)?.contextWindow;
    if (!window) return false;
    const { data } = await ctx.model.list();
    const limit = data.find((model) => model.providerID === ref.providerID && model.id === ref.id)?.limit;
    const effective = Math.min(...[limit?.input, limit?.context].filter(isTokenCount));
    return effective < window && openCodeAutoCompacts(directory);
  } catch (err) {
    log.info(
      "[opencode-claude] could not tell whether OpenCode compacts first; Claude Code keeps its own setting",
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}
