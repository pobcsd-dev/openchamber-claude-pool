import { enabledAccounts, readAccounts, type Account } from "../../shared/accounts.ts";
import { defaultConfigDir, isDefaultConfigDir, poolDataDir } from "../../shared/paths.ts";
import { isAvailable, route } from "../../shared/router.ts";
import { bindConversation, markLimited, readState, touchConversation, updateState, type PoolState } from "../../shared/state.ts";
import { findBridgeByConversation } from "./bridge-pool.js";
import { isPoolMode } from "./config-dir.js";
import { ACCOUNT_HEADER, CONFIG_DIR_HEADER, KIND_HEADER, SESSION_HEADER } from "./constants.js";
import { log } from "./log.js";

export type ChatHandler = (req: Request, body: any) => Promise<Response>;

type MigrationHook = (sessionKey: string, fromDir: string, toDir: string) => void;
let migrationHook: MigrationHook | null = null;
export function setMigrationHook(fn: MigrationHook | null): void {
  migrationHook = fn;
}

/** Re-reads usage before a pool request routes; `newConversation` = the request has no bound account. */
export type UsageFreshener = (accounts: Account[], dataDir: string, newConversation: boolean) => Promise<void>;
let usageFreshener: UsageFreshener | null = null;
export function setUsageFreshener(fn: UsageFreshener | null): void {
  usageFreshener = fn;
}

/** The default dir runs without CLAUDE_CONFIG_DIR, so it keeps its own Keychain item. */
export function withAccountDir(req: Request, configDir: string): Request {
  const headers = new Headers(req.headers);
  if (isDefaultConfigDir(configDir)) headers.delete(CONFIG_DIR_HEADER);
  else headers.set(CONFIG_DIR_HEADER, encodeURIComponent(configDir));
  return new Request(req.url, { method: req.method, headers });
}

export async function limitFromResponse(res: Response): Promise<{ until: number } | null> {
  if (res.status !== 429) return null;
  try {
    const body = (await res.clone().json()) as any;
    if (body?.error?.code !== "claude_session_limit") return null;
    const resetsAt = body.error.resets_at ? Date.parse(body.error.resets_at) : NaN;
    const retryAfter = Number(body.error.retry_after ?? res.headers.get("retry-after"));
    const until = Number.isFinite(resetsAt)
      ? resetsAt
      : Date.now() + (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 600_000);
    // A stale reset still marks the account limited for a moment, so the loop cannot re-pick it at once.
    return { until: Math.max(until, Date.now() + MIN_LIMIT_MS) };
  } catch {
    return null;
  }
}

const MIN_LIMIT_MS = 5000;
/** A binding is renewed at most this often; state.ts prunes bindings idle for 30 days. */
export const BINDING_REFRESH_MS = 24 * 3600 * 1000;
/** Activity is written at most this often per conversation, so a tool loop does not hammer state.json. */
export const TOUCH_EVERY_MS = 15_000;

/** While a response is still streaming its conversation stays active: renewed this often. */
export const HEARTBEAT_MS = 10_000;

function touch(dataDir: string, key: string | undefined, now: number, force = false): void {
  if (!key) return;
  const c = readState(dataDir).conversations[key];
  if (!c || (!force && now - (c.activeAt ?? 0) < TOUCH_EVERY_MS)) return;
  try { updateState((s) => touchConversation(s, key, now), dataDir); } catch { /* activity is only a hint */ }
}

/**
 * Keeps the conversation active for as long as the response body is open (a long generation makes no
 * other request), and once more when it ends. Bytes pass through untouched; a body-less response is returned as is.
 */
export function trackActivity(res: Response, dataDir: string, key: string | undefined, heartbeatMs: number = HEARTBEAT_MS): Response {
  if (!key || !res.body) return res;
  const reader = res.body.getReader();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => { if (timer !== undefined) { clearInterval(timer); timer = undefined; } };
  const body = new ReadableStream<Uint8Array>({
    start() {
      timer = setInterval(() => touch(dataDir, key, Date.now(), true), heartbeatMs);
      (timer as { unref?: () => void }).unref?.();
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) { stop(); touch(dataDir, key, Date.now(), true); controller.close(); }
        else controller.enqueue(value);
      } catch (err) {
        stop();
        controller.error(err);
      }
    },
    cancel(reason) { stop(); return reader.cancel(reason); },
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** The earliest moment any account is available, ignoring which ones were tried; null when none has a known time. */
export function earliestRetryAt(enabled: Account[], state: PoolState, now: number): number | null {
  const all = route({ accounts: enabled, state, now });
  return all.kind === "none" ? all.retryAt : null;
}

const generalLimitResponse = () =>
  Response.json(
    {
      error: {
        message: "Every Claude Pool account reported a limit just now. Try again shortly.",
        type: "rate_limit_error",
        code: "claude_session_limit",
        retry_after: 5,
      },
    },
    { status: 429, headers: { "Retry-After": "5" } },
  );

export function poolLimitResponse(retryAt: number | null): Response {
  const seconds = retryAt === null ? 600 : Math.max(1, Math.round((retryAt - Date.now()) / 1000));
  const message =
    retryAt === null
      ? "Every Claude Pool account is limited or signed out. Sign in again in the Claude Pool panel."
      : `Every Claude Pool account is at its limit. The first one frees up at ${new Date(retryAt).toISOString()}.`;
  return Response.json(
    {
      error: {
        message,
        type: "rate_limit_error",
        code: "claude_session_limit",
        retry_after: seconds,
        ...(retryAt !== null ? { resets_at: new Date(retryAt).toISOString() } : {}),
      },
    },
    { status: 429, headers: { "Retry-After": String(seconds) } },
  );
}

const badAccount = (id: string) =>
  Response.json(
    { error: { message: `Claude Pool account ${id} is not configured or is disabled. Open the Claude Pool panel.`, type: "invalid_request_error" } },
    { status: 400 },
  );

export async function handlePoolChat(req: Request, body: any, handle: ChatHandler, dataDir: string = poolDataDir()): Promise<Response> {
  const explicitTag = req.headers.get(ACCOUNT_HEADER);
  if (!explicitTag) {
    // OpenCode v2's stateless Generate.text bypasses session hooks, so it arrives with
    // none of the plugin's headers; route it through the pool when pool mode is active.
    const hookedOrExplicit =
      Boolean(req.headers.get(CONFIG_DIR_HEADER)?.trim()) ||
      Boolean(req.headers.get(KIND_HEADER)?.trim()) ||
      Boolean(req.headers.get(SESSION_HEADER)?.trim());
    if (hookedOrExplicit || !isPoolMode()) return handle(req, body);
  }

  const file = readAccounts(dataDir);
  const enabled = enabledAccounts(file);
  if (!explicitTag && enabled.length === 0) return handle(req, body);
  const tag = explicitTag || "pool";

  if (tag !== "pool") {
    const account = enabled.find((a) => a.id === tag);
    return account ? handle(withAccountDir(req, account.configDir), body) : badAccount(tag);
  }
  if (enabled.length === 0) return badAccount("pool");

  const sessionKey = req.headers.get(SESSION_HEADER) ?? undefined;
  const kind = req.headers.get(KIND_HEADER);
  const primary = !kind || kind === "primary";

  // A turn parked on tool results continues on the account that started it.
  const parked = primary && sessionKey ? findBridgeByConversation(sessionKey) : undefined;
  if (parked) {
    touch(dataDir, sessionKey, Date.now());
    return trackActivity(await handle(withAccountDir(req, parked.configDir ?? defaultConfigDir()), body), dataDir, sessionKey);
  }

  const tried = new Set<string>();
  const initial = readState(dataDir);
  const bound = sessionKey ? initial.conversations[sessionKey]?.accountId : undefined;
  // A disabled account can still be the source of the chat's transcript.
  let boundAccount = bound ? file.accounts.find((a) => a.id === bound) : undefined;
  const previous = bound ? enabled.find((a) => a.id === bound) : undefined;

  // Titles, summaries and the like share the chat's session id but must not move it.
  if (!primary && previous && isAvailable(previous, initial.accounts[previous.id], Date.now())) {
    const res = await handle(withAccountDir(req, previous.configDir), body);
    const limit = await limitFromResponse(res);
    if (!limit) return res;
    updateState((s) => markLimited(s, previous.id, limit.until), dataDir);
    tried.add(previous.id);
  }

  // Fresh numbers before the pick, so an account near its limit is judged on its real usage.
  if (usageFreshener) {
    try { await usageFreshener(enabled, dataDir, !previous); } catch { /* route on the last known numbers */ }
  }

  for (let attempt = 0; attempt < enabled.length; attempt++) {
    const now = Date.now();
    const state = readState(dataDir);
    const choice = route({ accounts: enabled, state, now, current: previous?.id, exclude: tried });
    if (choice.kind === "none") {
      if (tried.size === 0) return poolLimitResponse(choice.retryAt);
      return exhausted(enabled, state);
    }
    const account = choice.account;

    if (sessionKey && (primary || kind === "compaction") &&
        boundAccount && boundAccount.id !== account.id && migrationHook) {
      try {
        migrationHook(sessionKey, boundAccount.configDir, account.configDir);
      } catch (err) {
        log.warn("[claude-pool] transcript migration failed; history will be replayed", err instanceof Error ? err.message : err);
      }
    }
    if (sessionKey && primary) {
      const binding = state.conversations[sessionKey];
      if (!binding || binding.accountId !== account.id || now - binding.at > BINDING_REFRESH_MS) {
        updateState((s) => bindConversation(s, sessionKey, account.id, now), dataDir);
      } else {
        touch(dataDir, sessionKey, now);
      }
    }

    const res = await handle(withAccountDir(req, account.configDir), body);
    const limit = await limitFromResponse(res);
    if (!limit) return primary ? trackActivity(res, dataDir, sessionKey) : res;

    log.info("[claude-pool] account hit its limit; trying the next one", { account: account.id });
    updateState((s) => markLimited(s, account.id, limit.until), dataDir);
    tried.add(account.id);
    if (primary) boundAccount = account;
  }
  return exhausted(enabled, readState(dataDir));
}

/** Every account was tried or is unavailable: answer with the earliest moment any frees up. */
function exhausted(enabled: Account[], state: PoolState): Response {
  const at = earliestRetryAt(enabled, state, Date.now());
  // null with accounts still routable means every attempt failed with an odd 429, not that they are signed out.
  if (at === null && route({ accounts: enabled, state, now: Date.now() }).kind === "account") return generalLimitResponse();
  return poolLimitResponse(at);
}
