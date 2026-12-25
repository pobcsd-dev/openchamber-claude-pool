/**
 * Tells other tools that Claude Code compacted a chat on its own. OpenCode
 * never sees that, so its plugins can't react to it. The latest compaction of
 * each OpenCode session is kept in `<dir>/<sessionID>.json`: numbers and ids
 * only, never prompt or summary text.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { log } from "./log.js";

export type CompactionSignal = {
  /** Uuid of Claude Code's compact_boundary entry. */
  uuid: string;
  sdkSessionId: string;
  conversationKey: string;
  /** OpenCode session id. */
  sessionID: string;
  trigger?: string;
  preTokens?: number;
  postTokens?: number;
  /** When the proxy saw it, ISO 8601. */
  timestamp: string;
};

/** CLAUDE_POOL_COMPACTION_DIR, else claude-pool/compactions in the user's cache directory. */
export function compactionSignalDir(): string {
  const override = process.env.CLAUDE_POOL_COMPACTION_DIR?.trim();
  if (override) return resolve(override);
  const cache = process.env.XDG_CACHE_HOME?.trim() || join(homedir(), ".cache");
  return join(cache, "claude-pool", "compactions");
}

export function compactionSignalFile(sessionID: string): string {
  return join(compactionSignalDir(), `${sessionID.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
}

/** Compactions already written by this process, as "<sdkSessionId> <uuid>". */
const written = new Set<string>();

function alreadyInFile(file: string, key: string): boolean {
  try {
    const last = JSON.parse(readFileSync(file, "utf8")) as Partial<CompactionSignal> | null;
    return `${last?.sdkSessionId} ${last?.uuid}` === key;
  } catch {
    return false;
  }
}

/**
 * Write the signal for a compact_boundary event; other events are ignored.
 * Never throws: a failed write is logged and the answer goes on.
 */
export function recordCompactionSignal(
  event: unknown,
  chat: { conversationKey: string; sessionID: string },
): void {
  const e = event as Record<string, unknown> | null;
  if (e?.type !== "system" || e.subtype !== "compact_boundary") return;
  if (typeof e.uuid !== "string" || typeof e.session_id !== "string") return;
  const key = `${e.session_id} ${e.uuid}`;
  if (written.has(key)) return;
  let temp: string | undefined;
  try {
    const file = compactionSignalFile(chat.sessionID);
    if (!alreadyInFile(file, key)) {
      const meta = (e.compact_metadata ?? {}) as Record<string, unknown>;
      const signal: CompactionSignal = {
        uuid: e.uuid,
        sdkSessionId: e.session_id,
        conversationKey: chat.conversationKey,
        sessionID: chat.sessionID,
        ...(typeof meta.trigger === "string" ? { trigger: meta.trigger } : {}),
        ...(typeof meta.pre_tokens === "number" ? { preTokens: meta.pre_tokens } : {}),
        ...(typeof meta.post_tokens === "number" ? { postTokens: meta.post_tokens } : {}),
        timestamp: new Date().toISOString(),
      };
      mkdirSync(compactionSignalDir(), { recursive: true, mode: 0o700 });
      temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, `${JSON.stringify(signal)}\n`, { mode: 0o600 });
      renameSync(temp, file);
    }
    written.add(key);
  } catch (err) {
    if (temp) rmSync(temp, { force: true });
    log.warn(
      "[opencode-claude] could not write the compaction signal",
      err instanceof Error ? err.message : err,
    );
  }
}
