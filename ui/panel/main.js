// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/api-version.js
var OPENCHAMBER_SDK_CHANNEL = "openchamber.sdk";
var OPENCHAMBER_SDK_API_VERSION = 1;
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/scrollbar-style.js
var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
function installGuestScrollbarActivity(doc) {
  const root = doc.documentElement;
  if (root.hasAttribute("data-oc-scrollbar-activity"))
    return;
  root.setAttribute("data-oc-scrollbar-activity", "");
  const timers = new WeakMap;
  doc.addEventListener("scroll", (event) => {
    const target = event.target === doc ? root : event.target;
    if (!(target instanceof Element))
      return;
    if (!target.hasAttribute("data-oc-scrolling"))
      target.setAttribute("data-oc-scrolling", "");
    const pending = timers.get(target);
    if (pending !== undefined)
      clearTimeout(pending);
    timers.set(target, setTimeout(() => {
      timers.delete(target);
      target.removeAttribute("data-oc-scrolling");
    }, 1000));
  }, { capture: true, passive: true });
}
var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/workspace.js
var GUEST_STORAGE_KEY_MAX = 128;
var GUEST_STORAGE_VALUE_BYTES = 65536;
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/shells.js
var GUEST_SHELL_ID_MAX = 128;
var GUEST_SHELL_OUTPUT_TAIL_MAX = 65536;
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/microphone.js
var GUEST_MICROPHONE_SAMPLE_RATE_MIN = 8000;
var GUEST_MICROPHONE_SAMPLE_RATE_MAX = 192000;
var GUEST_MICROPHONE_OPEN_TIMEOUT_MS = 120000;
var createSampleQueue = (capacity) => {
  const chunks = [];
  let offset = 0;
  let queued = 0;
  return {
    push: (samples) => {
      chunks.push(samples);
      queued += samples.length;
      while (queued - offset > capacity && chunks.length > 1) {
        const dropped = chunks.shift();
        queued -= dropped?.length ?? 0;
        offset = 0;
      }
    },
    pull: (out) => {
      let written = 0;
      while (written < out.length && chunks.length > 0) {
        const head = chunks[0];
        const count = Math.min(out.length - written, head.length - offset);
        out.set(head.subarray(offset, offset + count), written);
        written += count;
        offset += count;
        if (offset >= head.length) {
          chunks.shift();
          queued -= head.length;
          offset = 0;
        }
      }
      out.fill(0, written);
    },
    clear: () => {
      chunks.length = 0;
      offset = 0;
      queued = 0;
    },
    get size() {
      return queued - offset;
    }
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/status-controls.js
var GUEST_STATUS_CONTROLS_MAX = 4;
var GUEST_STATUS_CONTROL_ID = /^[a-z][a-z0-9-]{0,39}$/;
var GUEST_STATUS_CONTROL_LABEL_MAX = 60;
var GUEST_STATUS_CONTROL_OPTIONS_MAX = 16;
var GUEST_STATUS_CONTROL_VALUE_MAX = 80;
var isControlObject = (value) => Object(value) === value && !Array.isArray(value);
var hasOnlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));
var isLabel = (value) => String(value) === value && value.length >= 1 && value.length <= GUEST_STATUS_CONTROL_LABEL_MAX;
var isValue = (value) => String(value) === value && value.length >= 1 && value.length <= GUEST_STATUS_CONTROL_VALUE_MAX;
var isGuestStatusControls = (controls) => {
  if (!Array.isArray(controls) || controls.length > GUEST_STATUS_CONTROLS_MAX)
    return false;
  const ids = new Set;
  for (const control of controls) {
    if (!isControlObject(control) || !GUEST_STATUS_CONTROL_ID.test(control.id) || !isLabel(control.label))
      return false;
    if (control.disabled !== undefined && control.disabled !== true && control.disabled !== false)
      return false;
    if (ids.has(control.id))
      return false;
    ids.add(control.id);
    if (control.kind === "button") {
      if (!hasOnlyKeys(control, ["kind", "id", "label", "disabled"]))
        return false;
      continue;
    }
    if (control.kind !== "select" || !hasOnlyKeys(control, ["kind", "id", "label", "value", "options", "disabled"]))
      return false;
    if (!isValue(control.value) || !Array.isArray(control.options) || control.options.length < 1 || control.options.length > GUEST_STATUS_CONTROL_OPTIONS_MAX)
      return false;
    const values = new Set;
    for (const option of control.options) {
      if (!isControlObject(option) || !hasOnlyKeys(option, ["value", "label"]) || !isValue(option.value) || !isLabel(option.label) || values.has(option.value))
        return false;
      values.add(option.value);
    }
    if (!values.has(control.value))
      return false;
  }
  return true;
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/manifest.js
var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/session-events.js
var GUEST_SESSION_EVENT_TYPES = [
  "turn-finished",
  "turn-failed",
  "permission-asked",
  "question-asked",
  "turn-started",
  "session-created",
  "session-archived",
  "session-deleted"
];
var SESSION_EVENTS_IDLE_MS = 10 * 60000;
var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/service-host.js
var SERVICE_SCHEDULE_IDLE_MS = 10 * 60000;
var MENTIONS_IDLE_MS = 10 * 60000;
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/file-editor.js
var GUEST_FILE_EDITOR_CONTENT_MAX = 20000000;
var GUEST_FILE_EDITOR_VERSION_MAX = 256;
var patternExpressions = new Map;
var fileEditorPayloadSize = (value) => ("bytes" in value) ? value.bytes.byteLength : value.content.length;
var sameFileEditorDocument = (left, right) => {
  if (left.path !== right.path || left.readOnly !== right.readOnly)
    return false;
  if (left.encoding === "text" || right.encoding === "text") {
    return left.encoding === "text" && right.encoding === "text" && left.content === right.content;
  }
  if (left.bytes.byteLength !== right.bytes.byteLength)
    return false;
  for (let index = 0;index < left.bytes.byteLength; index += 1) {
    if (left.bytes[index] !== right.bytes[index])
      return false;
  }
  return true;
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/popover.js
var GUEST_POPOVER_ID = /^[A-Za-z0-9_-]{1,80}$/;
var GUEST_POPOVER_COORDINATE_MAX = 1e5;
var GUEST_POPOVER_WIDTH_MIN = 160;
var GUEST_POPOVER_WIDTH_MAX = 640;
var GUEST_POPOVER_HEIGHT_MIN = 48;
var GUEST_POPOVER_HEIGHT_MAX = 480;
var GUEST_POPOVER_DATA_MAX = 16000;
var GUEST_POPOVER_DATA_DEPTH_MAX = 32;
var GUEST_POPOVER_SIDES = ["left", "right", "top", "bottom"];
var hasBoundedJsonTree = (value, depth = 0, budget = { remaining: GUEST_POPOVER_DATA_MAX }) => {
  if (--budget.remaining < 0 || depth >= GUEST_POPOVER_DATA_DEPTH_MAX)
    return false;
  if (value === null)
    return true;
  const children = Array.isArray(value) ? value : Object(value) === value ? Object.values(value) : [];
  for (const item of children) {
    if (!hasBoundedJsonTree(item, depth + 1, budget))
      return false;
  }
  return true;
};
var isFiniteJson = (value) => {
  if (value === null || value === true || value === false)
    return true;
  if (Array.isArray(value))
    return Object.keys(value).every((key) => /^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length) && value.every(isFiniteJson);
  if (Object(value) === value) {
    const prototype = Object.getPrototypeOf(value);
    return (prototype === null || prototype === Object.prototype) && Object.values(value).every(isFiniteJson);
  }
  return String(value) === value || Number.isFinite(value);
};
var isGuestPopoverRequest = (request) => {
  try {
    if (String(request.id) !== request.id || !GUEST_POPOVER_ID.test(request.id) || !Number.isFinite(request.anchor.x) || Math.abs(request.anchor.x) > GUEST_POPOVER_COORDINATE_MAX || !Number.isFinite(request.anchor.y) || Math.abs(request.anchor.y) > GUEST_POPOVER_COORDINATE_MAX || !Number.isFinite(request.anchor.width) || !Number.isFinite(request.anchor.height) || request.anchor.width <= 0 || request.anchor.height <= 0 || request.anchor.width > GUEST_POPOVER_COORDINATE_MAX || request.anchor.height > GUEST_POPOVER_COORDINATE_MAX || !Number.isInteger(request.width) || request.width < GUEST_POPOVER_WIDTH_MIN || request.width > GUEST_POPOVER_WIDTH_MAX || !Number.isInteger(request.height) || request.height < GUEST_POPOVER_HEIGHT_MIN || request.height > GUEST_POPOVER_HEIGHT_MAX || request.side !== undefined && !GUEST_POPOVER_SIDES.includes(request.side) || request.focus !== undefined && request.focus !== true && request.focus !== false || !hasBoundedJsonTree(request.data) || !isFiniteJson(request.data))
      return false;
    return JSON.stringify(request.data).length <= GUEST_POPOVER_DATA_MAX;
  } catch {
    return false;
  }
};

// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/contract.js
var GUEST_BLOCK_ANSWER_MAX = 2000;
var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
var isStartSessionResult = (value) => Boolean(value && "sessionId" in value);
var isPromptResult = (value) => Boolean(value && "sent" in value && !("sessionId" in value));
var GUEST_COMMIT_SHA = /^[0-9a-f]{7,64}$/i;
var isGuestCommitSha = (value) => GUEST_COMMIT_SHA.test(value);
var GUEST_TOAST_MAX = 500;
var GUEST_CLIPBOARD_TEXT_MAX = 32000;
var GUEST_COMPOSE_TEXT_MAX = 16000;
var GUEST_ATTACH_ID_MAX = 128;
var GUEST_ATTACH_TITLE_MAX = 200;
var GUEST_ATTACH_URL_MAX = 2000;
var GUEST_ATTACH_TEXT_MAX = 16000;
var GUEST_ATTACH_AUTHOR_MAX = 80;
var GUEST_ATTACH_BRANCH_MAX = 200;
var GUEST_ATTACH_DATA_MAX = 16000;
var GUEST_REQUEST_PATH_MAX = 2000;
var GUEST_REQUEST_TIMEOUT_MS = 20000;
var GUEST_FILE_PATH_MAX = 1024;
var GUEST_FILE_CONTENT_MAX = 2000000;
var GUEST_GENERATE_PROMPT_MAX = 64000;
var GUEST_GENERATE_SYSTEM_MAX = 8000;
var GUEST_GENERATE_OUTPUT_TOKENS_MAX = 4000;
var GUEST_GENERATE_TIMEOUT_MS = 960000;
var GUEST_GENERATE_LATE_KEEP_MS = 60 * 60000;
var GUEST_BADGE_MAX = 999;
var GUEST_FRAME_HEIGHT_MAX = 1e4;
var GUEST_RESOLVE_ERROR_MAX = 500;
var HOST_REQUEST_ERROR_CODES = [
  "HOST_UNAVAILABLE",
  "HOST_TIMEOUT",
  "HOST_REJECTED",
  "DISCONNECTED",
  "DISABLED",
  "BAD_PATH",
  "NO_INTEGRATION",
  "NO_SERVICE",
  "SERVICE_FAILED",
  "REQUEST_FAILED",
  "RESPONSE_TOO_LARGE",
  "NO_SESSION",
  "SESSION_BUSY",
  "NOT_GRANTED",
  "NO_DIRECTORY",
  "NOT_FOUND",
  "FILE_TOO_LARGE",
  "DENIED",
  "NO_MODEL",
  "MODEL_FAILED",
  "UNSUPPORTED"
];
var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
var isHostRequestErrorCode = (value) => hostRequestErrorCodeSet.has(value);
var resolveHostRequestErrorCode = (value) => value && isHostRequestErrorCode(value) ? value : "HOST_REJECTED";
var isJsonValue = (value) => {
  if (value === undefined)
    return false;
  if (value === null || value === true || value === false)
    return true;
  if (String(value) === value)
    return true;
  if (Number(value) === value)
    return Number.isFinite(value);
  if (Array.isArray(value))
    return value.every(isJsonValue);
  if (Object(value) === value)
    return Object.values(value).every(isJsonValue);
  return false;
};
var isAttachData = (value) => isJsonValue(value) && JSON.stringify(value).length <= GUEST_ATTACH_DATA_MAX;
var clampBranch = (value) => value?.trim().slice(0, GUEST_ATTACH_BRANCH_MAX) ?? "";
var clampAttachRequest = (request) => {
  const id = request.id.trim().slice(0, GUEST_ATTACH_ID_MAX);
  const title = request.title.trim().slice(0, GUEST_ATTACH_TITLE_MAX);
  const url = request.url.trim().slice(0, GUEST_ATTACH_URL_MAX);
  const text = request.text?.trim().slice(0, GUEST_ATTACH_TEXT_MAX);
  const author = request.author?.trim().slice(0, GUEST_ATTACH_AUTHOR_MAX);
  const kind = request.kind === "pull" ? "pull" : "issue";
  const next = {
    providerId: request.providerId.trim(),
    id,
    title: title || id,
    url,
    kind
  };
  if (text) {
    next.text = text;
  }
  if (author) {
    next.author = author;
  }
  if (kind === "pull") {
    const head = clampBranch(request.branches?.head);
    const base = clampBranch(request.branches?.base);
    if (head && base) {
      next.branches = { head, base };
    }
  }
  if (isAttachData(request.data)) {
    next.data = request.data;
  }
  return next;
};
var clampStartSessionRequest = (request) => {
  const next = clampAttachRequest(request);
  if (request.projectId)
    next.projectId = request.projectId;
  if (request.navigation)
    next.navigation = request.navigation;
  if (request.worktree) {
    next.worktree = request.worktree;
  }
  return next;
};
var clampPromptRequest = (request) => {
  const next = {
    text: request.text.trim().slice(0, GUEST_COMPOSE_TEXT_MAX)
  };
  if (request.send) {
    next.send = true;
  }
  return next;
};
var clampBadgeCount = (count) => {
  if (count === null || !Number.isFinite(count))
    return null;
  return Math.min(GUEST_BADGE_MAX, Math.max(0, Math.round(count)));
};
var clampFrameHeight = (height) => {
  if (!Number.isFinite(height))
    return 0;
  return Math.min(GUEST_FRAME_HEIGHT_MAX, Math.max(0, Math.ceil(height)));
};
var isGuestFilePath = (value) => value.length > 0 && value.length <= GUEST_FILE_PATH_MAX && !value.includes("\x00") && !value.includes("\\");
var isGuestRequestPath = (value) => {
  if (!value.startsWith("/") || value.includes("\x00") || value.includes("\\") || value.includes("://")) {
    return false;
  }
  if (value.length > GUEST_REQUEST_PATH_MAX) {
    return false;
  }
  const segments = value.split("/");
  return !segments.some((segment) => segment === "." || segment === "..");
};
var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
var isServiceStatusResult = (value) => Boolean(value && "status" in value && serviceStatusSet.has(String(value.status)) && !("body" in value));
var isGuestRequestResult = (value) => Boolean(value && "status" in value && "body" in value && Number.isInteger(value.status));
var isFileReadResult = (value) => Boolean(value && "content" in value && String(value.content) === value.content);
var isFileWriteResult = (value) => Boolean(value && "written" in value && value.written === true);
var isFileListResult = (value) => Boolean(value && "entries" in value && Array.isArray(value.entries));
var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);
var isFileStatResult = (value) => Boolean(value && "kind" in value && "size" in value && fileStatKindSet.has(String(value.kind)) && Number.isFinite(value.size));
var isGenerateResult = (value) => Boolean(value && "text" in value && String(value.text) === value.text && !("status" in value));
var HOST_PUSH_TYPES = new Set([
  "workspace",
  "shells",
  "ready",
  "directory",
  "session",
  "connection",
  "settings",
  "session-lifecycle",
  "item",
  "resolve",
  "action",
  "service-event",
  "status-control-event",
  "popover-closed",
  "file-open",
  "file-snapshot",
  "file-saved",
  "generate-late",
  "microphone-audio",
  "microphone-ended"
]);
var asWireRecord = (data) => Object(data) === data ? data : null;
var isNonEmptyString = (value) => String(value) === value && value.length > 0;
var readResultMessage = (wire) => {
  if (!isNonEmptyString(wire.id))
    return null;
  if (wire.ok === true) {
    const message = {
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "result",
      id: wire.id,
      ok: true
    };
    if (Object(wire.payload) === wire.payload) {
      message.payload = wire.payload;
    }
    return message;
  }
  if (wire.ok === false && isNonEmptyString(wire.error)) {
    return {
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "result",
      id: wire.id,
      ok: false,
      error: wire.error,
      code: resolveHostRequestErrorCode(isNonEmptyString(wire.code) ? wire.code : undefined)
    };
  }
  return null;
};
var readHostMessage = (data) => {
  const wire = asWireRecord(data);
  if (!wire || wire.channel !== OPENCHAMBER_SDK_CHANNEL || wire.v !== OPENCHAMBER_SDK_API_VERSION)
    return null;
  if (wire.type === "result")
    return readResultMessage(wire);
  if (!HOST_PUSH_TYPES.has(String(wire.type)) || Object(wire.payload) !== wire.payload)
    return null;
  return wire;
};

// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/host.js
var isKeyEvent = (event) => ("key" in event) && ("metaKey" in event) && ("ctrlKey" in event);
var isSaveShortcut = (event) => (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s";

class HostRequestError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "HostRequestError";
    this.code = code;
  }
}
var rejectBadPath = () => Promise.reject(new HostRequestError("BAD_PATH", 'Request path must start with "/" and stay on the declared origin.'));
var rejectBadFilePath = () => Promise.reject(new HostRequestError("BAD_PATH", `File path must be 1 to ${GUEST_FILE_PATH_MAX} characters without NUL or backslash.`));
var deviceStorageScope = (options) => {
  if (options === undefined)
    return;
  if (Object(options) !== options || Array.isArray(options) || options.scope !== undefined && options.scope !== "instance" && options.scope !== "device") {
    throw new HostRequestError("HOST_REJECTED", 'Storage scope must be "instance" or "device".');
  }
  return options.scope === "device" ? "device" : undefined;
};
var nextId = (n) => {
  n.value += 1;
  return `oc-${n.value}`;
};
var connectHost = (options = {}) => {
  const target = options.target ?? ("window" in globalThis ? window : null);
  if (!target) {
    throw new HostRequestError("HOST_UNAVAILABLE", "No window. connectHost runs in a browser frame.");
  }
  const acceptSource = options.acceptSource ?? ((source) => source === target.parent);
  const requestTimeoutMs = options.requestTimeoutMs ?? GUEST_REQUEST_TIMEOUT_MS;
  const readyListeners = new Set;
  const directoryListeners = new Set;
  const sessionListeners = new Set;
  const lifecycleListeners = new Set;
  const connectionListeners = new Set;
  const settingsListeners = new Set;
  const itemListeners = new Set;
  const blockListeners = new Set;
  const serviceEventListeners = new Set;
  const statusControlListeners = new Set;
  const popoverClosedListeners = new Set;
  const lateGenerateListeners = new Set;
  const unclaimedLateGenerate = [];
  let resolveHandler = null;
  let actionHandler = null;
  const fileOpenListeners = new Set;
  const fileSavedListeners = new Set;
  let fileSnapshotHandler = null;
  let lastFile = null;
  let saveShortcutInstalled = false;
  const pending = new Map;
  const workspaceListeners = new Map;
  const shellsListeners = new Map;
  let disposed = false;
  const ids = { value: 0 };
  let lastReady = null;
  let lastLifecycle = null;
  let popoverPointerActive = false;
  let popoverFocusActive = false;
  let popoverActivityReported = null;
  let microphone = null;
  const lifecycleFromSession = (session) => {
    if (!session)
      return null;
    return {
      sessionId: session.id,
      phase: session.busy ? "started" : "completed"
    };
  };
  const post = (message) => {
    target.parent.postMessage(message, "*");
  };
  const listenForLateGenerate = () => {
    if (disposed || target.parent === target || lateGenerateListeners.size === 0 || lastReady?.features?.lateGenerateResults !== true)
      return;
    post({ channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION, type: "generate-late-listen" });
  };
  const emit = (listeners, value) => {
    for (const listener of listeners) {
      try {
        listener(value);
      } catch (error) {
        console.error(error);
      }
    }
  };
  const onMessage = (event) => {
    if (!(event instanceof MessageEvent))
      return;
    if (!acceptSource(event.source))
      return;
    const message = readHostMessage(event.data);
    if (!message)
      return;
    if (message.type === "workspace") {
      const listener = workspaceListeners.get(message.payload.subscriptionId);
      if (listener)
        emit([listener], message.payload.snapshot);
      return;
    }
    if (message.type === "shells") {
      const listener = shellsListeners.get(message.payload.subscriptionId);
      if (listener)
        emit([listener], message.payload.snapshot);
      return;
    }
    if (message.type === "microphone-audio") {
      microphone?.queue.push(message.payload.samples);
      return;
    }
    if (message.type === "microphone-ended") {
      const open = microphone;
      if (!open)
        return;
      microphone = null;
      open.release();
      emit(open.endedListeners, message.payload.reason);
      return;
    }
    if (message.type === "ready") {
      lastReady = message.payload;
      lastLifecycle = lifecycleFromSession(message.payload.session);
      emit(readyListeners, message.payload);
      emit(directoryListeners, message.payload.directory);
      emit(sessionListeners, message.payload.session);
      if (lastLifecycle) {
        emit(lifecycleListeners, lastLifecycle);
      }
      emit(connectionListeners, message.payload.connection);
      emit(settingsListeners, message.payload.settings);
      emit(itemListeners, message.payload.item);
      if (message.payload.block)
        emit(blockListeners, message.payload.block);
      listenForLateGenerate();
      return;
    }
    if (message.type === "service-event") {
      emit(serviceEventListeners, message.payload);
      return;
    }
    if (message.type === "generate-late") {
      if (lateGenerateListeners.size === 0)
        unclaimedLateGenerate.push(message.payload);
      else
        emit(lateGenerateListeners, message.payload);
      return;
    }
    if (message.type === "directory") {
      if (lastReady) {
        lastReady = { ...lastReady, directory: message.payload.directory };
      }
      emit(directoryListeners, message.payload.directory);
      return;
    }
    if (message.type === "session") {
      if (lastReady) {
        lastReady = { ...lastReady, session: message.payload.session };
      }
      if (!message.payload.session) {
        lastLifecycle = null;
      } else if (lastLifecycle?.sessionId !== message.payload.session.id) {
        lastLifecycle = lifecycleFromSession(message.payload.session);
      }
      emit(sessionListeners, message.payload.session);
      return;
    }
    if (message.type === "session-lifecycle") {
      lastLifecycle = message.payload;
      emit(lifecycleListeners, message.payload);
      return;
    }
    if (message.type === "connection") {
      if (lastReady) {
        lastReady = { ...lastReady, connection: message.payload.connection };
      }
      emit(connectionListeners, message.payload.connection);
      return;
    }
    if (message.type === "settings") {
      if (lastReady) {
        lastReady = { ...lastReady, settings: message.payload.settings };
      }
      emit(settingsListeners, message.payload.settings);
      return;
    }
    if (message.type === "item") {
      if (lastReady) {
        lastReady = { ...lastReady, item: message.payload.item };
      }
      emit(itemListeners, message.payload.item);
      return;
    }
    if (message.type === "status-control-event") {
      emit(statusControlListeners, message.payload);
      return;
    }
    if (message.type === "popover-closed") {
      emit(popoverClosedListeners, message.payload);
      return;
    }
    if (message.type === "action") {
      const answer = (payload) => {
        if (!disposed)
          post({
            channel: OPENCHAMBER_SDK_CHANNEL,
            v: OPENCHAMBER_SDK_API_VERSION,
            type: "action-result",
            id: message.id,
            payload
          });
      };
      const handler = actionHandler;
      if (!handler) {
        answer({ ok: false, error: "This extension does not handle background actions." });
        return;
      }
      Promise.resolve().then(() => handler(message.payload)).then(() => answer({ ok: true }), (error) => {
        const text = (error instanceof Error ? error.message : String(error)).trim();
        answer({ ok: false, error: (text || "Action failed.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
      });
      return;
    }
    if (message.type === "file-open") {
      const next = message.payload;
      if (lastFile && sameFileEditorDocument(lastFile, next))
        return;
      lastFile = next;
      emit(fileOpenListeners, message.payload);
      return;
    }
    if (message.type === "file-saved") {
      emit(fileSavedListeners, message.payload.version);
      return;
    }
    if (message.type === "file-snapshot") {
      const answer = (payload) => {
        if (!disposed)
          post({
            channel: OPENCHAMBER_SDK_CHANNEL,
            v: OPENCHAMBER_SDK_API_VERSION,
            type: "file-snapshot-result",
            id: message.id,
            payload
          });
      };
      const fail = (text) => answer({ error: (text.trim() || "Could not read the edited file.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
      const handler = fileSnapshotHandler;
      if (!handler) {
        fail("This extension does not edit files.");
        return;
      }
      Promise.resolve().then(() => handler(message.payload.purpose)).then((snapshot) => {
        if (fileEditorPayloadSize(snapshot) > GUEST_FILE_EDITOR_CONTENT_MAX) {
          fail(`The file is over ${GUEST_FILE_EDITOR_CONTENT_MAX} ${"bytes" in snapshot ? "bytes" : "characters"}.`);
          return;
        }
        if (snapshot.version.length > GUEST_FILE_EDITOR_VERSION_MAX) {
          fail(`The snapshot version is over ${GUEST_FILE_EDITOR_VERSION_MAX} characters.`);
          return;
        }
        answer({ snapshot: "bytes" in snapshot ? { bytes: snapshot.bytes, version: snapshot.version } : { content: snapshot.content, version: snapshot.version } });
      }, (error) => fail(error instanceof Error ? error.message : String(error)));
      return;
    }
    if (message.type === "resolve") {
      const answer = (payload) => {
        post({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "resolve-result",
          id: message.id,
          payload
        });
      };
      const handler = resolveHandler;
      if (!handler) {
        answer({ error: "This extension does not resolve commands." });
        return;
      }
      Promise.resolve().then(() => handler(message.payload)).then((item) => answer({ item: item ? clampAttachRequest(item) : null }), (error) => {
        const text = (error instanceof Error ? error.message : String(error)).trim();
        answer({ error: (text || "Command failed.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
      });
      return;
    }
    const waiter = pending.get(message.id);
    if (!waiter)
      return;
    clearTimeout(waiter.timer);
    pending.delete(message.id);
    if (message.ok) {
      waiter.resolve(message.payload);
      return;
    }
    waiter.reject(new HostRequestError(message.code, message.error));
  };
  target.addEventListener("message", onMessage);
  post({
    channel: OPENCHAMBER_SDK_CHANNEL,
    v: OPENCHAMBER_SDK_API_VERSION,
    type: "hello"
  });
  const send = (message, timeoutMs = requestTimeoutMs) => {
    if (disposed || target.parent === target) {
      return Promise.reject(new HostRequestError("HOST_UNAVAILABLE", "No host frame. This page is not in an iframe."));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(message.id);
        reject(new HostRequestError("HOST_TIMEOUT", "Host did not answer in time."));
      }, timeoutMs);
      pending.set(message.id, { resolve, reject, timer });
      post(message);
    });
  };
  const request = (message) => send(message).then(() => {
    return;
  });
  const envelope = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION };
  const notify = (message) => {
    if (!disposed && target.parent !== target)
      post(message);
  };
  const requestFileSave = () => notify({ ...envelope, type: "file-save" });
  const postMicrophoneClose = () => {
    if (!disposed && target.parent !== target)
      post({ ...envelope, type: "microphone-close", id: nextId(ids) });
  };
  const openMicrophone = async () => {
    if (microphone)
      throw new HostRequestError("HOST_REJECTED", "The microphone is already open in this frame.");
    if (lastReady?.features?.microphone !== true) {
      throw new HostRequestError("UNSUPPORTED", "This OpenChamber cannot share the microphone with extensions.");
    }
    const AudioContextCtor = globalThis.AudioContext;
    if (typeof AudioContextCtor !== "function")
      throw new HostRequestError("UNSUPPORTED", "This frame has no Web Audio.");
    const context = new AudioContextCtor;
    if (context.sampleRate < GUEST_MICROPHONE_SAMPLE_RATE_MIN || context.sampleRate > GUEST_MICROPHONE_SAMPLE_RATE_MAX) {
      context.close().catch(() => {
        return;
      });
      throw new HostRequestError("UNSUPPORTED", `Audio at ${context.sampleRate} Hz is not supported.`);
    }
    const resumed = context.state === "suspended" ? context.resume().catch(() => {
      return;
    }) : undefined;
    const queue = createSampleQueue(Math.round(context.sampleRate / 4));
    const processor = context.createScriptProcessor(1024, 1, 1);
    processor.onaudioprocess = (event) => queue.pull(event.outputBuffer.getChannelData(0));
    const destination = context.createMediaStreamDestination();
    processor.connect(destination);
    const endedListeners = new Set;
    const open = {
      queue,
      endedListeners,
      release: () => {
        processor.onaudioprocess = null;
        processor.disconnect();
        queue.clear();
        for (const track of destination.stream.getTracks())
          track.stop();
        context.close().catch(() => {
          return;
        });
      }
    };
    microphone = open;
    try {
      const result = await send({ ...envelope, type: "microphone-open", id: nextId(ids), payload: { sampleRate: context.sampleRate } }, GUEST_MICROPHONE_OPEN_TIMEOUT_MS);
      if (!result || !("opened" in result) || result.opened !== true) {
        throw new HostRequestError("HOST_REJECTED", "Host did not open the microphone.");
      }
      await resumed;
      if (microphone !== open)
        throw new HostRequestError("DISCONNECTED", "The microphone closed while it was opening.");
    } catch (error) {
      if (microphone === open)
        microphone = null;
      open.release();
      postMicrophoneClose();
      throw error;
    }
    return {
      stream: destination.stream,
      close: () => {
        if (microphone !== open)
          return;
        microphone = null;
        open.release();
        postMicrophoneClose();
      },
      onEnded: (listener) => {
        endedListeners.add(listener);
        return () => {
          endedListeners.delete(listener);
        };
      }
    };
  };
  const onSaveShortcut = (event) => {
    if (!isKeyEvent(event) || !isSaveShortcut(event))
      return;
    event.preventDefault();
    requestFileSave();
  };
  const onPopoverEscape = (event) => {
    if (!isKeyEvent(event) || event.key !== "Escape" || lastReady?.surface !== "popover" || !lastReady.popover)
      return;
    event.preventDefault();
    closePopover(lastReady.popover.id, "escape").catch(() => {
      return;
    });
  };
  const reportPopoverActivity = () => {
    const popover = lastReady?.surface === "popover" ? lastReady.popover : undefined;
    if (!popover)
      return;
    const active = popoverPointerActive || popoverFocusActive;
    if (popoverActivityReported === active)
      return;
    popoverActivityReported = active;
    setPopoverAnchorActive(popover.id, active).catch(() => {
      return;
    });
  };
  const onPopoverPointerOver = () => {
    if (lastReady?.surface !== "popover" || popoverPointerActive)
      return;
    popoverPointerActive = true;
    reportPopoverActivity();
  };
  const onPopoverPointerOut = (event) => {
    if (lastReady?.surface !== "popover" || event.relatedTarget !== null || !popoverPointerActive)
      return;
    popoverPointerActive = false;
    reportPopoverActivity();
  };
  const onPopoverFocus = () => {
    if (lastReady?.surface !== "popover" || popoverFocusActive)
      return;
    popoverFocusActive = true;
    reportPopoverActivity();
  };
  const onPopoverBlur = () => {
    if (lastReady?.surface !== "popover" || !popoverFocusActive)
      return;
    popoverFocusActive = false;
    reportPopoverActivity();
  };
  const requireIdentity = (value, maximum = 1024) => {
    if (!value.trim() || value.length > maximum)
      throw new HostRequestError("HOST_REJECTED", `Identity must contain 1 to ${maximum} characters.`);
  };
  const readWorkspace = async (query) => {
    if (query.kind !== "projects")
      requireIdentity(query.projectId);
    const result = await send({ ...envelope, type: "workspace-read", id: nextId(ids), payload: query });
    if (!result || !("kind" in result) || !("state" in result) || result.kind !== query.kind) {
      throw new HostRequestError("HOST_REJECTED", "Host did not return workspace data.");
    }
    return result;
  };
  const subscribeWorkspace = async (query, listener) => {
    if (query.kind !== "projects")
      requireIdentity(query.projectId);
    const subscriptionId = nextId(ids);
    workspaceListeners.set(subscriptionId, listener);
    try {
      await request({ ...envelope, type: "workspace-subscribe", id: nextId(ids), payload: { subscriptionId, query } });
    } catch (error) {
      workspaceListeners.delete(subscriptionId);
      if (!disposed)
        post({ ...envelope, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      throw error;
    }
    return () => {
      if (!workspaceListeners.delete(subscriptionId) || disposed)
        return;
      post({ ...envelope, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
    };
  };
  const subscribeShells = async (scope, listener) => {
    if (scope.kind === "session")
      requireIdentity(scope.sessionId);
    if (scope.kind === "project")
      requireIdentity(scope.projectId);
    const subscriptionId = nextId(ids);
    shellsListeners.set(subscriptionId, listener);
    try {
      await request({ ...envelope, type: "shells-subscribe", id: nextId(ids), payload: { subscriptionId, scope } });
    } catch (error) {
      shellsListeners.delete(subscriptionId);
      if (!disposed)
        post({ ...envelope, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      throw error;
    }
    return () => {
      if (!shellsListeners.delete(subscriptionId) || disposed)
        return;
      post({ ...envelope, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
    };
  };
  const storage = async (payload) => {
    if ("key" in payload && (payload.key.length === 0 || payload.key.length > GUEST_STORAGE_KEY_MAX)) {
      throw new HostRequestError("HOST_REJECTED", "Storage key must contain 1 to 128 characters.");
    }
    if (payload.op === "set" && !isJsonValue(payload.value)) {
      throw new HostRequestError("HOST_REJECTED", "Storage values must be JSON.");
    }
    if (payload.op === "set" && new TextEncoder().encode(JSON.stringify(payload.value)).length > GUEST_STORAGE_VALUE_BYTES) {
      throw new HostRequestError("HOST_REJECTED", "Storage value exceeds 64 KiB.");
    }
    if (payload.scope === "device" && lastReady?.features?.deviceStorage !== true) {
      throw new HostRequestError("UNSUPPORTED", "This host does not support device storage.");
    }
    const result = await send({ ...envelope, type: "storage", id: nextId(ids), payload });
    if (!result || !("storage" in result) || result.op !== payload.op)
      throw new HostRequestError("HOST_REJECTED", "Host did not return storage data.");
    return result;
  };
  const closePopover = (id, reason) => lastReady?.features?.popovers !== true && !(lastReady?.surface === "popover" && lastReady.popover?.id === id) ? Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers.")) : request({ ...envelope, type: "popover-close", id: nextId(ids), payload: reason ? { id, reason } : { id } });
  const setPopoverAnchorActive = (id, active) => lastReady?.features?.popovers !== true && !(lastReady?.surface === "popover" && lastReady.popover?.id === id) ? Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers.")) : request({ ...envelope, type: "popover-anchor", id: nextId(ids), payload: { id, active } });
  target.addEventListener("keydown", onPopoverEscape, true);
  target.addEventListener("pointerover", onPopoverPointerOver);
  target.addEventListener("pointermove", onPopoverPointerOver);
  target.addEventListener("pointerout", onPopoverPointerOut);
  target.addEventListener("focus", onPopoverFocus);
  target.addEventListener("blur", onPopoverBlur);
  return {
    onAction: (handler) => {
      actionHandler = handler;
      return () => {
        if (actionHandler === handler)
          actionHandler = null;
      };
    },
    listProjects: async () => {
      const result = await readWorkspace({ kind: "projects" });
      if (result.kind !== "projects")
        throw new HostRequestError("HOST_REJECTED", "Expected projects.");
      return result;
    },
    listWorktrees: async (projectId) => {
      const result = await readWorkspace({ kind: "worktrees", projectId });
      if (result.kind !== "worktrees")
        throw new HostRequestError("HOST_REJECTED", "Expected worktrees.");
      return result;
    },
    listSessions: async (projectId) => {
      const result = await readWorkspace({ kind: "sessions", projectId });
      if (result.kind !== "sessions")
        throw new HostRequestError("HOST_REJECTED", "Expected sessions.");
      return result;
    },
    onProjects: (listener) => subscribeWorkspace({ kind: "projects" }, (snapshot) => {
      if (snapshot.kind === "projects")
        listener(snapshot);
    }),
    onWorktrees: (projectId, listener) => subscribeWorkspace({ kind: "worktrees", projectId }, (snapshot) => {
      if (snapshot.kind === "worktrees")
        listener(snapshot);
    }),
    onSessions: (projectId, listener) => subscribeWorkspace({ kind: "sessions", projectId }, (snapshot) => {
      if (snapshot.kind === "sessions")
        listener(snapshot);
    }),
    onRunningShells: (scope, listener) => subscribeShells(scope, listener),
    readShellOutput: async (shellId, options) => {
      requireIdentity(shellId, GUEST_SHELL_ID_MAX);
      const cursor = options?.cursor;
      if (cursor !== undefined && (!Number.isInteger(cursor) || cursor < 0)) {
        throw new HostRequestError("HOST_REJECTED", "Shell output cursor must be a non-negative integer.");
      }
      const tailBytes = options?.tailBytes;
      if (tailBytes !== undefined && (!Number.isInteger(tailBytes) || tailBytes < 1 || tailBytes > GUEST_SHELL_OUTPUT_TAIL_MAX)) {
        throw new HostRequestError("HOST_REJECTED", `Shell output tailBytes must be an integer between 1 and ${GUEST_SHELL_OUTPUT_TAIL_MAX}.`);
      }
      const result = await send({ ...envelope, type: "shell-output", id: nextId(ids), payload: { shellId, cursor, tailBytes } });
      const output = result;
      if (!output || typeof output.output !== "string" || !Number.isFinite(output.cursor)) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return shell output.");
      }
      return output;
    },
    stopShell: async (shellId) => {
      requireIdentity(shellId, GUEST_SHELL_ID_MAX);
      const result = await send({ ...envelope, type: "shell-stop", id: nextId(ids), payload: { shellId } });
      if (result?.stopped !== true)
        throw new HostRequestError("HOST_REJECTED", "Host did not stop the shell.");
      return { stopped: true };
    },
    openSession: async (sessionId) => {
      requireIdentity(sessionId);
      await request({ ...envelope, type: "open-session", id: nextId(ids), payload: { sessionId } });
    },
    storage: {
      get: async (key, options) => {
        const scope = deviceStorageScope(options);
        const payload = { op: "get", key };
        if (scope)
          payload.scope = scope;
        const result = await storage(payload);
        return result.op === "get" && result.found ? result.value : undefined;
      },
      set: async (key, value, options) => {
        const scope = deviceStorageScope(options);
        const payload = { op: "set", key, value };
        if (scope)
          payload.scope = scope;
        await storage(payload);
      },
      delete: async (key, options) => {
        const scope = deviceStorageScope(options);
        const payload = { op: "delete", key };
        if (scope)
          payload.scope = scope;
        await storage(payload);
      },
      keys: async (options) => {
        const scope = deviceStorageScope(options);
        const payload = { op: "keys" };
        if (scope)
          payload.scope = scope;
        const result = await storage(payload);
        if (result.op !== "keys")
          throw new HostRequestError("HOST_REJECTED", "Expected storage keys.");
        return result.keys;
      }
    },
    onReady: (listener) => {
      readyListeners.add(listener);
      if (lastReady)
        listener(lastReady);
      return () => {
        readyListeners.delete(listener);
      };
    },
    onDirectory: (listener) => {
      directoryListeners.add(listener);
      if (lastReady)
        listener(lastReady.directory);
      return () => {
        directoryListeners.delete(listener);
      };
    },
    onSession: (listener) => {
      sessionListeners.add(listener);
      if (lastReady)
        listener(lastReady.session);
      return () => {
        sessionListeners.delete(listener);
      };
    },
    onSessionLifecycle: (listener) => {
      lifecycleListeners.add(listener);
      if (lastLifecycle)
        listener(lastLifecycle);
      return () => {
        lifecycleListeners.delete(listener);
      };
    },
    onConnection: (listener) => {
      connectionListeners.add(listener);
      if (lastReady)
        listener(lastReady.connection);
      return () => {
        connectionListeners.delete(listener);
      };
    },
    onSettings: (listener) => {
      settingsListeners.add(listener);
      if (lastReady)
        listener(lastReady.settings);
      return () => {
        settingsListeners.delete(listener);
      };
    },
    onItem: (listener) => {
      itemListeners.add(listener);
      if (lastReady)
        listener(lastReady.item);
      return () => {
        itemListeners.delete(listener);
      };
    },
    onBlock: (listener) => {
      blockListeners.add(listener);
      if (lastReady?.block)
        listener(lastReady.block);
      return () => {
        blockListeners.delete(listener);
      };
    },
    onServiceEvent: (listener) => {
      serviceEventListeners.add(listener);
      return () => {
        serviceEventListeners.delete(listener);
      };
    },
    onStatusControl: (listener) => {
      statusControlListeners.add(listener);
      return () => {
        statusControlListeners.delete(listener);
      };
    },
    onPopoverClosed: (listener) => {
      popoverClosedListeners.add(listener);
      return () => {
        popoverClosedListeners.delete(listener);
      };
    },
    setStatusControls: (controls) => {
      if (lastReady?.features?.statusControls !== true) {
        return Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support status controls."));
      }
      if (!isGuestStatusControls(controls)) {
        return Promise.reject(new HostRequestError("HOST_REJECTED", "Status controls must have unique bounded ids and valid selected options."));
      }
      return request({ ...envelope, type: "status-controls", id: nextId(ids), payload: { controls } });
    },
    openPopover: (payload) => {
      if (lastReady?.features?.popovers !== true) {
        return Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers."));
      }
      if (!isGuestPopoverRequest(payload)) {
        return Promise.reject(new HostRequestError("HOST_REJECTED", "Popover requests need bounded geometry and JSON data."));
      }
      return request({ ...envelope, type: "popover-open", id: nextId(ids), payload });
    },
    closePopover,
    setPopoverAnchorActive,
    onResolve: (handler) => {
      resolveHandler = handler;
      return () => {
        if (resolveHandler === handler)
          resolveHandler = null;
      };
    },
    toast: (payload) => {
      const message = payload.message.trim();
      if (!message || message.length > GUEST_TOAST_MAX) {
        return Promise.reject(new HostRequestError("HOST_REJECTED", `Toast message must contain 1 to ${GUEST_TOAST_MAX} characters.`));
      }
      if (payload.copy && payload.copy !== true && (!payload.copy.text.length || payload.copy.text.length > GUEST_CLIPBOARD_TEXT_MAX)) {
        return Promise.reject(new HostRequestError("HOST_REJECTED", `Toast copy text must contain 1 to ${GUEST_CLIPBOARD_TEXT_MAX} characters.`));
      }
      return request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "toast",
        id: nextId(ids),
        payload: { ...payload, message }
      });
    },
    openUrl: (url) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "open-url",
      id: nextId(ids),
      payload: { url }
    }),
    openCommit: (sha) => isGuestCommitSha(sha) ? request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "open-commit",
      id: nextId(ids),
      payload: { sha }
    }) : Promise.reject(new HostRequestError("HOST_REJECTED", "Commit id must be 7 to 64 hex characters.")),
    answerBlock: (text) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "block-answer",
      id: nextId(ids),
      payload: { text: text.trim().slice(0, GUEST_BLOCK_ANSWER_MAX) }
    }),
    openSurface: (surfaceId) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "open-surface",
      id: nextId(ids),
      payload: { surfaceId }
    }),
    writeClipboard: (text) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "clipboard-write",
      id: nextId(ids),
      payload: { text }
    }),
    compose: (payload) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "compose",
      id: nextId(ids),
      payload
    }),
    attach: (payload) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "attach",
      id: nextId(ids),
      payload: clampAttachRequest(payload)
    }),
    startSession: async (payload) => {
      if (payload.projectId !== undefined)
        requireIdentity(payload.projectId);
      const worktree = payload.worktree;
      if (worktree && worktree !== true) {
        if (worktree.kind === "existing")
          requireIdentity(worktree.directory);
        else {
          if (worktree.name !== undefined)
            requireIdentity(worktree.name, 200);
          if (worktree.baseBranch !== undefined)
            requireIdentity(worktree.baseBranch, 200);
        }
      }
      const result = await send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "start-session",
        id: nextId(ids),
        payload: clampStartSessionRequest(payload)
      }, options.requestTimeoutMs ?? 180000);
      if (!isStartSessionResult(result)) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return a session.");
      }
      return result;
    },
    prompt: (payload) => send({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "prompt",
      id: nextId(ids),
      payload: clampPromptRequest(payload)
    }).then((result) => {
      if (!isPromptResult(result)) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return a prompt result.");
      }
      return result;
    }),
    sessionLink: (payload) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "session-link",
      id: nextId(ids),
      payload: clampAttachRequest(payload)
    }),
    close: () => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "close",
      id: nextId(ids)
    }),
    oauthStart: () => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "oauth-start",
      id: nextId(ids)
    }),
    oauthDisconnect: () => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "oauth-disconnect",
      id: nextId(ids)
    }),
    request: (payload) => (isGuestRequestPath(payload.path) ? send({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "request",
      id: nextId(ids),
      payload
    }) : rejectBadPath()).then((result) => {
      if (!isGuestRequestResult(result)) {
        throw new HostRequestError("HOST_REJECTED", "Host request result was empty.");
      }
      return result;
    }),
    serviceRequest: (payload) => (isGuestRequestPath(payload.path) ? send({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "service-request",
      id: nextId(ids),
      payload
    }) : rejectBadPath()).then((result) => {
      if (!isGuestRequestResult(result)) {
        throw new HostRequestError("HOST_REJECTED", "Host service request result was empty.");
      }
      return result;
    }),
    serviceStatus: () => send({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "service-status",
      id: nextId(ids)
    }).then((result) => {
      if (!isServiceStatusResult(result)) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return service status.");
      }
      return result;
    }),
    readFile: (path) => (isGuestFilePath(path) ? send({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "file-read",
      id: nextId(ids),
      payload: { path }
    }) : rejectBadFilePath()).then((result) => {
      if (!isFileReadResult(result)) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return file content.");
      }
      return result;
    }),
    writeFile: (path, content) => {
      if (!isGuestFilePath(path)) {
        return rejectBadFilePath();
      }
      if (content.length > GUEST_FILE_CONTENT_MAX) {
        return Promise.reject(new HostRequestError("FILE_TOO_LARGE", `Content is over ${GUEST_FILE_CONTENT_MAX} characters.`));
      }
      return send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-write",
        id: nextId(ids),
        payload: { path, content }
      }).then((result) => {
        if (!isFileWriteResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not confirm the write.");
        }
        return result;
      });
    },
    listDir: (path) => (isGuestFilePath(path) ? send({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "file-list",
      id: nextId(ids),
      payload: { path }
    }) : rejectBadFilePath()).then((result) => {
      if (!isFileListResult(result)) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return directory entries.");
      }
      return result;
    }),
    stat: (path) => (isGuestFilePath(path) ? send({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "file-stat",
      id: nextId(ids),
      payload: { path }
    }) : rejectBadFilePath()).then((result) => {
      if (!isFileStatResult(result)) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return file status.");
      }
      return result;
    }),
    generate: (input) => {
      const prompt = input.prompt.trim();
      const system = input.system?.trim();
      if (prompt.length === 0 || prompt.length > GUEST_GENERATE_PROMPT_MAX) {
        return Promise.reject(new HostRequestError("HOST_REJECTED", `Prompt must be 1 to ${GUEST_GENERATE_PROMPT_MAX} characters.`));
      }
      if (system !== undefined && (system.length === 0 || system.length > GUEST_GENERATE_SYSTEM_MAX)) {
        return Promise.reject(new HostRequestError("HOST_REJECTED", `System prompt must be 1 to ${GUEST_GENERATE_SYSTEM_MAX} characters.`));
      }
      const maxOutputTokens = input.maxOutputTokens === undefined ? undefined : Math.min(GUEST_GENERATE_OUTPUT_TOKENS_MAX, Math.max(1, Math.floor(input.maxOutputTokens)));
      if (maxOutputTokens !== undefined && !Number.isFinite(maxOutputTokens)) {
        return Promise.reject(new HostRequestError("HOST_REJECTED", "maxOutputTokens must be a number."));
      }
      const payload = { prompt };
      if (system !== undefined)
        payload.system = system;
      if (maxOutputTokens !== undefined)
        payload.maxOutputTokens = maxOutputTokens;
      return send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "generate",
        id: nextId(ids),
        payload
      }, options.requestTimeoutMs ?? GUEST_GENERATE_TIMEOUT_MS).then((result) => {
        if (!isGenerateResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return generated text.");
        }
        return result;
      });
    },
    onLateGenerateResult: (listener) => {
      lateGenerateListeners.add(listener);
      for (const result of unclaimedLateGenerate.splice(0))
        emit([listener], result);
      listenForLateGenerate();
      return () => {
        lateGenerateListeners.delete(listener);
      };
    },
    openMicrophone,
    setBadge: (count) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "badge",
      id: nextId(ids),
      payload: { count: clampBadgeCount(count) }
    }),
    setHeight: (height) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "resize",
      id: nextId(ids),
      payload: { height: clampFrameHeight(height) }
    }),
    onFileOpen: (listener) => {
      fileOpenListeners.add(listener);
      if (!saveShortcutInstalled) {
        saveShortcutInstalled = true;
        target.addEventListener("keydown", onSaveShortcut, true);
      }
      if (lastFile)
        listener(lastFile);
      return () => {
        fileOpenListeners.delete(listener);
      };
    },
    onFileSnapshot: (handler) => {
      fileSnapshotHandler = handler;
      return () => {
        if (fileSnapshotHandler === handler)
          fileSnapshotHandler = null;
      };
    },
    onFileSaved: (listener) => {
      fileSavedListeners.add(listener);
      return () => {
        fileSavedListeners.delete(listener);
      };
    },
    reportFileChange: (change) => notify({ ...envelope, type: "file-change", payload: { dirty: change.dirty, edited: change.edited } }),
    requestFileSave,
    reportFileUnsupported: () => notify({ ...envelope, type: "file-unsupported" }),
    dispose: () => {
      for (const subscriptionId of workspaceListeners.keys()) {
        post({ ...envelope, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      }
      workspaceListeners.clear();
      for (const subscriptionId of shellsListeners.keys()) {
        post({ ...envelope, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      }
      shellsListeners.clear();
      if (microphone) {
        postMicrophoneClose();
        microphone.release();
        microphone = null;
      }
      disposed = true;
      resolveHandler = null;
      actionHandler = null;
      fileSnapshotHandler = null;
      fileOpenListeners.clear();
      fileSavedListeners.clear();
      if (saveShortcutInstalled)
        target.removeEventListener("keydown", onSaveShortcut, true);
      target.removeEventListener("message", onMessage);
      target.removeEventListener("keydown", onPopoverEscape, true);
      target.removeEventListener("pointerover", onPopoverPointerOver);
      target.removeEventListener("pointermove", onPopoverPointerOver);
      target.removeEventListener("pointerout", onPopoverPointerOut);
      target.removeEventListener("focus", onPopoverFocus);
      target.removeEventListener("blur", onPopoverBlur);
      for (const waiter of pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new HostRequestError("HOST_UNAVAILABLE", "Host client was disposed."));
      }
      pending.clear();
      readyListeners.clear();
      directoryListeners.clear();
      sessionListeners.clear();
      lifecycleListeners.clear();
      connectionListeners.clear();
      settingsListeners.clear();
      itemListeners.clear();
      blockListeners.clear();
      serviceEventListeners.clear();
      statusControlListeners.clear();
      popoverClosedListeners.clear();
      lateGenerateListeners.clear();
      unclaimedLateGenerate.length = 0;
    }
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/service-providers.js
var BROWSER_CONTROL_ACTIONS = [
  "browser.open",
  "browser.snapshot",
  "browser.click",
  "browser.type",
  "browser.select",
  "browser.scroll",
  "browser.back",
  "browser.forward",
  "browser.inspect",
  "browser.capture",
  "browser.resize",
  "browser.close"
];
var BROWSER_PROVIDER_IDLE_MS = 10 * 60000;
var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 60000;
var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 60000;
var TRACKER_PROVIDER_IDLE_MS = 10 * 60000;
var QUOTA_PROVIDER_IDLE_MS = 10 * 60000;
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/service-surface.js
var SURFACE_CONTROLLERS = ["none", "agent", "user"];
var CONTROLLERS = new Set(SURFACE_CONTROLLERS);
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/theme.js
var TOKEN_VARS = [
  ["--oc-bg", "background"],
  ["--oc-elevated", "elevated"],
  ["--oc-fg", "foreground"],
  ["--oc-muted", "muted"],
  ["--oc-subtle", "subtle"],
  ["--oc-border", "border"],
  ["--oc-hover", "hover"],
  ["--oc-selection", "selection"],
  ["--oc-focus", "focus"],
  ["--oc-primary", "primary"],
  ["--oc-muted-surface", "mutedSurface"],
  ["--oc-elevated-fg", "elevatedForeground"],
  ["--oc-active", "active"],
  ["--oc-selection-fg", "selectionForeground"],
  ["--oc-primary-fg", "primaryForeground"],
  ["--oc-primary-text", "primaryText"],
  ["--oc-success-text", "successText"],
  ["--oc-warning-text", "warningText"],
  ["--oc-error-text", "errorText"],
  ["--oc-info-text", "infoText"],
  ["--oc-success", "success"],
  ["--oc-warning", "warning"],
  ["--oc-error", "error"],
  ["--oc-info", "info"],
  ["--oc-font", "font"],
  ["--oc-mono", "mono"],
  ["--oc-radius", "radius"],
  ["--surface-background", "background"],
  ["--surface-elevated", "elevated"],
  ["--surface-foreground", "foreground"],
  ["--surface-muted-foreground", "muted"],
  ["--surface-subtle", "subtle"],
  ["--interactive-border", "border"],
  ["--interactive-hover", "hover"],
  ["--interactive-selection", "selection"],
  ["--interactive-focus-ring", "focus"],
  ["--primary", "primary"],
  ["--surface-muted", "mutedSurface"],
  ["--surface-elevated-foreground", "elevatedForeground"],
  ["--interactive-active", "active"],
  ["--interactive-selection-foreground", "selectionForeground"],
  ["--primary-foreground", "primaryForeground"],
  ["--primary-text", "primaryText"],
  ["--success-text", "successText"],
  ["--warning-text", "warningText"],
  ["--error-text", "errorText"],
  ["--info-text", "infoText"],
  ["--status-success", "success"],
  ["--status-warning", "warning"],
  ["--status-error", "error"],
  ["--status-info", "info"],
  ["--font-sans", "font"],
  ["--font-mono", "mono"],
  ["--radius", "radius"]
];
var SYNTAX_TOKEN_VARS = [
  ["--oc-syntax-keyword", "--syntax-keyword", "syntaxKeyword"],
  ["--oc-syntax-string", "--syntax-string", "syntaxString"],
  ["--oc-syntax-number", "--syntax-number", "syntaxNumber"],
  ["--oc-syntax-function", "--syntax-function", "syntaxFunction"],
  ["--oc-syntax-type", "--syntax-type", "syntaxType"],
  ["--oc-syntax-comment", "--syntax-comment", "syntaxComment"],
  ["--oc-syntax-variable", "--syntax-variable", "syntaxVariable"],
  ["--oc-syntax-operator", "--syntax-operator", "syntaxOperator"]
];
var applyHostTheme = (theme, root) => {
  root.style.colorScheme = theme.mode;
  for (const [name, key] of TOKEN_VARS) {
    root.style.setProperty(name, theme.tokens[key]);
  }
  for (const [alias, hostName, key] of SYNTAX_TOKEN_VARS) {
    const value = theme.tokens[key] ?? "";
    root.style.setProperty(alias, value);
    root.style.setProperty(hostName, value);
  }
  root.style.setProperty("font-family", theme.tokens.font);
  root.style.setProperty("font-size", theme.tokens.fontSize ?? "0.875rem");
  root.style.setProperty("line-height", "1.45");
  root.style.setProperty("color", theme.tokens.foreground);
};
var applyHostReady = (ctx, root) => {
  applyHostTheme(ctx.theme, root);
  if (root.dataset) {
    root.dataset.ocSurface = ctx.surface;
    root.dataset.ocTheme = ctx.theme.mode;
  }
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/style.js
var OC_ALIAS = {
  "surface-background": "bg",
  "surface-elevated": "elevated",
  "surface-elevated-foreground": "elevated-fg",
  "surface-foreground": "fg",
  "surface-muted-foreground": "muted",
  "surface-muted": "muted-surface",
  "surface-subtle": "subtle",
  "interactive-border": "border",
  "interactive-hover": "hover",
  "interactive-active": "active",
  "interactive-selection": "selection",
  "interactive-selection-foreground": "selection-fg",
  "interactive-focus-ring": "focus",
  primary: "primary",
  "primary-foreground": "primary-fg",
  "primary-text": "primary-text",
  "success-text": "success-text",
  "warning-text": "warning-text",
  "error-text": "error-text",
  "info-text": "info-text",
  "status-success": "success",
  "status-warning": "warning",
  "status-error": "error",
  "status-info": "info",
  "font-sans": "font",
  "font-mono": "mono",
  radius: "radius"
};
var v = (name, fallback) => `var(--${name}, var(--oc-${OC_ALIAS[name]}, ${fallback}))`;
var bg = v("surface-background", "transparent");
var elevated = v("surface-elevated", "transparent");
var elevatedFg = v("surface-elevated-foreground", "inherit");
var fg = v("surface-foreground", "inherit");
var muted = v("surface-muted-foreground", "gray");
var secondary = v("surface-muted", "transparent");
var border = v("interactive-border", "currentColor");
var hover = v("interactive-hover", "transparent");
var active = v("interactive-active", "transparent");
var selection = v("interactive-selection", "transparent");
var selectionFg = v("interactive-selection-foreground", "inherit");
var primary = v("primary", "currentColor");
var primaryText = v("primary-text", "inherit");
var errorText = v("error-text", "inherit");
var font = v("font-sans", "inherit");
var mono = v("font-mono", "monospace");
var radius = v("radius", "9px");
var controlRadius = `calc(${radius} - 2px)`;
var smallRadius = `calc(${radius} - 4px)`;
var mix = (color, pct, base = "transparent") => `color-mix(in srgb, ${color} ${pct}%, ${base})`;
var focusFill = `background-image: linear-gradient(${hover}, ${hover});`;
var field = (edge, width = "0.5px") => `box-shadow: inset 0 0 0 ${width} ${edge}, var(--oc-sdk-field-lift);`;
var raised = "border-color: var(--oc-sdk-edge); box-shadow: var(--oc-sdk-raised-lift);";
var litButton = "box-shadow: var(--oc-sdk-lit);";
var darkLift = `inset 0 0.5px 0 0 ${mix(fg, 8)}, 0 1px 2px 0 rgb(0 0 0 / 0.4)`;
var THEME_VARS = `
:root {
  --oc-sdk-edge: ${mix(fg, 16)};
  --oc-sdk-field-bg: ${elevated};
  --oc-sdk-raised-bg: ${bg};
  --oc-sdk-field-lift: inset 0 1px 2px 0 rgb(0 0 0 / 0.04);
  --oc-sdk-raised-lift: 0 1px 1.5px 0 rgb(0 0 0 / 0.08);
  --oc-sdk-lit: inset 0 1px 0 0 rgb(255 255 255 / 0.2), 0 1px 1.5px 0 rgb(0 0 0 / 0.1);
  --oc-sdk-float-edge: rgb(0 0 0 / 0.14);
  --oc-sdk-float: inset 0 1px 0 0 rgb(255 255 255 / 0.7), 0 1px 2px -0.5px rgb(0 0 0 / 0.06), 0 4px 8px -2px rgb(0 0 0 / 0.08), 0 12px 20px -4px rgb(0 0 0 / 0.06);
}
:root[data-oc-theme="dark"] {
  --oc-sdk-edge: ${mix(fg, 14)};
  --oc-sdk-field-bg: ${mix(bg, 50, elevated)};
  --oc-sdk-raised-bg: ${elevated};
  --oc-sdk-field-lift: ${darkLift};
  --oc-sdk-raised-lift: ${darkLift};
  --oc-sdk-lit: ${darkLift};
  --oc-sdk-float-edge: rgb(0 0 0 / 0.55);
  --oc-sdk-float: inset 0 1px 0 0 rgb(255 255 255 / 0.04), inset 0 0 0 0.5px rgb(255 255 255 / 0.08), 0 8px 16px 0 rgb(0 0 0 / 0.25), 0 4px 8px 0 rgb(0 0 0 / 0.25);
}`;
var tone = (name) => {
  const color = v(`status-${name}`, "currentColor");
  return `
.oc-sdk[data-tone="${name}"], .oc-sdk [data-tone="${name}"] { --oc-sdk-tone: ${color}; --oc-sdk-tone-text: ${v(`${name}-text`, "inherit")}; }`;
};
var len = (px) => `calc(${px}rem / 14)`;
var UI_SIZE_CSS = `
.oc-sdk { box-sizing: border-box; font-size: 0.875rem; line-height: 1.45; }
.oc-sdk *, .oc-sdk *::before, .oc-sdk *::after { box-sizing: border-box; }
/* :where() keeps the reset at zero specificity so every primitive class below overrides it. */
:where(.oc-sdk) :where(button, input, textarea), :where(button.oc-sdk, input.oc-sdk, textarea.oc-sdk) { font: inherit; color: inherit; margin: 0; }
:where(.oc-sdk) :where(button), :where(button.oc-sdk) { cursor: pointer; background: none; border: 0; padding: 0; }
.oc-sdk button:disabled, button.oc-sdk:disabled, .oc-sdk[aria-disabled="true"], .oc-sdk [aria-disabled="true"] { opacity: .5; pointer-events: none; }

.oc-sdk-btn { display: inline-flex; align-items: center; justify-content: center; gap: ${len(8)}; height: ${len(32)}; padding: 0 ${len(12)}; border: 1px solid transparent; font-size: 0.875rem; font-weight: 500; line-height: 1; white-space: nowrap; }
.oc-sdk-btn[data-size="sm"] { gap: ${len(6)}; height: ${len(28)}; padding: 0 ${len(10)}; font-size: 0.8125rem; }
.oc-sdk-btn[data-size="xs"] { gap: ${len(4)}; height: ${len(24)}; padding: 0 ${len(8)}; font-size: 0.75rem; }
.oc-sdk-btn[data-loading="true"] { opacity: .5; pointer-events: none; }
.oc-sdk-btn > .oc-sdk-spinner-ring { width: ${len(14)}; height: ${len(14)}; }

.oc-sdk-field { display: flex; flex-direction: column; gap: ${len(4)}; min-width: 0; }
.oc-sdk-field-label { font-size: 0.8125rem; font-weight: 500; }
.oc-sdk-field-note { font-size: 0.75rem; }
.oc-sdk-input { display: block; width: 100%; min-width: 0; height: ${len(32)}; padding: 0 ${len(10)}; border: 0; font-size: 0.875rem; line-height: 1.45; appearance: none; }
textarea.oc-sdk-input { height: auto; padding: ${len(8)} ${len(10)}; resize: vertical; }

.oc-sdk-search { position: relative; min-width: 0; }
.oc-sdk-search .oc-sdk-input { padding-left: ${len(34)}; padding-right: ${len(34)}; }
.oc-sdk-search-icon { position: absolute; left: ${len(11)}; top: 50%; transform: translateY(-50%); pointer-events: none; }
.oc-sdk-search-clear { position: absolute; right: ${len(6)}; top: 50%; transform: translateY(-50%); display: none; align-items: center; justify-content: center; width: ${len(24)}; height: ${len(24)}; }
.oc-sdk-search[data-active="true"] .oc-sdk-search-clear { display: inline-flex; }

.oc-sdk-select { position: relative; display: flex; flex-direction: column; gap: ${len(4)}; min-width: 0; }
.oc-sdk-trigger { display: inline-flex; align-items: center; gap: ${len(6)}; align-self: flex-start; width: auto; max-width: 100%; min-width: 0; height: ${len(28)}; padding: 0 ${len(10)}; border: 1px solid transparent; font-size: 0.8125rem; text-align: left; }
.oc-sdk-trigger-value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-trigger-chevron { flex: 0 0 auto; }
.oc-sdk-popup { position: fixed; z-index: 50; display: flex; flex-direction: column; gap: ${len(2)}; min-width: ${len(160)}; max-width: calc(100vw - ${len(16)}); max-height: min(${len(320)}, calc(100vh - ${len(16)})); overflow: auto; padding: ${len(4)}; border: 1px solid transparent; }
.oc-sdk-popup-search { flex: 0 0 auto; padding: ${len(2)} ${len(2)} ${len(4)}; }
.oc-sdk-popup-search .oc-sdk-input { height: ${len(28)}; font-size: 0.8125rem; }
.oc-sdk-option { display: flex; align-items: center; gap: ${len(8)}; width: 100%; padding: ${len(6)} ${len(8)}; font-size: 0.8125rem; text-align: left; }
.oc-sdk-option-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-option-hint { flex: 0 0 auto; font-size: 0.75rem; }
.oc-sdk-option-check { flex: 0 0 auto; display: inline-flex; width: ${len(14)}; visibility: hidden; }
.oc-sdk-option[aria-selected="true"] > .oc-sdk-option-check { visibility: visible; }
.oc-sdk-popup-empty { padding: ${len(8)}; font-size: 0.8125rem; }

.oc-sdk-check { display: inline-flex; align-items: flex-start; gap: ${len(8)}; width: 100%; text-align: left; }
.oc-sdk-check-box { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; width: ${len(14)}; height: ${len(14)}; margin-top: ${len(3)}; border: 1px solid transparent; }
.oc-sdk-check-box > svg { display: none; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-box > svg { display: block; }
.oc-sdk-check-thumb { flex: 0 0 auto; position: relative; width: ${len(36)}; height: ${len(20)}; --oc-sdk-thumb-travel: ${len(16)}; }
.oc-sdk-check-thumb::after { content: ""; position: absolute; top: ${len(2)}; left: ${len(2)}; width: ${len(16)}; height: ${len(16)}; }
.oc-sdk-check-text { display: flex; flex-direction: column; min-width: 0; }
.oc-sdk-check-label { font-size: 0.875rem; }
.oc-sdk-check-desc { font-size: 0.75rem; }

.oc-sdk-tabs { display: inline-flex; gap: ${len(2)}; padding: ${len(2)}; max-width: 100%; overflow: auto; }
.oc-sdk-tab { display: inline-flex; align-items: center; gap: ${len(6)}; height: ${len(28)}; padding: 0 ${len(10)}; border: 1px solid transparent; font-size: 0.8125rem; font-weight: 500; white-space: nowrap; }
.oc-sdk-tab-count { font-size: 0.75rem; font-variant-numeric: tabular-nums; }

.oc-sdk-badge { display: inline-flex; align-items: center; padding: ${len(1)} ${len(6)}; font-size: ${len(11)}; font-weight: 500; line-height: ${len(16)}; white-space: nowrap; }

.oc-sdk-list { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.oc-sdk-row { display: flex; align-items: center; gap: ${len(8)}; width: 100%; padding: ${len(6)} ${len(8)}; text-align: left; }
.oc-sdk-row-lead { flex: 0 0 auto; width: ${len(64)}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; }
.oc-sdk-row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.oc-sdk-row-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-row-sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; }
.oc-sdk-row-meta { flex: 0 0 auto; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.oc-sdk-list-empty { padding: ${len(16)} ${len(8)}; text-align: center; font-size: 0.8125rem; }

.oc-sdk-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${len(4)}; padding: ${len(40)} ${len(16)}; text-align: center; }
.oc-sdk-empty-title { margin: 0; font-size: 0.8125rem; font-weight: 600; }
.oc-sdk-empty-body { margin: 0; max-width: 32rem; font-size: 0.8125rem; }
.oc-sdk-empty-action { margin-top: ${len(12)}; }

@keyframes oc-sdk-spin { to { transform: rotate(360deg); } }
.oc-sdk-spinner { display: inline-flex; align-items: center; gap: ${len(8)}; font-size: 0.8125rem; }
.oc-sdk-spinner-ring { width: ${len(16)}; height: ${len(16)}; border: 2px solid transparent; animation: oc-sdk-spin .8s linear infinite; }
.oc-sdk-spinner[data-size="sm"] .oc-sdk-spinner-ring { width: ${len(12)}; height: ${len(12)}; }

.oc-sdk-banner { display: flex; align-items: flex-start; gap: ${len(12)}; padding: ${len(8)} ${len(12)}; border: 1px solid transparent; }
.oc-sdk-banner-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: ${len(2)}; }
.oc-sdk-banner-title { font-size: 0.8125rem; font-weight: 500; }
.oc-sdk-banner-body { font-size: 0.8125rem; }
.oc-sdk-banner-action { flex: 0 0 auto; }

.oc-sdk-separator { display: flex; align-items: center; gap: ${len(8)}; width: 100%; margin: ${len(8)} 0; font-size: 0.75rem; }
.oc-sdk-separator::before, .oc-sdk-separator::after { content: ""; flex: 1 1 auto; height: 1px; }
.oc-sdk-separator[data-labeled="false"]::after { display: none; }
.oc-sdk-popup > .oc-sdk-separator { margin: ${len(4)} 0; }

.oc-sdk-progress { display: flex; flex-direction: column; gap: ${len(4)}; min-width: 0; }
.oc-sdk-progress-label { display: flex; justify-content: space-between; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.oc-sdk-progress-track { height: ${len(6)}; overflow: hidden; }
.oc-sdk-progress-fill { height: 100%; transform-origin: left; transition: transform 200ms ease-out; }
.oc-sdk-progress-value { display: inline-flex; align-items: center; gap: ${len(2)}; }
.oc-sdk-progress[data-done="true"] .oc-sdk-progress-value { font-weight: 600; }

.oc-sdk-menu { position: relative; display: inline-flex; }

.oc-sdk-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.oc-sdk-text img { display: block; max-width: 100%; margin: ${len(8)} 0; }

/* Under a finger the controls reach the app's touch sizes: rows and options 44px like its sheets, every other
   control at least 36px. Inputs keep 16px text, below which iOS zooms the page on focus. */
@media (pointer: coarse) {
  .oc-sdk-btn, .oc-sdk-input { height: ${len(40)}; }
  .oc-sdk-btn[data-size="sm"], .oc-sdk-btn[data-size="xs"], .oc-sdk-trigger, .oc-sdk-tab, .oc-sdk-popup-search .oc-sdk-input { height: ${len(36)}; }
  .oc-sdk-input, .oc-sdk-popup-search .oc-sdk-input { font-size: max(16px, 0.875rem); }
  .oc-sdk-search-clear { width: ${len(36)}; height: ${len(36)}; right: 0; }
  .oc-sdk-row, .oc-sdk-option { min-height: ${len(44)}; }
  .oc-sdk-check { min-height: ${len(36)}; padding: ${len(8)} 0; }
}
`;
var GUEST_UI_LOOK_CSS = `${THEME_VARS}
.oc-sdk { color: ${fg}; font-family: ${font}; }
.oc-sdk :focus-visible, .oc-sdk:focus-visible { outline: none; }
.oc-sdk :where(button, a[href], [role="button"], [role="tab"], [role="option"]):focus-visible, button.oc-sdk:focus-visible { ${focusFill} }
.oc-sdk-mono { font-family: ${mono}; }
.oc-sdk-muted { color: ${muted}; }
${tone("success")}${tone("warning")}${tone("error")}${tone("info")}
.oc-sdk[data-tone="primary"], .oc-sdk [data-tone="primary"] { --oc-sdk-tone: ${primary}; --oc-sdk-tone-text: ${primaryText}; }

.oc-sdk-btn { border-radius: ${controlRadius}; transition: background 150ms ease-out, color 150ms ease-out; }
.oc-sdk-btn[data-size="xs"] { border-radius: ${smallRadius}; }
.oc-sdk-btn[data-variant="default"] { color: ${primaryText}; background: ${mix(primary, 10, bg)}; border-color: ${mix(primary, 12)}; ${litButton} }
.oc-sdk-btn[data-variant="default"]:hover { background: ${mix(primary, 16, bg)}; }
.oc-sdk-btn[data-variant="default"]:active { background: ${mix(primary, 22, bg)}; box-shadow: none; }
.oc-sdk-btn[data-variant="secondary"] { background: ${secondary}; color: var(--oc-fg); }
.oc-sdk-btn[data-variant="secondary"]:hover { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-btn[data-variant="secondary"]:active { background-image: linear-gradient(${active}, ${active}); }
.oc-sdk-btn[data-variant="outline"] { background: var(--oc-sdk-raised-bg); color: ${elevatedFg}; ${raised} }
.oc-sdk-btn[data-variant="outline"]:hover { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-btn[data-variant="outline"]:active { background-image: linear-gradient(${active}, ${active}); box-shadow: none; }
.oc-sdk-btn[data-variant="ghost"] { background: transparent; }
.oc-sdk-btn[data-variant="ghost"]:hover { background: ${hover}; }
.oc-sdk-btn[data-variant="ghost"]:active { background: ${active}; }
.oc-sdk-btn[data-variant="destructive"] { --oc-sdk-tone: ${v("status-error", "red")}; color: ${errorText}; background: ${mix("var(--oc-sdk-tone)", 7, bg)}; border-color: ${mix("var(--oc-sdk-tone)", 12)}; ${litButton} }
.oc-sdk-btn[data-variant="destructive"]:hover { background: ${mix("var(--oc-sdk-tone)", 9, bg)}; }
.oc-sdk-btn[data-variant="destructive"]:active { background: ${mix("var(--oc-sdk-tone)", 11, bg)}; box-shadow: none; }

.oc-sdk-field-note { color: ${muted}; }
.oc-sdk-field[data-invalid="true"] .oc-sdk-field-note { color: ${errorText}; }
.oc-sdk-input { border-radius: ${controlRadius}; background: var(--oc-sdk-field-bg); color: ${elevatedFg}; ${field("var(--oc-sdk-edge)")} transition: background 150ms ease-out; }
.oc-sdk-input::placeholder { color: ${muted}; }
.oc-sdk-input:hover:not(:focus) { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-input:focus, .oc-sdk-input:focus-visible { ${field(mix(fg, 26), "1px")} }
.oc-sdk-field[data-invalid="true"] .oc-sdk-input, .oc-sdk-field[data-invalid="true"] .oc-sdk-input:focus { ${field(v("status-error", "red"), "1px")} }
.oc-sdk-input[data-mono="true"] { font-family: ${mono}; }

.oc-sdk-search-icon { color: ${muted}; }
.oc-sdk-search[data-active="true"] .oc-sdk-search-icon { color: ${primary}; }
.oc-sdk-search-clear { border-radius: ${smallRadius}; color: ${muted}; }
.oc-sdk-search-clear:hover { background: ${hover}; color: ${fg}; }

.oc-sdk-trigger { border-radius: ${controlRadius}; background: var(--oc-sdk-raised-bg); color: ${elevatedFg}; ${raised} transition: background 150ms ease-out; }
.oc-sdk-trigger:hover { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-trigger[aria-expanded="true"] { background-image: linear-gradient(${active}, ${active}); }
.oc-sdk-trigger-value[data-empty="true"] { color: ${muted}; }
.oc-sdk-trigger-chevron { color: ${muted}; }
/* The app's floating level: the glass edge (a hairline ring and a lit top line, dark outside and light inside in dark themes) over soft shadows. The outer ring is the border, over the page like the app's. */
.oc-sdk-popup { --surface-foreground: ${elevatedFg}; border-color: var(--oc-sdk-float-edge); border-radius: 12px; background: ${elevated}; background-clip: padding-box; color: ${elevatedFg}; box-shadow: var(--oc-sdk-float); }
.oc-sdk-option { border-radius: 8px; }
.oc-sdk-option[data-active="true"] { background: ${hover}; }
/* A selected option shows a check mark in the text colour, like the app's own pickers. Options without the mark come
   from bundles built before it existed and keep the selection fill as their only sign of the choice. */
.oc-sdk-option[aria-selected="true"]:not([data-mark]) { background: ${selection}; color: ${selectionFg}; }
.oc-sdk-option-check { color: ${fg}; }
.oc-sdk-option[data-destructive="true"] { color: ${errorText}; }
.oc-sdk-option[data-destructive="true"][data-active="true"] { background: ${mix(v("status-error", "red"), 10)}; }
.oc-sdk-option-hint { color: ${muted}; }
.oc-sdk-popup-empty { color: ${muted}; }

/* Checked stays neutral: the mark carries the state, and the primary colour stays with primary actions. */
.oc-sdk-check-box { border-color: ${border}; border-radius: 4px; color: ${fg}; transition: border-color 150ms ease-out; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-box { border-color: ${mix(fg, 60, border)}; }
.oc-sdk-check-thumb { border-radius: 9999px; background: ${border}; transition: background 150ms ease-out; }
.oc-sdk-check-thumb::after { border-radius: 9999px; background: ${bg}; transition: transform 150ms ease-out; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-thumb { background: ${primary}; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-thumb::after { transform: translateX(var(--oc-sdk-thumb-travel, 16px)); }
.oc-sdk-check:focus-visible { box-shadow: none; }
.oc-sdk-check:focus-visible .oc-sdk-check-box, .oc-sdk-check:focus-visible .oc-sdk-check-thumb { ${focusFill} }
.oc-sdk-check-desc { color: ${muted}; }

.oc-sdk-tabs { border-radius: 10px; }
.oc-sdk-tabs[data-track="true"] { background: ${mix(fg, 4)}; box-shadow: inset 0 1px 2px 0 rgb(0 0 0 / 0.16); }
.oc-sdk-tab { border-radius: 8px; color: ${muted}; transition: color 150ms ease-out, background 150ms ease-out; }
.oc-sdk-tab:hover { color: ${fg}; }
.oc-sdk-tab[aria-selected="true"] { color: ${selectionFg}; background: ${selection}; border-color: ${border}; }
.oc-sdk-tabs[data-track="true"] .oc-sdk-tab[aria-selected="true"] { color: ${elevatedFg}; background: var(--oc-sdk-raised-bg); ${raised} }
.oc-sdk-tab-count { color: ${muted}; }

/* The app's neutral badge: a step of the text colour, the same in every theme. */
.oc-sdk-badge { border-radius: 9999px; background: ${mix(fg, 6)}; color: ${muted}; }
.oc-sdk-badge[data-tone] { color: var(--oc-sdk-tone-text, var(--oc-sdk-tone)); background: ${mix("var(--oc-sdk-tone)", 15)}; }

.oc-sdk-row { border-radius: 6px; transition: background 120ms ease-out; }
.oc-sdk-row:hover, .oc-sdk-row[data-active="true"] { background: ${hover}; }
.oc-sdk-row[aria-selected="true"] { background: ${selection}; color: ${selectionFg}; }
.oc-sdk-row-lead { font-family: ${mono}; color: ${muted}; }
.oc-sdk-row-sub { color: ${muted}; }
.oc-sdk-row-meta { color: ${muted}; }
.oc-sdk-row[aria-selected="true"] .oc-sdk-row-lead, .oc-sdk-row[aria-selected="true"] .oc-sdk-row-sub, .oc-sdk-row[aria-selected="true"] .oc-sdk-row-meta { color: inherit; opacity: .75; }
.oc-sdk-list-empty { color: ${muted}; }

.oc-sdk-empty-body { color: ${muted}; }

.oc-sdk-spinner { color: ${muted}; }
.oc-sdk-spinner-ring { border-color: ${border}; border-top-color: ${primary}; border-radius: 9999px; }

/* Set apart by its tint alone, like the app's banners. */
.oc-sdk-banner { border-color: transparent; border-radius: 8px; background: ${mix("var(--oc-sdk-tone)", 10)}; }
.oc-sdk-banner-title { color: var(--oc-sdk-tone-text, var(--oc-sdk-tone)); }
.oc-sdk-banner-body { color: ${muted}; }

.oc-sdk-separator { color: ${muted}; }
.oc-sdk-separator::before, .oc-sdk-separator::after { background: ${mix(border, 40)}; }

.oc-sdk-progress-label { color: ${muted}; }
/* The app's progress: a groove a step of the text colour, green once done. Older bundles mark done only through aria-valuenow. */
.oc-sdk-progress-track { border-radius: 9999px; background: ${mix(fg, 6)}; }
.oc-sdk-progress-fill { border-radius: 9999px; background: var(--oc-sdk-tone, ${primary}); }
.oc-sdk-progress-track[aria-valuenow="100"] > .oc-sdk-progress-fill:not([data-tone]) { background: ${v("status-success", "currentColor")}; }
.oc-sdk-progress[data-done="true"] .oc-sdk-progress-value { color: ${v("success-text", "inherit")}; }

.oc-sdk-text a { color: ${primaryText}; text-decoration: underline; text-underline-offset: 2px; }
.oc-sdk-text img { border-radius: 8px; border: 1px solid ${mix(border, 60)}; }
`;
var UI_CSS = `
${GUEST_SCROLLBAR_CSS}
${UI_SIZE_CSS}
${GUEST_UI_LOOK_CSS}`;
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/dom.js
var STYLE_ID = "oc-sdk-ui-style";
var clearNode = (node) => {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
};
var ensureStyle = (css) => {
  const existing = document.getElementById(STYLE_ID);
  if (existing instanceof HTMLStyleElement) {
    if (existing.textContent !== css) {
      existing.textContent = css;
    }
    return;
  }
  installGuestScrollbarActivity(document);
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = css;
  document.head.appendChild(style);
};
var el = (tag, className) => {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  return node;
};
var button = (className) => {
  const node = el("button", className);
  node.type = "button";
  return node;
};
var setText = (node, text) => {
  const next = text ?? "";
  if (node.textContent !== next) {
    node.textContent = next;
  }
};
var setAttr = (node, name, value) => {
  if (value === undefined || value === null || value === "") {
    node.removeAttribute(name);
  } else if (node.getAttribute(name) !== value) {
    node.setAttribute(name, value);
  }
};
var onOutsideClick = (node, handler) => {
  const listener = (event) => {
    if (event.target instanceof Node && node.contains(event.target)) {
      return;
    }
    handler();
  };
  document.addEventListener("pointerdown", listener, true);
  return () => {
    document.removeEventListener("pointerdown", listener, true);
  };
};

// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/button.js
var ring = () => {
  const spinner = document.createElement("span");
  spinner.className = "oc-sdk-spinner-ring";
  spinner.setAttribute("aria-hidden", "true");
  return spinner;
};
var mountButton = (root, initial) => {
  ensureStyle(UI_CSS);
  let props = initial;
  const node = button("oc-sdk oc-sdk-btn");
  const spinner = ring();
  const label = document.createElement("span");
  node.append(label);
  root.append(node);
  const paint = () => {
    node.dataset.variant = props.variant ?? "default";
    node.dataset.size = props.size ?? "default";
    node.disabled = Boolean(props.disabled) || Boolean(props.loading);
    node.dataset.loading = props.loading ? "true" : "false";
    node.setAttribute("aria-busy", props.loading ? "true" : "false");
    if (props.loading && spinner.parentNode !== node) {
      node.prepend(spinner);
    } else if (!props.loading && spinner.parentNode === node) {
      spinner.remove();
    }
    setText(label, props.label);
  };
  const onClick = () => {
    if (props.disabled || props.loading) {
      return;
    }
    props.onClick();
  };
  node.addEventListener("click", onClick);
  paint();
  return {
    update: (next) => {
      props = { ...props, ...next };
      paint();
    },
    dispose: () => {
      node.removeEventListener("click", onClick);
      node.remove();
    }
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/field.js
var mountTextField = (root, initial) => {
  ensureStyle(UI_CSS);
  let props = initial;
  const field = el("label", "oc-sdk oc-sdk-field");
  const caption = el("span", "oc-sdk-field-label");
  const input = props.multiline ? el("textarea", "oc-sdk-input") : el("input", "oc-sdk-input");
  const note = el("span", "oc-sdk-field-note");
  field.append(caption, input, note);
  root.append(field);
  const paint = () => {
    setText(caption, props.label);
    caption.hidden = !props.label;
    if (input instanceof HTMLInputElement) {
      input.type = props.password ? "password" : "text";
    } else {
      input.rows = props.rows ?? 3;
    }
    if (input.value !== props.value) {
      input.value = props.value;
    }
    input.disabled = Boolean(props.disabled);
    setAttr(input, "placeholder", props.placeholder);
    input.dataset.mono = props.mono ? "true" : "false";
    const invalid = Boolean(props.error);
    field.dataset.invalid = invalid ? "true" : "false";
    input.setAttribute("aria-invalid", invalid ? "true" : "false");
    const text = props.error ?? props.helper ?? "";
    setText(note, text);
    note.hidden = text === "";
  };
  const onInput = () => {
    props.onChange(input.value);
  };
  input.addEventListener("input", onInput);
  paint();
  return {
    update: (next) => {
      props = { ...props, ...next };
      paint();
    },
    dispose: () => {
      input.removeEventListener("input", onInput);
      field.remove();
    }
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/icons.js
var SVG_NS = "http://www.w3.org/2000/svg";
var ICON_PATH = {
  search: "M18.031 16.617l4.283 4.282-1.415 1.415-4.282-4.283A8.96 8.96 0 0 1 11 20c-4.968 0-9-4.032-9-9s4.032-9 9-9 9 4.032 9 9a8.96 8.96 0 0 1-1.969 5.617zm-2.006-.742A6.977 6.977 0 0 0 18 11c0-3.868-3.133-7-7-7-3.868 0-7 3.132-7 7 0 3.867 3.132 7 7 7a6.977 6.977 0 0 0 4.875-1.975l.15-.15z",
  chevron: "M12 13.172l4.95-4.95 1.414 1.414L12 16 5.636 9.636 7.05 8.222z",
  check: "M10 15.172l9.192-9.193 1.415 1.414L10 18l-6.364-6.364 1.414-1.414z",
  close: "M12 10.586l4.95-4.95 1.414 1.414-4.95 4.95 4.95 4.95-1.414 1.414-4.95-4.95-4.95 4.95-1.414-1.414 4.95-4.95-4.95-4.95L7.05 5.636z"
};
var icon = (name, size, className) => {
  const node = document.createElementNS(SVG_NS, "svg");
  node.setAttribute("viewBox", "0 0 24 24");
  node.setAttribute("width", String(size));
  node.setAttribute("height", String(size));
  node.style.width = len(size);
  node.style.height = len(size);
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("fill", "currentColor");
  if (className) {
    node.setAttribute("class", className);
  }
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", ICON_PATH[name]);
  node.append(path);
  return node;
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/navigation.js
var navigationKey = (event, axis = "vertical") => {
  const [next, previous] = axis === "vertical" ? ["ArrowDown", "ArrowUp"] : ["ArrowRight", "ArrowLeft"];
  if (event.key === next || event.ctrlKey && event.key.toLowerCase() === "n")
    return "next";
  if (event.key === previous || event.ctrlKey && event.key.toLowerCase() === "p")
    return "previous";
  if (event.key === "Home")
    return "first";
  if (event.key === "End")
    return "last";
  return null;
};
var moveListSelection = (items, currentId, key) => {
  const enabled = items.filter((item) => !item.disabled);
  if (enabled.length === 0) {
    return null;
  }
  const first = enabled[0];
  const last = enabled[enabled.length - 1];
  if (key === "first" || !first || !last) {
    return first?.id ?? null;
  }
  if (key === "last") {
    return last.id;
  }
  const index = enabled.findIndex((item) => item.id === currentId);
  if (index === -1) {
    return key === "next" ? first.id : last.id;
  }
  const target = enabled[Math.min(enabled.length - 1, Math.max(0, index + (key === "next" ? 1 : -1)))];
  return target?.id ?? null;
};

// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/option.js
var optionId = (uid, id) => `${uid}-${id ?? ""}`;
var createOption = (uid, role, spec, on) => {
  const node = button("oc-sdk-option");
  node.id = optionId(uid, spec.id);
  node.setAttribute("role", role);
  node.tabIndex = -1;
  node.disabled = Boolean(spec.disabled);
  if (role === "option") {
    node.setAttribute("aria-selected", spec.selected ? "true" : "false");
  }
  node.dataset.destructive = spec.destructive ? "true" : "false";
  const label = el("span", "oc-sdk-option-label");
  label.textContent = spec.label;
  node.append(label);
  if (spec.hint) {
    const hint = el("span", "oc-sdk-option-hint");
    hint.textContent = spec.hint;
    node.append(hint);
  }
  if (role === "option") {
    node.dataset.mark = "check";
    const check = el("span", "oc-sdk-option-check");
    check.append(icon("check", 14));
    node.append(check);
  }
  node.addEventListener("pointerenter", on.hover);
  node.addEventListener("click", on.pick);
  return node;
};
var highlightOption = (container, focusOwner, uid, id) => {
  const target = optionId(uid, id);
  for (const child of Array.from(container.children)) {
    if (child instanceof HTMLElement && child.classList.contains("oc-sdk-option")) {
      child.dataset.active = child.id === target ? "true" : "false";
    }
  }
  setAttr(focusOwner, "aria-activedescendant", id ? target : null);
  container.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
};

// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/popup.js
var placePopup = (popup, trigger) => {
  const rect = trigger.getBoundingClientRect();
  popup.style.minWidth = `${Math.round(rect.width)}px`;
  popup.style.left = `${Math.round(rect.left)}px`;
  popup.style.top = `${Math.round(rect.bottom + 4)}px`;
  const height = popup.offsetHeight;
  const roomBelow = window.innerHeight - rect.bottom - 8;
  if (height > roomBelow && rect.top - 8 > roomBelow) {
    popup.style.top = `${Math.max(8, Math.round(rect.top - 4 - height))}px`;
  }
  const overflow = rect.left + popup.offsetWidth - window.innerWidth + 8;
  if (overflow > 0) {
    popup.style.left = `${Math.max(8, Math.round(rect.left - overflow))}px`;
  }
};
var openPopup = (host, trigger, popup, close) => {
  host.append(popup);
  placePopup(popup, trigger);
  const stopOutside = onOutsideClick(host, close);
  const onResize = () => {
    close();
  };
  const onScroll = (event) => {
    if (event.target instanceof Node && popup.contains(event.target)) {
      return;
    }
    close();
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("scroll", onScroll, true);
  return () => {
    stopOutside();
    window.removeEventListener("resize", onResize);
    window.removeEventListener("scroll", onScroll, true);
    popup.remove();
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/checkbox.js
var mountToggle = (root, initial, role) => {
  ensureStyle(UI_CSS);
  let props = initial;
  const node = button("oc-sdk oc-sdk-check");
  node.setAttribute("role", role);
  const control = el("span", role === "switch" ? "oc-sdk-check-thumb" : "oc-sdk-check-box");
  if (role === "checkbox") {
    control.append(icon("check", 12));
  }
  const text = el("span", "oc-sdk-check-text");
  const label = el("span", "oc-sdk-check-label");
  const description = el("span", "oc-sdk-check-desc");
  text.append(label, description);
  node.append(control, text);
  root.append(node);
  const paint = () => {
    node.setAttribute("aria-checked", props.checked ? "true" : "false");
    node.disabled = Boolean(props.disabled);
    setText(label, props.label);
    setText(description, props.description);
    description.hidden = !props.description;
  };
  const onClick = () => {
    if (!props.disabled) {
      props.onChange(!props.checked);
    }
  };
  node.addEventListener("click", onClick);
  paint();
  return {
    update: (next) => {
      props = { ...props, ...next };
      paint();
    },
    dispose: () => {
      node.removeEventListener("click", onClick);
      node.remove();
    }
  };
};
var mountCheckbox = (root, initial) => mountToggle(root, initial, "checkbox");
var mountSwitch = (root, initial) => mountToggle(root, initial, "switch");
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/badge.js
var applyTone = (node, tone) => {
  setAttr(node, "data-tone", tone && tone !== "neutral" ? tone : null);
};
var mountBadge = (root, initial) => {
  ensureStyle(UI_CSS);
  let props = initial;
  const node = el("span", "oc-sdk oc-sdk-badge");
  root.append(node);
  const paint = () => {
    setText(node, props.label);
    applyTone(node, props.tone);
  };
  paint();
  return {
    update: (next) => {
      props = { ...props, ...next };
      paint();
    },
    dispose: () => {
      node.remove();
    }
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/empty.js
var mountEmpty = (root, initial) => {
  ensureStyle(UI_CSS);
  let props = initial;
  const shell = el("div", "oc-sdk oc-sdk-empty");
  const title = el("h2", "oc-sdk-empty-title");
  const body = el("p", "oc-sdk-empty-body");
  const slot = el("div", "oc-sdk-empty-action");
  shell.append(title, body, slot);
  root.append(shell);
  let action = null;
  const paint = () => {
    setText(title, props.title);
    setText(body, props.body);
    body.hidden = !props.body;
    slot.hidden = !props.action;
    if (!props.action) {
      action?.dispose();
      action = null;
      return;
    }
    const next = { label: props.action.label, onClick: props.action.onClick };
    if (action) {
      action.update(next);
    } else {
      action = mountButton(slot, { ...next, variant: "outline", size: "sm" });
    }
  };
  paint();
  return {
    update: (next) => {
      props = { ...props, ...next };
      paint();
    },
    dispose: () => {
      action?.dispose();
      action = null;
      shell.remove();
    }
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/spinner.js
var mountSpinner = (root, initial = {}) => {
  ensureStyle(UI_CSS);
  let props = initial;
  const node = el("span", "oc-sdk oc-sdk-spinner");
  node.setAttribute("role", "status");
  const ring = el("span", "oc-sdk-spinner-ring");
  ring.setAttribute("aria-hidden", "true");
  const label = el("span");
  node.append(ring, label);
  root.append(node);
  const paint = () => {
    node.dataset.size = props.size ?? "default";
    setText(label, props.label);
    label.hidden = !props.label;
    node.setAttribute("aria-label", props.label ?? "Loading");
  };
  paint();
  return {
    update: (next) => {
      props = { ...props, ...next };
      paint();
    },
    dispose: () => {
      node.remove();
    }
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/banner.js
var mountBanner = (root, initial) => {
  ensureStyle(UI_CSS);
  let props = initial;
  const node = el("div", "oc-sdk oc-sdk-banner");
  const text = el("div", "oc-sdk-banner-text");
  const title = el("div", "oc-sdk-banner-title");
  const body = el("div", "oc-sdk-banner-body");
  const slot = el("div", "oc-sdk-banner-action");
  text.append(title, body);
  node.append(text, slot);
  root.append(node);
  let action = null;
  const paint = () => {
    node.dataset.tone = props.tone;
    node.setAttribute("role", props.tone === "error" || props.tone === "warning" ? "alert" : "status");
    setText(title, props.title);
    setText(body, props.body);
    body.hidden = !props.body;
    slot.hidden = !props.action;
    if (!props.action) {
      action?.dispose();
      action = null;
      return;
    }
    const next = { label: props.action.label, onClick: props.action.onClick };
    if (action) {
      action.update(next);
    } else {
      action = mountButton(slot, { ...next, variant: "outline", size: "xs" });
    }
  };
  paint();
  return {
    update: (next) => {
      props = { ...props, ...next };
      paint();
    },
    dispose: () => {
      action?.dispose();
      action = null;
      node.remove();
    }
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/progress.js
var clampProgress = (value) => Number.isFinite(value) ? Math.min(100, Math.max(0, Math.floor(value))) : 0;
var mountProgress = (root, initial) => {
  ensureStyle(UI_CSS);
  let props = initial;
  const node = el("div", "oc-sdk oc-sdk-progress");
  const caption = el("div", "oc-sdk-progress-label");
  const label = el("span");
  const percent = el("span", "oc-sdk-progress-value");
  const percentText = el("span");
  const doneMark = icon("check", 14);
  percent.append(doneMark, percentText);
  caption.append(label, percent);
  const track = el("div", "oc-sdk-progress-track");
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  const fill = el("div", "oc-sdk-progress-fill");
  track.append(fill);
  node.append(caption, track);
  root.append(node);
  const paint = () => {
    const value = clampProgress(props.value);
    applyTone(fill, props.tone);
    fill.style.transform = `scaleX(${value / 100})`;
    track.setAttribute("aria-valuenow", String(value));
    if (props.label)
      track.setAttribute("aria-label", props.label);
    else
      track.removeAttribute("aria-label");
    setText(label, props.label);
    setText(percentText, `${value}%`);
    const done = value === 100 && (!props.tone || props.tone === "neutral");
    setAttr(node, "data-done", done ? "true" : null);
    doneMark.style.display = done ? "" : "none";
    caption.hidden = !props.label;
  };
  paint();
  return {
    update: (next) => {
      props = { ...props, ...next };
      paint();
    },
    dispose: () => {
      node.remove();
    }
  };
};
// ../../.config/openchamber/extensions/claude-pool/node_modules/@openchamber/sdk/dist/ui/menu.js
var actions = (items) => items.filter((item) => !("separator" in item));
var menuCount = 0;
var mountMenu = (root, initial) => {
  ensureStyle(UI_CSS);
  let props = initial;
  const uid = `oc-sdk-menu-${menuCount += 1}`;
  const wrap = el("div", "oc-sdk oc-sdk-menu");
  root.append(wrap);
  const popup = el("div", "oc-sdk oc-sdk-popup");
  popup.setAttribute("role", "menu");
  popup.tabIndex = -1;
  let closePopup = null;
  let activeId = null;
  const trigger = mountButton(wrap, {
    label: props.label,
    variant: props.variant,
    size: props.size,
    onClick: () => {
      if (closePopup)
        close();
      else
        open();
    }
  });
  const triggerNode = wrap.querySelector("button");
  triggerNode?.setAttribute("aria-haspopup", "menu");
  const setActive = (id) => {
    activeId = id;
    highlightOption(popup, popup, uid, id);
  };
  const paintItems = () => {
    clearNode(popup);
    for (const item of props.items) {
      if ("separator" in item) {
        const line = el("div", "oc-sdk-separator");
        line.dataset.labeled = "false";
        popup.append(line);
        continue;
      }
      popup.append(createOption(uid, "menuitem", item, {
        hover: () => setActive(item.id),
        pick: () => pick(item.id)
      }));
    }
    setActive(actions(props.items).some((item) => item.id === activeId) ? activeId : null);
  };
  const close = () => {
    const dispose = closePopup;
    closePopup = null;
    dispose?.();
    activeId = null;
    triggerNode?.setAttribute("aria-expanded", "false");
  };
  const open = () => {
    if (closePopup || !triggerNode) {
      return;
    }
    paintItems();
    closePopup = openPopup(wrap, triggerNode, popup, close);
    triggerNode.setAttribute("aria-expanded", "true");
    popup.focus();
  };
  const pick = (id) => {
    close();
    triggerNode?.focus();
    props.onSelect(id);
  };
  const onPopupKey = (event) => {
    const step = navigationKey(event);
    if (step) {
      event.preventDefault();
      setActive(moveListSelection(actions(props.items), activeId, step));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (activeId)
        pick(activeId);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
      triggerNode?.focus();
    }
  };
  const onFocusOut = (event) => {
    if (closePopup && !(event.relatedTarget instanceof Node && wrap.contains(event.relatedTarget)))
      close();
  };
  popup.addEventListener("keydown", onPopupKey);
  wrap.addEventListener("focusout", onFocusOut);
  return {
    update: (next) => {
      props = { ...props, ...next };
      trigger.update({ label: props.label, variant: props.variant, size: props.size });
      if (closePopup)
        paintItems();
    },
    dispose: () => {
      close();
      popup.removeEventListener("keydown", onPopupKey);
      wrap.removeEventListener("focusout", onFocusOut);
      trigger.dispose();
      wrap.remove();
    }
  };
};
// ui/shared/api.ts
function errorText2(v) {
  if (typeof v === "string")
    return v;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}
function classifyRequestError(e) {
  const raw = e instanceof Error ? e.message : errorText2(e);
  const code = typeof e?.code === "string" ? e.code : "";
  const has = (...names) => names.some((n) => code === n || raw.includes(n));
  if (has("NO_SERVICE", "NO_INTEGRATION", "DISABLED", "NOT_GRANTED")) {
    return new Error(`The Claude Pool service is not approved or not running. Re-approve the extension in Settings → Extensions. (${raw})`);
  }
  if (has("SERVICE_FAILED", "DISCONNECTED", "HOST_TIMEOUT", "HOST_UNAVAILABLE")) {
    return new Error(`The Claude Pool service stopped; try again. (${raw})`);
  }
  return new Error(raw);
}
async function call(host, method, path, body, query) {
  let res;
  try {
    res = await host.serviceRequest({ method, path, ...query ? { query } : {}, ...body !== undefined ? { body: JSON.stringify(body) } : {} });
  } catch (e) {
    throw classifyRequestError(e);
  }
  let parsed = {};
  try {
    parsed = res.body ? JSON.parse(res.body) : {};
  } catch {
    if (res.status < 400)
      throw new Error("The service sent an unreadable answer.");
  }
  if (res.status >= 400)
    throw new Error(parsed?.error !== undefined ? errorText2(parsed.error) : `HTTP ${res.status}`);
  return parsed;
}
var id = encodeURIComponent;
var api = (host) => ({
  list: () => call(host, "GET", "/api/accounts"),
  candidates: () => call(host, "GET", "/api/import-candidates"),
  import: (configDirs) => call(host, "POST", "/api/import", { configDirs }),
  patch: (accountId, p) => call(host, "PATCH", `/api/accounts/${id(accountId)}`, p),
  reorder: (ids) => call(host, "POST", "/api/accounts/reorder", { ids }),
  remove: (accountId, deleteLogin) => call(host, "DELETE", `/api/accounts/${id(accountId)}`, undefined, deleteLogin ? { deleteLogin: "1" } : undefined),
  ackBackup: () => call(host, "POST", "/api/accounts/ack-backup"),
  loginStart: (p) => call(host, "POST", "/api/login/start", p),
  loginCode: (code) => call(host, "POST", "/api/login/code", { code }),
  loginCancel: () => call(host, "POST", "/api/login/cancel"),
  login: () => call(host, "GET", "/api/login")
});

// ui/shared/format.ts
function duration(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), min = m % 60;
  if (d > 0)
    return `${d}d ${h}h`;
  if (h > 0)
    return `${h}h ${min}m`;
  return `${min}m`;
}
function statusBadge(v, now) {
  if (!v.enabled)
    return { label: "Disabled", tone: "neutral" };
  if (v.state?.needsLogin)
    return { label: "Sign in again", tone: "error" };
  if (v.state?.limitedUntil && v.state.limitedUntil > now)
    return { label: `Limited · ${duration(v.state.limitedUntil - now)}`, tone: "warning" };
  if (v.poolActive)
    return { label: "In use now", tone: "success" };
  if (v.nextChat)
    return { label: "Next for new chats", tone: "neutral" };
  return { label: "Ready", tone: "neutral" };
}
function windowPercent(st, name, now) {
  const w = st?.windows[name];
  if (!w || w.resetsAt !== null && w.resetsAt <= now)
    return 0;
  return w.usedPercent;
}
function shownPercent(used) {
  return used >= 100 ? 100 : Math.min(99, Math.round(used));
}
function resetText(resetsAt, now) {
  return resetsAt === null || resetsAt <= now ? "" : `resets in ${duration(resetsAt - now)}`;
}
function accountKind(v, now) {
  const unavailable = v.state?.needsLogin || v.state?.limitedUntil != null && v.state.limitedUntil > now || v.available === false;
  if (unavailable)
    return { kind: "out", label: "Unavailable" };
  if (v.poolActive)
    return { kind: "use", label: "In use now" };
  return { kind: "ready", label: "Available" };
}

// ui/panel/views.ts
var el2 = (tag, cls = "", text = "") => {
  const n = document.createElement(tag);
  if (cls)
    n.className = cls;
  if (text)
    n.textContent = text;
  return n;
};
function renderBanners(ctx, page) {
  const d = ctx.data;
  if (d && !d.cliFound) {
    mountBanner(page, { tone: "error", title: "Claude Code CLI not found", body: "Install it with `npm install -g @anthropic-ai/claude-code` (or the native installer), make sure `claude` is on PATH, then reopen this panel. Turns fail until it is installed." });
  }
  if (d?.recoveredBackup) {
    mountBanner(page, {
      tone: "warning",
      title: "accounts.json was unreadable",
      body: "It was moved to accounts.json.bak in ~/.claude-pool. Re-add your accounts or restore the file.",
      action: { label: "Dismiss", onClick: () => void ctx.run(async () => {
        await ctx.client.ackBackup();
      }) }
    });
  }
  renderNotices(ctx, page);
}
function renderNotices(ctx, page) {
  for (const n of ctx.notices) {
    mountBanner(page, n);
    if (n.action && n.action.label !== "Dismiss") {
      const row = el2("div", "row");
      mountButton(row, { label: "Dismiss", variant: "ghost", size: "xs", onClick: () => ctx.dismiss(n) });
      page.append(row);
    }
  }
}
function renderList(ctx, page) {
  const data = ctx.data;
  if (!data)
    return;
  const now = Date.now();
  const f = ctx.flows;
  const head = el2("div", "header");
  const titles = el2("div", "grow");
  titles.append(el2("h1", "title", "Claude Pool"), el2("div", "muted summary", poolSummary(data.accounts)));
  head.append(titles);
  mountButton(head, { label: "How it works", variant: "ghost", size: "sm", onClick: () => {
    ctx.screen = { kind: "help" };
    ctx.render();
  } });
  page.append(head);
  const tools = el2("div", "row toolbar");
  mountButton(tools, { label: "Add account", size: "sm", disabled: f.adding !== null, onClick: () => {
    ctx.notices.length = 0;
    f.adding = { name: "" };
    ctx.render();
  } });
  const importBtn = mountButton(tools, { label: "Import", variant: "outline", size: "sm", disabled: f.importing !== null, onClick: () => {
    ctx.run(async () => {
      const { candidates } = await ctx.client.candidates();
      if (candidates.length === 0)
        ctx.notify({ tone: "info", title: "Nothing to import", body: "No other Claude Code logins were found in your home folder." });
      else
        f.importing = { candidates, selected: new Set };
    }, importBtn);
  } });
  tools.append(el2("span", "grow"));
  const refreshBtn = mountButton(tools, { label: "Refresh", variant: "ghost", size: "sm", onClick: () => void ctx.run(async () => {}, refreshBtn) });
  page.append(tools);
  if (f.adding)
    page.append(addRow(ctx));
  if (f.importing)
    page.append(importPanel(ctx));
  if (data.accounts.length === 0 && !f.adding) {
    mountEmpty(page, { title: "No accounts yet", body: "Add a Claude account, or import the ones Claude Code is already signed in to." });
  }
  if (data.accounts.length > 0) {
    const list = el2("div", "accounts");
    data.accounts.forEach((a, i) => list.append(accountCard(ctx, a, i, data.accounts, now)));
    page.append(list);
  }
}
function renderSkeleton(page) {
  const sr = el2("span", "sr-only", "Loading…");
  const head = el2("div", "header");
  head.append(el2("div", "sk sk-title"));
  const list = el2("div", "accounts");
  for (let i = 0;i < 2; i++) {
    const row = el2("div", "acct");
    const top = el2("div", "row");
    top.append(el2("span", "sk sk-dot"), el2("span", "sk sk-line"));
    const usage = el2("div", "usage");
    usage.append(el2("span", "sk sk-bar"), el2("span", "sk sk-bar"));
    row.append(top, usage);
    list.append(row);
  }
  page.append(sr, head, list);
}
function poolSummary(accounts) {
  const enabled = accounts.filter((a) => a.enabled);
  if (accounts.length === 0)
    return "No accounts yet";
  if (enabled.length === 0)
    return "Every account is switched off";
  const available = enabled.filter((a) => a.available !== false && !a.state?.needsLogin);
  const next = enabled.find((a) => a.nextChat);
  const count = `${available.length} of ${enabled.length} account${enabled.length === 1 ? "" : "s"} available`;
  return next ? `${count} · new chats go to ${next.label}` : `${count} · none can take a new chat right now`;
}
function addRow(ctx) {
  const box = el2("div", "acct");
  const adding = ctx.flows.adding;
  const field = mountTextField(box, { label: "Name for the new account (e.g. work, personal)", value: adding.name, error: adding.error, onChange: (v) => {
    adding.name = v;
    adding.error = undefined;
    field.update({ value: v, error: undefined });
  } });
  const row = el2("div", "row");
  const start = mountButton(row, { label: "Start", onClick: () => {
    const label = adding.name.trim();
    if (!label) {
      adding.error = "Enter a name.";
      field.update({ error: adding.error });
      return;
    }
    ctx.run(async () => {
      ctx.flows.adding = null;
      try {
        await ctx.startLogin({ label });
      } catch (e) {
        ctx.flows.adding = adding;
        throw e;
      }
    }, start);
  } });
  mountButton(row, { label: "Cancel", variant: "ghost", onClick: () => {
    ctx.flows.adding = null;
    ctx.render();
  } });
  box.append(row);
  return box;
}
function importPanel(ctx) {
  const box = el2("div", "acct");
  const imp = ctx.flows.importing;
  box.append(el2("div", "", "Claude Code logins found on this computer:"));
  for (const dir of imp.candidates) {
    const cb = mountCheckbox(box, { label: dir, checked: imp.selected.has(dir), onChange: (c) => {
      if (c)
        imp.selected.add(dir);
      else
        imp.selected.delete(dir);
      cb.update({ checked: c });
    } });
  }
  const row = el2("div", "row");
  const go = mountButton(row, { label: "Import selected", onClick: () => {
    const dirs = imp.candidates.filter((d) => imp.selected.has(d));
    if (dirs.length === 0) {
      ctx.notify({ tone: "info", title: "Select at least one login to import." });
      ctx.render();
      return;
    }
    ctx.run(async () => {
      const out = await ctx.client.import(dirs);
      ctx.flows.importing = null;
      if (out.skipped.length)
        ctx.notify({ tone: "warning", title: "Some logins were skipped", body: out.skipped.map((s) => `${s.configDir}: ${s.reason}`).join("; ") });
    }, go);
  } });
  mountButton(row, { label: "Cancel", variant: "ghost", onClick: () => {
    ctx.flows.importing = null;
    ctx.render();
  } });
  box.append(row);
  return box;
}
function accountCard(ctx, a, index, all, now) {
  const kind = a.enabled ? accountKind(a, now).kind : "off";
  const card = el2("div", `acct ${kind}`);
  const f = ctx.flows;
  const top = el2("div", "acct-top");
  const dot = el2("span", `dot ${kind}`);
  dot.setAttribute("aria-hidden", "true");
  const who = el2("div", "who");
  const line = el2("div", "name-line");
  line.append(el2("span", "name", a.label));
  if (a.state?.needsLogin) {
    const b = mountButton(line, { label: "Sign in again", variant: "outline", size: "xs", onClick: () => void ctx.run(() => ctx.startLogin({ accountId: a.id }), b) });
  } else
    mountBadge(line, statusBadge(a, now));
  who.append(line, el2("div", "muted meta", [a.email, a.plan && a.plan.toUpperCase()].filter(Boolean).join(" · ")));
  const ctrl = el2("div", "acct-ctrl");
  mountSwitch(ctrl, { label: "In pool", checked: a.enabled, onChange: (v) => void ctx.run(async () => {
    await ctx.client.patch(a.id, { enabled: v });
  }) });
  const move = (from, to) => {
    const ids = all.map((x) => x.id);
    [ids[from], ids[to]] = [ids[to], ids[from]];
    ctx.run(async () => {
      await ctx.client.reorder(ids);
    });
  };
  mountMenu(ctrl, {
    label: "⋯",
    variant: "ghost",
    size: "xs",
    items: [
      { id: "rename", label: "Rename" },
      { id: "up", label: "Move up", disabled: index === 0 },
      { id: "down", label: "Move down", disabled: index === all.length - 1 },
      { separator: true },
      { id: "remove", label: "Remove", destructive: true }
    ],
    onSelect: (id) => {
      if (id === "rename") {
        f.renaming = { id: a.id, text: a.label };
        f.removing = null;
        ctx.render();
      } else if (id === "up")
        move(index, index - 1);
      else if (id === "down")
        move(index, index + 1);
      else if (id === "remove") {
        f.removing = { id: a.id, deleteLogin: false };
        f.renaming = null;
        ctx.render();
      }
    }
  });
  top.append(dot, who, ctrl);
  card.append(top);
  const usage = el2("div", "usage");
  for (const [key, label] of [["five_hour", "5-hour"], ["seven_day", "Weekly"]]) {
    const pct = windowPercent(a.state, key, now);
    const reset = resetText(a.state?.windows[key]?.resetsAt ?? null, now);
    const cell = el2("div", "win");
    const head = el2("div", "win-head");
    const left = el2("span", "win-label");
    left.append(el2("span", "win-name", label), ...reset ? [el2("span", "muted small", reset)] : []);
    head.append(left, el2("span", "pct", `${shownPercent(pct)}%`));
    cell.append(head);
    mountProgress(cell, { value: pct, ...pct >= 90 ? { tone: "error" } : pct >= 70 ? { tone: "warning" } : {} });
    usage.append(cell);
  }
  card.append(usage);
  if (f.renaming?.id === a.id) {
    card.append(renameRow(ctx, a));
    return card;
  }
  if (f.removing?.id === a.id) {
    card.append(removeRow(ctx, a));
    return card;
  }
  return card;
}
function renameRow(ctx, a) {
  const box = el2("div", "stack");
  const r = ctx.flows.renaming;
  const field = mountTextField(box, { label: "New name", value: r.text, error: r.error, onChange: (v) => {
    r.text = v;
    r.error = undefined;
    field.update({ value: v, error: undefined });
  } });
  const row = el2("div", "row");
  const save = mountButton(row, { label: "Save", size: "sm", onClick: () => {
    const label = r.text.trim();
    if (!label) {
      r.error = "Enter a name.";
      field.update({ error: r.error });
      return;
    }
    ctx.run(async () => {
      try {
        await ctx.client.patch(a.id, { label });
        ctx.flows.renaming = null;
      } catch (e) {
        r.error = e.message;
      }
    }, save, { keepNotices: true });
  } });
  mountButton(row, { label: "Cancel", variant: "ghost", size: "sm", onClick: () => {
    ctx.flows.renaming = null;
    ctx.render();
  } });
  box.append(row);
  return box;
}
function removeRow(ctx, a) {
  const box = el2("div", "stack");
  const r = ctx.flows.removing;
  box.append(el2("strong", "", `Remove ${a.label}?`));
  if (a.canDeleteLogin) {
    const cb = mountCheckbox(box, { label: "Also sign out and delete this account's folder", checked: r.deleteLogin, onChange: (c) => {
      r.deleteLogin = c;
      cb.update({ checked: c });
    } });
  }
  const row = el2("div", "row");
  const go = mountButton(row, { label: "Remove", variant: "destructive", size: "sm", onClick: () => {
    ctx.run(async () => {
      const out = await ctx.client.remove(a.id, a.canDeleteLogin && r.deleteLogin);
      ctx.flows.removing = null;
      if (out.warning)
        ctx.notify({ tone: "info", title: "Removed, with a note", body: out.warning });
    }, go);
  } });
  mountButton(row, { label: "Cancel", variant: "ghost", size: "sm", onClick: () => {
    ctx.flows.removing = null;
    ctx.render();
  } });
  box.append(row);
  return box;
}

// ui/panel/help.ts
var INTRO = "Claude Pool lets OpenChamber use several Claude subscriptions. Pick the Claude Pool provider and it chooses an account for you; pick “Claude · name” and it always uses that one account.";
var FAQ = [
  {
    title: "Choosing an account",
    items: [
      {
        q: "Which account does a new chat start on?",
        a: [
          "An account counts as available when it is switched on (“In pool”), signed in, not at a limit, and below 100% in both its 5-hour and 7-day windows.",
          "Among the available accounts a new chat gets the one with the most room left, counted on its fuller window (5-hour or weekly). A tie goes to the account higher in the list (reorder with Move up / Move down in the account’s ⋯ menu).",
          "The account marked “Next for new chats” is the one a new chat would get right now."
        ]
      },
      {
        q: "When does a running chat move to another account?",
        a: [
          "Never without a reason. A chat stays on its account, which keeps Claude's prompt cache warm and is cheaper, until that account is full or hits a limit.",
          "The check happens when you send a message, not in the middle of an answer that is already streaming."
        ]
      },
      {
        q: "What happens to the conversation when it moves?",
        a: [
          "Its history is copied to the new account, so Claude keeps the context. The first message after a move has a cold cache: Claude reads the whole conversation again, which uses more of the new account's allowance than usual.",
          "If an account refuses a message with a limit before it started answering, the same message is retried on the next account automatically and you will not notice. If the limit hits halfway through an answer, OpenChamber shows a retryable error and its automatic retry lands on the next account."
        ]
      },
      {
        q: "What do the status labels mean?",
        a: [
          "In use now: a conversation used this account in the last 5 minutes (or is streaming an answer).",
          "Next for new chats: where the pool would send a new conversation.",
          "Ready: available, but not the next pick.",
          "Limited · 2h 10m: the account hit its limit and is skipped until then.",
          "Sign in again: its login expired or was revoked. It is skipped until you sign in again.",
          "Disabled: switched off with “In pool”. It is skipped and has no provider in the model picker."
        ]
      }
    ]
  },
  {
    title: "When accounts run out",
    items: [
      {
        q: "What happens when every account is at its limit?",
        a: [
          "The pool answers “Every Claude Pool account is at its limit” and OpenChamber shows a countdown to the earliest moment one account frees up. Messages work again by themselves after that; there is nothing to click.",
          "If no reset time is known (for example the accounts are signed out), it asks you to sign in again and suggests retrying in 10 minutes."
        ]
      },
      {
        q: "Can a long answer run into the limit halfway?",
        a: [
          "Yes, rarely. The pool uses each account up to its real limit, and the numbers it checks are from before the message: what the answer itself uses is not known in advance. If the limit hits halfway through an answer, OpenChamber shows a retryable error and its retry lands on the next account."
        ]
      },
      {
        q: "Does the pool skip a window that has already reset?",
        a: [
          "Yes. Once a window's reset time has passed it counts as 0% used, even before fresh numbers arrive."
        ]
      }
    ]
  },
  {
    title: "Accounts and data",
    items: [
      {
        q: "How do I add an account?",
        a: [
          "Add account: name it, sign in on the Claude page that opens, paste the code. Import finds Claude Code logins already on this computer (~/.claude and ~/.claude-*). Both need the Claude Code CLI (`claude`) to be installed.",
          "Two entries for the same Claude account gain nothing, and the panel warns you if you add a duplicate."
        ]
      },
      {
        q: "Where do the usage numbers come from, and how fresh are they?",
        a: [
          "From Anthropic's usage endpoint, read with each account's own login, plus the rate-limit information Claude sends during chats. They refresh when you open this panel or press Refresh (at most every 45 seconds), and before a Claude Pool message picks an account when the numbers are more than 2 minutes old and the account is close to full (or the chat is new). That check waits at most 1.5 seconds; a slower answer is used for the next message. Nothing polls in the background and no daemon is left running."
        ]
      },
      {
        q: "What do chat titles and summaries use?",
        a: [
          "The account the chat is already on, if it is available. They never move a chat to another account."
        ]
      },
      {
        q: "What does Remove do?",
        a: [
          "It takes the account out of the pool. A login folder you imported is never deleted. For accounts created here you can also tick “Also sign out and delete this account's folder”."
        ]
      },
      {
        q: "Is this safe for my login?",
        a: [
          "The extension only reads the login Claude Code stored on your computer. It never writes or refreshes tokens, never logs them, and signing in is done by the Claude CLI itself.",
          "Anthropic's terms say plan limits assume ordinary individual use, and there are reports of accounts suspended for automatic rotation across several subscriptions. Decide whether the pool fits how you use your accounts. Per-account providers work without the pool."
        ]
      }
    ]
  },
  {
    title: "Troubleshooting",
    items: [
      {
        q: "The panel says the Claude Code CLI was not found.",
        a: [
          "Install it (`npm install -g @anthropic-ai/claude-code` or the native installer) and make sure `claude` is on your PATH, then reopen the panel. Messages fail until it is installed."
        ]
      },
      {
        q: "I changed accounts but the model picker did not update.",
        a: [
          "The plugin watches the account list and updates its providers shortly after a change. If a provider is still missing, restart OpenChamber."
        ]
      },
      {
        q: "An account keeps showing “Sign in again”.",
        a: [
          "Press “Sign in again” on its card and finish the sign-in. A temporary failure to read a login (for example a denied Keychain prompt on macOS) does not mark an account as signed out."
        ]
      }
    ]
  }
];
function renderHelp(ctx, page) {
  const head = el2("div", "header");
  head.append(el2("h1", "title grow", "How Claude Pool works"));
  mountButton(head, { label: "Back", variant: "ghost", size: "sm", onClick: () => {
    ctx.screen = { kind: "list" };
    ctx.render();
  } });
  page.append(head, el2("p", "intro", INTRO));
  for (const group of FAQ) {
    page.append(el2("h2", "section-title", group.title));
    const list = el2("div", "faq");
    for (const item of group.items) {
      const d = document.createElement("details");
      d.className = "faq-item";
      d.append(el2("summary", "", item.q));
      const body = el2("div", "faq-body");
      for (const para of item.a)
        body.append(el2("p", "", para));
      d.append(body);
      list.append(d);
    }
    page.append(list);
  }
}

// ui/panel/login-flow.ts
var VERIFY_POLL_MS = 1000;
var VERIFY_MAX_POLLS = 60;
var resetLogin = (ctx) => ctx.client.loginCancel().then(() => {
  return;
}, () => {
  return;
});
async function openSignInPage(ctx, url) {
  try {
    await ctx.host.openUrl(url);
  } catch (e) {
    ctx.notify({ tone: "error", title: "Could not open the sign-in page", body: `${e.message} Open this address yourself: ${url}` });
  }
}
async function applyLoginView(ctx, view, fresh) {
  switch (view.state) {
    case "idle":
      ctx.screen = { kind: "list" };
      return;
    case "awaiting-code": {
      const isNew = !ctx.data?.accounts.some((a) => a.id === view.accountId);
      ctx.screen = { kind: "awaiting-code", view, isNew, code: "" };
      if (fresh)
        await openSignInPage(ctx, view.url);
      return;
    }
    case "verifying":
      ctx.screen = { kind: "verifying" };
      ctx.render();
      await pollVerifying(ctx);
      return;
    case "succeeded": {
      ctx.screen = { kind: "list" };
      const acct = view.account;
      const onDismiss = () => void resetLogin(ctx);
      if (view.duplicateOf) {
        const other = ctx.data?.accounts.find((a) => a.id === view.duplicateOf)?.label;
        ctx.notify({
          tone: "warning",
          title: "This Claude account is already in the pool under another name",
          body: `${other ? `It is already there as "${other}". ` : ""}Both entries use the same subscription, so the pool gains nothing from the second one.`,
          action: { label: "Remove the duplicate", onClick: () => void ctx.run(async () => {
            await ctx.client.remove(acct.id, false);
            await resetLogin(ctx);
          }) },
          onDismiss
        });
      }
      if (view.emailChanged) {
        ctx.notify({ tone: "warning", title: `Signed in as ${view.emailChanged.to} (was ${view.emailChanged.from})`, body: "This account's usage and name now refer to a different Claude account.", onDismiss });
      }
      if (view.warning)
        ctx.notify({ tone: "info", title: "Signed in, with a note", body: view.warning, onDismiss });
      if (!view.duplicateOf && !view.emailChanged && !view.warning)
        await resetLogin(ctx);
      return;
    }
    case "failed":
      ctx.screen = { kind: "failed", message: view.message };
      return;
  }
}
async function pollVerifying(ctx) {
  for (let i = 0;i < VERIFY_MAX_POLLS; i++) {
    await ctx.sleep(VERIFY_POLL_MS);
    let view;
    try {
      view = await ctx.client.login();
    } catch (e) {
      ctx.screen = { kind: "list" };
      throw e;
    }
    if (view.state !== "verifying") {
      await applyLoginView(ctx, view, false);
      return;
    }
  }
  ctx.screen = { kind: "list" };
  ctx.notify({ tone: "warning", title: "The sign-in is taking too long", body: "Checking it timed out after 60 seconds. Look at the account list; if it is missing, add it again." });
}
async function startLogin(ctx, p) {
  ctx.screen = { kind: "verifying", message: "Starting the sign-in…" };
  ctx.render();
  try {
    await applyLoginView(ctx, await ctx.client.loginStart(p), true);
  } catch (e) {
    ctx.screen = { kind: "list" };
    throw e;
  }
}
async function resumeLogin(ctx) {
  const view = await ctx.client.login();
  if (view.state === "awaiting-code" || view.state === "verifying")
    await applyLoginView(ctx, view, false);
  else if (view.state !== "idle")
    await resetLogin(ctx);
  if (ctx.screen.kind === "list")
    await ctx.refresh();
  else
    ctx.render();
}
function renderLoginScreen(ctx, page) {
  const s = ctx.screen;
  if (s.kind === "verifying") {
    const box = el2("div", "acct");
    mountSpinner(box, { label: s.message ?? "Checking the code with Claude…" });
    page.append(box);
    return;
  }
  if (s.kind === "failed") {
    mountBanner(page, { tone: "error", title: "Sign-in failed", body: s.message, action: { label: "Back", onClick: () => {
      ctx.screen = { kind: "list" };
      resetLogin(ctx);
      ctx.refresh();
    } } });
    return;
  }
  if (s.kind !== "awaiting-code")
    return;
  const box = el2("div", "acct");
  box.append(el2("strong", "", s.isNew ? `Sign in "${s.view.label}"` : `Sign in again as "${s.view.label}"`));
  box.append(el2("div", "", "Sign in on the Claude page that opened, then paste the code it shows."));
  if (s.isNew)
    box.append(el2("div", "muted hint", "A wrong code cancels this sign-in; you would need to start again."));
  const link = el2("div", "row");
  mountButton(link, { label: "Open the sign-in page", variant: "ghost", size: "sm", onClick: () => void openSignInPage(ctx, s.view.url).then(() => ctx.render()) });
  box.append(link);
  const field = mountTextField(box, { label: "Code", value: s.code, mono: true, error: s.error, onChange: (v) => {
    s.code = v;
    s.error = undefined;
    field.update({ value: v, error: undefined });
  } });
  const row = el2("div", "row");
  const submit = mountButton(row, { label: "Finish sign-in", onClick: () => {
    const code = s.code.trim();
    if (!code) {
      s.error = "Paste the code first.";
      field.update({ error: s.error });
      return;
    }
    ctx.run(async () => {
      try {
        await applyLoginView(ctx, await ctx.client.loginCode(code), false);
      } catch (e) {
        ctx.screen = { kind: "list" };
        throw e;
      }
    }, submit);
  } });
  const cancel = mountButton(row, { label: "Cancel", variant: "ghost", onClick: () => {
    ctx.run(async () => {
      ctx.screen = { kind: "list" };
      await ctx.client.loginCancel();
    }, cancel);
  } });
  box.append(row);
  page.append(box);
}

// ui/panel/app.ts
var realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
function createPanel(host, root, opts = {}) {
  let busy = false;
  let mounted = false;
  let directory;
  const ctx = {
    host,
    client: api(host),
    data: null,
    loading: true,
    screen: { kind: "list" },
    flows: { adding: null, renaming: null, removing: null, importing: null },
    notices: [],
    sleep: opts.sleep ?? realSleep,
    notify(n) {
      if (ctx.notices.some((x) => x.tone === n.tone && x.title === n.title && x.body === n.body))
        return;
      const notice = n.action ? n : { ...n, action: { label: "Dismiss", onClick: () => ctx.dismiss(notice) } };
      ctx.notices.push(notice);
    },
    dismiss(n) {
      ctx.notices = ctx.notices.filter((x) => x !== n);
      n.onDismiss?.();
      ctx.render();
    },
    async run(fn, btn, o) {
      if (busy)
        return;
      busy = true;
      btn?.update({ loading: true });
      if (!o?.keepNotices)
        ctx.notices.length = 0;
      try {
        await fn();
      } catch (e) {
        ctx.notify({ tone: "error", title: "That did not work", body: e.message });
      }
      busy = false;
      await ctx.refresh();
    },
    render() {
      const page = el2("div", "page");
      if (ctx.screen.kind === "list") {
        renderBanners(ctx, page);
        if (ctx.data)
          renderList(ctx, page);
        else if (ctx.loading)
          renderSkeleton(page);
        else {
          const retry = mountButton(page, { label: "Try again", onClick: () => void ctx.run(async () => {}, retry) });
        }
      } else if (ctx.screen.kind === "help") {
        renderHelp(ctx, page);
      } else {
        renderNotices(ctx, page);
        renderLoginScreen(ctx, page);
      }
      root.replaceChildren(page);
    },
    async refresh() {
      try {
        ctx.data = await ctx.client.list();
      } catch (e) {
        ctx.data = null;
        ctx.notify({ tone: "error", title: "The Claude Pool service did not answer", body: e.message });
      }
      ctx.loading = false;
      ctx.render();
    },
    startLogin: (p) => startLogin(ctx, p)
  };
  async function load() {
    await ctx.refresh();
    if (!ctx.data)
      return;
    try {
      await resumeLogin(ctx);
    } catch (e) {
      ctx.notify({ tone: "error", title: "Could not check for a sign-in in progress", body: e.message });
      ctx.screen = { kind: "list" };
      await ctx.refresh();
    }
  }
  ctx.render();
  host.onReady((context) => {
    applyHostReady(context, document.documentElement);
    if (!mounted) {
      mounted = true;
      directory = context.directory;
      load();
      return;
    }
    if (context.directory !== directory) {
      directory = context.directory;
      if (!busy && ctx.screen.kind === "list")
        ctx.refresh();
    }
  });
  return ctx;
}

// ui/panel/main.ts
var root = document.querySelector("#root");
if (!root)
  throw new Error("Missing #root");
createPanel(connectHost(), root);
