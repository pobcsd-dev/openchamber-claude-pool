/**
 * Who compacts a chat: OpenCode or Claude Code. Both can, and when OpenCode
 * is set to do it early (an input limit below the model's window) a second,
 * hidden compaction by Claude Code only loses detail OpenCode still counts
 * on. These checks say when OpenCode reliably gets there first.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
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

/** Machine-wide OpenCode config, which wins over everything a user sets. Tests point it elsewhere. */
export const systemConfig = {
  directory: process.platform === "darwin" ? "/Library/Application Support/opencode" : "/etc/opencode",
};

const isSet = (flag: string | undefined) => flag === "1" || flag?.toLowerCase() === "true";

/**
 * Whether OpenCode's automatic compaction is on. OpenCode merges its configs
 * field by field, so the last one that sets `compaction.auto` decides. Plugins
 * can't ask OpenCode for the result, so the same files are read here in its
 * order. Remote configs can't be read, but every local one beats them: only a
 * local config that sets the value settles it. Throws when nothing does.
 */
function openCodeAutoCompacts({ directory, project }: Plugin.Context["location"]): boolean {
  const env = process.env;
  const inDir = (dir: string) => CONFIG_NAMES.map((name) => join(dir, name));
  const globalDir = env.OPENCODE_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode");

  // Managed settings beat every file, and an overlay counts only while an
  // OpenCode experiment is on. Neither can be judged from here.
  if (process.platform === "win32") throw new Error("a registry policy may apply");
  const managed = "/Library/Managed Preferences";
  const plist = "ai.opencode.managed.plist";
  const unclear = [join(globalDir, "project", project.id)];
  if (process.platform === "darwin") unclear.push(join(managed, userInfo().username, plist), join(managed, plist));
  for (const path of unclear) if (existsSync(path)) throw new Error(`${path} may apply`);

  // Outermost first; every `.opencode` folder beats every file next to one.
  const dirs: string[] = [];
  if (!isSet(env.OPENCODE_CONFIG_PROJECT_DISABLE ?? env.OPENCODE_DISABLE_PROJECT_CONFIG)) {
    for (let dir = resolve(directory); dirs[0] !== dir; dir = dirname(dir)) dirs.unshift(dir);
  }
  const read = (files: string[]) => files.filter((file) => existsSync(file)).map((file) => readFileSync(file, "utf8"));
  const lowestFirst = [
    ...read([
      ...inDir(globalDir),
      ...(env.OPENCODE_CONFIG ? [resolve(env.OPENCODE_CONFIG)] : []),
      ...dirs.flatMap(inDir),
      ...dirs.flatMap((dir) => inDir(join(dir, ".opencode"))),
    ]),
    ...(env.OPENCODE_CONFIG_CONTENT ? [env.OPENCODE_CONFIG_CONTENT] : []),
    ...read(inDir(systemConfig.directory)),
  ];
  const auto = lowestFirst
    .map((text) => (parseJsonc(text) as { compaction?: { auto?: unknown } } | null)?.compaction?.auto)
    .filter((value) => typeof value === "boolean")
    .at(-1);
  if (auto === undefined) throw new Error("no config sets compaction.auto");
  return auto;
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
  ctx: Pick<Plugin.Context, "model" | "location">,
  ref: { providerID: string; id: string },
): Promise<boolean> {
  try {
    const window = getClaudeModels().find((model) => model.id === ref.id)?.contextWindow;
    if (!window) return false;
    const { data } = await ctx.model.list();
    const limit = data.find((model) => model.providerID === ref.providerID && model.id === ref.id)?.limit;
    const effective = Math.min(...[limit?.input, limit?.context].filter(isTokenCount));
    return effective < window && openCodeAutoCompacts(ctx.location);
  } catch (err) {
    log.info(
      "[opencode-claude] could not tell whether OpenCode compacts first; Claude Code keeps its own setting",
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}
