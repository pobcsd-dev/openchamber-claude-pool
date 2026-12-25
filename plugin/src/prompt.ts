/**
 * Build Claude Agent SDK prompts from OpenAI-compatible chat messages,
 * including text, images, and PDF/document attachments.
 */
import { createHash } from "node:crypto";
import { currentHost } from "./host.js";
import {
  maybeDownscaleBase64Image,
  maybeDownscaleBase64ImageAsync,
} from "./image-resize.js";

export type ConvertMediaOptions = {
  /** Whether to synchronously downscale base64 images during conversion. Defaults to true. */
  resize?: boolean;
};

function maybeResizeSync(
  data: string,
  mediaType: string,
  resize: boolean,
): { data: string; mediaType: string } {
  return resize ? maybeDownscaleBase64Image(data, mediaType) : { data, mediaType };
}

/** Downscale base64 image blocks asynchronously in place (returns a new array). */
export async function downscaleAnthropicBlocksAsync(
  blocks: AnthropicContentBlock[],
): Promise<AnthropicContentBlock[]> {
  return Promise.all(
    blocks.map(async (block) => {
      if (block.type !== "image" || block.source.type !== "base64") return block;
      const resized = await maybeDownscaleBase64ImageAsync(
        block.source.data,
        block.source.media_type,
      );
      if (resized.data === block.source.data && resized.mediaType === block.source.media_type) {
        return block;
      }
      return {
        type: "image" as const,
        source: {
          type: "base64" as const,
          media_type: resized.mediaType,
          data: resized.data,
        },
      };
    }),
  );
}

/** Downscale base64 image blocks inside an MCP tool result asynchronously. */
export async function downscaleMcpContentAsync(
  blocks: McpToolResultContent[],
): Promise<McpToolResultContent[]> {
  return Promise.all(
    blocks.map(async (block) => {
      if (block.type !== "image") return block;
      const resized = await maybeDownscaleBase64ImageAsync(block.data, block.mimeType);
      if (resized.data === block.data && resized.mediaType === block.mimeType) return block;
      return {
        type: "image" as const,
        data: resized.data,
        mimeType: resized.mediaType,
      };
    }),
  );
}

/** Downscale base64 image blocks inside a prompt asynchronously. */
export async function downscaleSdkPromptAsync(
  prompt: string | SdkUserPrompt,
): Promise<string | SdkUserPrompt> {
  if (typeof prompt === "string" || !Array.isArray(prompt.message.content)) return prompt;
  return {
    ...prompt,
    message: {
      ...prompt.message,
      content: await downscaleAnthropicBlocksAsync(prompt.message.content),
    },
  };
}

export type AnthropicContentBlock =
  | { type: "text"; text: string }
  | {
      type: "image";
      source:
        | { type: "base64"; media_type: string; data: string }
        | { type: "url"; url: string };
    }
  | {
      type: "document";
      source:
        | { type: "base64"; media_type: string; data: string }
        | { type: "url"; url: string };
    };

export type SdkUserPrompt = {
  type: "user";
  message: { role: "user"; content: string | AnthropicContentBlock[] };
  parent_tool_use_id: null;
};

function parseDataUrl(url: string): {
  mediaType: string;
  data: string;
} | null {
  // Allow extra parameters between media type and base64
  // (e.g. data:image/png;name=photo.png;base64,...).
  const match = /^data:([^;,]+)?(?:;[^,]*)?;base64,(.+)$/i.exec(url.trim());
  if (!match) return null;
  return {
    mediaType: (match[1] || "application/octet-stream").toLowerCase(),
    data: match[2],
  };
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function mediaLooksLikePdf(mediaType: string, urlHint = ""): boolean {
  return (
    mediaType.includes("pdf") ||
    /\.pdf(\?|#|$)/i.test(urlHint) ||
    mediaType === "application/octet-stream" && /\.pdf(\?|#|$)/i.test(urlHint)
  );
}

function mediaLooksLikeImage(mediaType: string): boolean {
  return mediaType.startsWith("image/");
}

function pushText(blocks: AnthropicContentBlock[], text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const last = blocks[blocks.length - 1];
  if (last?.type === "text") {
    last.text = `${last.text}\n${trimmed}`;
    return;
  }
  blocks.push({ type: "text", text: trimmed });
}

function pushDataUrl(
  blocks: AnthropicContentBlock[],
  url: string,
  resize = true,
): boolean {
  const parsed = parseDataUrl(url);
  if (!parsed) return false;
  if (mediaLooksLikeImage(parsed.mediaType)) {
    const resized = maybeResizeSync(parsed.data, parsed.mediaType, resize);
    blocks.push({
      type: "image",
      source: {
        type: "base64",
        media_type: resized.mediaType,
        data: resized.data,
      },
    });
    return true;
  }
  if (mediaLooksLikePdf(parsed.mediaType)) {
    blocks.push({
      type: "document",
      source: {
        type: "base64",
        media_type: "application/pdf",
        data: parsed.data,
      },
    });
    return true;
  }
  // Unknown binary — still try as document so Claude can reject clearly.
  blocks.push({
    type: "document",
    source: {
      type: "base64",
      media_type: parsed.mediaType,
      data: parsed.data,
    },
  });
  return true;
}

function pushRemoteUrl(
  blocks: AnthropicContentBlock[],
  url: string,
  mediaTypeHint?: string,
): void {
  const mediaType = (mediaTypeHint || "").toLowerCase();
  if (mediaLooksLikePdf(mediaType, url)) {
    blocks.push({
      type: "document",
      source: { type: "url", url },
    });
    return;
  }
  blocks.push({
    type: "image",
    source: { type: "url", url },
  });
}

function convertPart(
  part: unknown,
  blocks: AnthropicContentBlock[],
  resize = true,
): void {
  if (!part || typeof part !== "object") return;
  const p = part as Record<string, unknown>;
  const type = typeof p.type === "string" ? p.type : "";

  if (type === "text" && typeof p.text === "string") {
    pushText(blocks, p.text);
    return;
  }

  if (type === "image_url") {
    const imageUrl = p.image_url;
    const url =
      typeof imageUrl === "string"
        ? imageUrl
        : imageUrl &&
            typeof imageUrl === "object" &&
            typeof (imageUrl as { url?: unknown }).url === "string"
          ? (imageUrl as { url: string }).url
          : null;
    if (!url) return;
    if (pushDataUrl(blocks, url, resize)) return;
    if (isHttpUrl(url)) pushRemoteUrl(blocks, url);
    return;
  }

  // AI SDK / Anthropic-shaped image parts (not OpenAI image_url).
  // contentHasAttachments treats these as attachments — must convert or
  // the image is detected then silently dropped.
  if (type === "image") {
    const mediaType =
      typeof p.media_type === "string"
        ? p.media_type
        : typeof p.mimeType === "string"
          ? p.mimeType
          : typeof p.mime === "string"
            ? p.mime
            : "image/png";
    const source = p.source;
    if (source && typeof source === "object") {
      const s = source as Record<string, unknown>;
      if (s.type === "base64" && typeof s.data === "string") {
        const resized = maybeResizeSync(
          s.data,
          typeof s.media_type === "string" ? s.media_type : mediaType,
          resize,
        );
        blocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: resized.mediaType,
            data: resized.data,
          },
        });
        return;
      }
      if (s.type === "url" && typeof s.url === "string") {
        if (pushDataUrl(blocks, s.url, resize)) return;
        if (isHttpUrl(s.url)) pushRemoteUrl(blocks, s.url, mediaType);
        return;
      }
    }
    const image = p.image;
    if (typeof image === "string") {
      if (pushDataUrl(blocks, image, resize)) return;
      if (isHttpUrl(image)) {
        pushRemoteUrl(blocks, image, mediaType);
        return;
      }
      // Bare base64 payload
      const resized = maybeResizeSync(image, mediaType, resize);
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: resized.mediaType, data: resized.data },
      });
      return;
    }
    if (image instanceof URL) {
      const href = image.toString();
      if (pushDataUrl(blocks, href, resize)) return;
      if (isHttpUrl(href)) pushRemoteUrl(blocks, href, mediaType);
      return;
    }
    if (image && typeof image === "object" && "url" in image) {
      const url = (image as { url?: unknown }).url;
      if (typeof url === "string") {
        if (pushDataUrl(blocks, url, resize)) return;
        if (isHttpUrl(url)) pushRemoteUrl(blocks, url, mediaType);
      }
    }
    return;
  }

  if (type === "document") {
    const mediaType =
      typeof p.media_type === "string"
        ? p.media_type
        : typeof p.mimeType === "string"
          ? p.mimeType
          : "application/pdf";
    const source = p.source;
    if (source && typeof source === "object") {
      const s = source as Record<string, unknown>;
      if (s.type === "base64" && typeof s.data === "string") {
        blocks.push({
          type: "document",
          source: {
            type: "base64",
            media_type:
              typeof s.media_type === "string" ? s.media_type : mediaType,
            data: s.data,
          },
        });
        return;
      }
      if (s.type === "url" && typeof s.url === "string") {
        if (pushDataUrl(blocks, s.url, resize)) return;
        if (isHttpUrl(s.url)) pushRemoteUrl(blocks, s.url, mediaType);
        return;
      }
    }
    const data = typeof p.data === "string" ? p.data : null;
    if (data) {
      if (/^data:/i.test(data)) {
        pushDataUrl(blocks, data, resize);
        return;
      }
      blocks.push({
        type: "document",
        source: {
          type: "base64",
          media_type: mediaLooksLikePdf(mediaType) ? "application/pdf" : mediaType,
          data,
        },
      });
    }
    return;
  }

  if (type === "input_image") {
    const url = typeof p.image_url === "string" ? p.image_url : null;
    const b64 = typeof p.data === "string" ? p.data : null;
    const mediaType =
      typeof p.media_type === "string" ? p.media_type : "image/png";
    if (url) {
      if (pushDataUrl(blocks, url, resize)) return;
      if (isHttpUrl(url)) pushRemoteUrl(blocks, url, mediaType);
      return;
    }
    if (b64) {
      const resized = maybeResizeSync(b64, mediaType, resize);
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: resized.mediaType, data: resized.data },
      });
    }
    return;
  }

  if (type === "file" || type === "input_file") {
    const file = (p.file && typeof p.file === "object" ? p.file : p) as Record<
      string,
      unknown
    >;
    // OpenAI / @ai-sdk/openai-compatible emit `file_data` (often a data URL).
    // Older / alternate shapes use `url` or raw base64 `data`.
    const fileData =
      typeof file.file_data === "string" ? file.file_data : null;
    // OpenCode 2.x tool output parts carry the source as `uri`.
    const url =
      typeof file.url === "string"
        ? file.url
        : typeof file.uri === "string"
          ? file.uri
          : fileData && /^data:/i.test(fileData)
            ? fileData
            : null;
    const data =
      typeof file.data === "string"
        ? file.data
        : fileData && !/^data:/i.test(fileData)
          ? fileData
          : null;
    const name =
      typeof file.filename === "string"
        ? file.filename
        : typeof p.filename === "string"
          ? p.filename
          : "";
    const mediaType =
      typeof file.media_type === "string"
        ? file.media_type
        : typeof file.mime_type === "string"
          ? file.mime_type
          : typeof file.mime === "string"
            ? file.mime
            : mediaLooksLikePdf("", name)
              ? "application/pdf"
              : "application/octet-stream";

    if (url) {
      if (pushDataUrl(blocks, url, resize)) return;
      if (isHttpUrl(url)) {
        pushRemoteUrl(blocks, url, mediaType || name);
        return;
      }
      pushText(blocks, `[Attachment ${name || url} could not be relayed inline]`);
      return;
    }
    if (data) {
      // data may still be a bare data-URL string without the file_data key
      if (/^data:/i.test(data)) {
        pushDataUrl(blocks, data, resize);
        return;
      }
      if (mediaLooksLikeImage(mediaType)) {
        const resized = maybeResizeSync(data, mediaType, resize);
        blocks.push({
          type: "image",
          source: { type: "base64", media_type: resized.mediaType, data: resized.data },
        });
      } else {
        blocks.push({
          type: "document",
          source: {
            type: "base64",
            media_type: mediaLooksLikePdf(mediaType, name)
              ? "application/pdf"
              : mediaType,
            data,
          },
        });
      }
    }
  }
}

/**
 * Marker text of the synthetic user message OpenCode emits when it promotes
 * tool-result media for providers that cannot carry media in tool results
 * (every openai-compatible provider, including this one).
 */
export const SYNTHETIC_TOOL_MEDIA_PROMPT = "Attached media from tool result:";

/**
 * Marker lines OpenCode emits alongside promoted tool-result media.
 */
const TOOL_MEDIA_LABEL_PREFIXES = [
  "Image read successfully:",
  "Document read successfully:",
];

const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|pdf)$/i;
const SYSTEM_UPDATE_BLOCK = /<system-update>[\s\S]*?<\/system-update>/g;

function stripSystemUpdates(text: string): string {
  return text.replace(SYSTEM_UPDATE_BLOCK, " ");
}

function addMediaPath(out: Set<string>, raw: string): void {
  const cleaned = raw.trim().replace(/\s+\[[^\]]+\]$/, "").trim();
  if (!cleaned || !MEDIA_EXT_RE.test(cleaned)) return;
  out.add(cleaned);
  const base = cleaned.split(/[\\/]/).pop();
  if (base) out.add(base);
}

function extractPathsFromArgs(rawArgs: string, out: Set<string>): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArgs);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const obj = parsed as Record<string, unknown>;
  for (const key of ["path", "filePath", "file_path"]) {
    const value = obj[key];
    if (typeof value === "string") addMediaPath(out, value);
  }
}

function collectPrecedingToolStepPaths(
  messages: Array<{
    role?: string;
    content?: unknown;
    tool_calls?: Array<{ function?: { name?: string; arguments?: string } }>;
  }>,
  toolEndIndex: number,
): Set<string> {
  const paths = new Set<string>();
  for (let j = toolEndIndex; j >= 0; j--) {
    const m = messages[j];
    if (m?.role === "tool") {
      for (const line of extractTextContent(decodeToolMessageContent(m.content)).split(/\r?\n/)) {
        const trimmed = line.trim();
        for (const prefix of TOOL_MEDIA_LABEL_PREFIXES) {
          if (trimmed.startsWith(prefix)) {
            addMediaPath(paths, trimmed.slice(prefix.length));
          }
        }
      }
      continue;
    }
    if (m?.role === "assistant") {
      for (const call of m.tool_calls ?? []) {
        if (call?.function?.arguments) {
          extractPathsFromArgs(call.function.arguments, paths);
        }
      }
      break;
    }
    break;
  }
  return paths;
}

function isToolMediaLabelText(text: string, stepPaths: Set<string>): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return false;
  return lines.every((line) => {
    if (line === SYNTHETIC_TOOL_MEDIA_PROMPT) return true;
    if (TOOL_MEDIA_LABEL_PREFIXES.some((prefix) => line.startsWith(prefix))) return true;
    // Match only an exact media path or basename from the preceding tool step
    // (including names with spaces), never substrings or non-media paths.
    return stepPaths.has(line);
  });
}

/**
 * OpenCode 1.x labels promoted tool media with SYNTHETIC_TOOL_MEDIA_PROMPT.
 * OpenCode 2.x sends the media alone (or alongside `<system-update>` text)
 * right after the tool results (openai-chat `flushAttachments`). Pass the
 * previous message for the single-message check; prefer
 * `isSyntheticToolMediaAt(messages, index)` when scanning a full history so
 * path-labelled promoted images are recognised too.
 */
export function isSyntheticToolMediaMessage(
  msg: { role?: string; content?: unknown },
  previous?: { role?: string; content?: unknown },
): boolean {
  if (msg?.role !== "user") return false;
  const text = stripSystemUpdates(extractTextContent(msg.content)).trim();
  if (text === SYNTHETIC_TOOL_MEDIA_PROMPT) return true;
  return (
    !text &&
    previous?.role === "tool" &&
    contentHasAttachments(msg.content)
  );
}

/**
 * Label- and position-aware check for promoted tool-result media inside a full
 * message history. Handles:
 * - OpenCode 1.x SYNTHETIC_TOOL_MEDIA_PROMPT
 * - OpenCode 2.x textless image/file messages directly after tool results
 *   (including when OpenCode appends `<system-update>` text in the same message)
 * - Promoted tool-media messages labelled only with exact media paths/names
 *   from the preceding tool results or assistant tool_calls arguments
 *
 * Textless attachment messages are never chained past another user message
 * because OpenCode 2.0.16 flushes all pending tool attachments into a single
 * user message.
 */
export function isSyntheticToolMediaAt(
  messages: Array<{
    role?: string;
    content?: unknown;
    tool_calls?: Array<{ function?: { name?: string; arguments?: string } }>;
  }>,
  index: number,
): boolean {
  const msg = messages[index];
  if (msg?.role !== "user") return false;
  const text = stripSystemUpdates(extractTextContent(msg.content)).trim();
  if (text === SYNTHETIC_TOOL_MEDIA_PROMPT) return true;
  if (!contentHasAttachments(msg.content)) return false;

  // Walk backwards past contiguous attachment user messages to find the
  // preceding `tool` message, if any.
  let j = index - 1;
  while (j >= 0 && messages[j]?.role === "user") {
    if (!contentHasAttachments(messages[j]!.content)) return false;
    j--;
  }
  if (j < 0 || messages[j]?.role !== "tool") return false;
  // Do not chain text-free user messages past another user message.
  if (!text) return index === j + 1;

  const stepPaths = collectPrecedingToolStepPaths(messages, j);
  if (!isToolMediaLabelText(text, stepPaths)) return false;

  // Every intervening user message must also be explicitly labelled tool media.
  for (let k = j + 1; k < index; k++) {
    const mid = messages[k]!;
    const midText = stripSystemUpdates(extractTextContent(mid.content)).trim();
    if (!isToolMediaLabelText(midText, stepPaths)) return false;
  }
  return true;
}

export function extractTextContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const p = part as { type?: string; text?: string };
      if (p.type === "text" && typeof p.text === "string") return p.text;
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

const SYSTEM_REMINDER_BLOCK = /<system-reminder>[\s\S]*?<\/system-reminder>/g;

/** Host context can move, change or disappear between requests. */
export function userHistoryText(content: unknown): string {
  return stripSystemUpdates(extractTextContent(content))
    .replace(SYSTEM_REMINDER_BLOCK, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * One short hash per user message of a conversation, in order: the
 * conversation's shape as far as revert/edit detection needs it.
 *
 * Only user messages count. OpenCode may re-serialize assistant output
 * (steps split per tool call, reasoning dropped), but a user message is
 * sent the same way every time. Two kinds are skipped, because they are
 * not stable across requests: OpenCode's promoted tool media, and
 * <system-reminder> or <system-update> blocks. Plan mode splices its reminder
 * in before the user's prompt when sending, but stores it after, so its
 * position moves between requests. Inline host blocks are dropped too.
 * Attachments count by presence only; their encoding may change.
 */
export function userHistoryFingerprints(
  messages: Array<{ role?: string; content?: unknown }>,
): string[] {
  return fingerprintedUserMessages(messages).map((entry) => entry.print);
}

/**
 * The part of a history after its first `count` fingerprinted user
 * messages, starting at the next one: what came after a turn boundary of
 * `count` user messages. Empty when the history holds no more than that.
 */
export function historyAfterUserCount<T extends { role?: string; content?: unknown }>(
  messages: T[],
  count: number,
): T[] {
  const next = fingerprintedUserMessages(messages)[count];
  return next ? messages.slice(next.index) : [];
}

function fingerprintedUserMessages(
  messages: Array<{ role?: string; content?: unknown }>,
): Array<{ index: number; print: string }> {
  const entries: Array<{ index: number; print: string }> = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg?.role !== "user" || isSyntheticToolMediaAt(messages, i)) continue;
    const text = userHistoryText(msg.content);
    const identity = text || (contentHasAttachments(msg.content) ? "\u0000attachments" : "");
    if (!identity) continue;
    entries.push({ index: i, print: createHash("sha1").update(identity).digest("hex").slice(0, 16) });
  }
  return entries;
}

export function contentHasAttachments(content: unknown): boolean {
  if (!Array.isArray(content)) return false;
  return content.some((part) => {
    if (!part || typeof part !== "object") return false;
    const type = (part as { type?: unknown }).type;
    return (
      type === "image_url" ||
      type === "input_image" ||
      type === "file" ||
      type === "input_file" ||
      type === "image" ||
      type === "document"
    );
  });
}

export function openaiContentToAnthropicBlocks(
  content: unknown,
  options?: ConvertMediaOptions,
): AnthropicContentBlock[] {
  if (typeof content === "string") {
    const text = content.trim();
    return text ? [{ type: "text", text }] : [];
  }
  if (!Array.isArray(content)) return [];
  const resize = options?.resize ?? true;
  const blocks: AnthropicContentBlock[] = [];
  for (const part of content) convertPart(part, blocks, resize);
  return blocks;
}

export type McpToolResultContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | {
      type: "resource";
      resource: { uri: string; mimeType: string; blob: string };
    };

/**
 * Convert OpenAI-compatible tool result content into MCP result blocks.
 * OpenCode's read tool returns images and PDFs as file attachments on the
 * tool result; those must stay attached when the parked Claude SDK tool call
 * resumes. Base64 documents travel as MCP embedded `resource` blobs (Claude
 * Code saves them to disk and hands the model the path); URL-sourced media
 * cannot ride in an MCP result, so the model gets the URL as text instead of
 * a silent drop.
 */
export function openaiToolResultToMcpContent(
  content: unknown,
  options?: ConvertMediaOptions,
): McpToolResultContent[] {
  const result: McpToolResultContent[] = [];
  for (const block of openaiContentToAnthropicBlocks(content, options)) {
    if (block.type === "text") {
      result.push(block);
      continue;
    }
    if (block.source.type === "url") {
      result.push({
        type: "text",
        text: `[${block.type === "image" ? "Image" : "Document"} attachment could not be relayed inline; source URL: ${block.source.url}]`,
      });
      continue;
    }
    if (block.type === "image") {
      result.push({
        type: "image",
        data: block.source.data,
        mimeType: block.source.media_type,
      });
      continue;
    }
    const mimeType = block.source.media_type;
    const extension = mimeType === "application/pdf" ? ".pdf" : "";
    result.push({
      type: "resource",
      resource: {
        uri: `opencode://tool-result/attachment-${result.length + 1}${extension}`,
        mimeType,
        blob: block.source.data,
      },
    });
  }
  return result;
}

const TOOL_PART_TYPES = new Set([
  "text",
  "file",
  "image",
  "image_url",
  "input_file",
  "input_image",
  "document",
]);

/**
 * OpenCode 2.x returns tool output as content parts, and the openai-compatible
 * request carries a tool message's content as a string, so the parts arrive
 * JSON-encoded: `[{"type":"text",...},{"type":"file","uri":"data:image/png;base64,...",
 * "mime":"image/png"}]`. Relayed as text, an image becomes kilobytes of base64
 * the model cannot see. Decode exactly that shape; any other string stays
 * the string it was.
 */
export function decodeToolMessageContent(content: unknown): unknown {
  // With a cache breakpoint OpenCode wraps that string in one text part.
  if (Array.isArray(content) && content.length === 1) {
    const only = content[0] as { type?: unknown; text?: unknown } | null;
    if (only?.type === "text" && typeof only.text === "string") {
      const decoded = decodeToolMessageContent(only.text);
      return decoded === only.text ? content : decoded;
    }
  }
  if (typeof content !== "string") return content;
  const text = content.trim();
  if (!text.startsWith("[") || !text.endsWith("]")) return content;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return content;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return content;
  const isPart = (part: unknown): boolean => {
    if (!part || typeof part !== "object") return false;
    const p = part as Record<string, unknown>;
    if (typeof p.type !== "string" || !TOOL_PART_TYPES.has(p.type)) return false;
    return p.type !== "text" || typeof p.text === "string";
  };
  return parsed.every(isPart) ? parsed : content;
}

const UNRELAYABLE_USER_MESSAGE =
  "[The user's latest message contained an attachment that could not be relayed to Claude (unsupported format or location). Tell the user it could not be read.]";

/**
 * Indices of the latest user turn: every real user message after the last
 * assistant message, in order. OpenCode queues messages the user sends while
 * no turn runs for them; they arrive together and all await one answer.
 * OpenCode's synthetic "Attached media from tool result:" messages are tool
 * output, not user turns, and are skipped. When the step after the last
 * assistant message holds only tool output, the newest real user message
 * stands in — never an older one, which would make Claude redo an answered
 * request. Empty without any real user message.
 */
function latestUserTurn(
  messages: Array<{ role?: string; content?: unknown }>,
): number[] {
  const turn: number[] = [];
  // An assistant message was passed before any real user message.
  let toolStep = false;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role === "assistant") {
      if (turn.length > 0) break;
      toolStep = true;
    } else if (
      msg?.role === "user" &&
      !isSyntheticToolMediaAt(messages, i)
    ) {
      turn.unshift(i);
      if (toolStep) break;
    }
  }
  return turn;
}

/**
 * One user message as prompt content: its blocks when it carries
 * attachments, else its text. When parts were sent but none converted (e.g.
 * a `file://` image), says so instead of going silent; a truly empty
 * message yields "".
 */
function userMessagePrompt(
  content: unknown,
  options?: ConvertMediaOptions,
): string | AnthropicContentBlock[] {
  const blocks = contentHasAttachments(content)
    ? openaiContentToAnthropicBlocks(content, options)
    : [];
  if (blocks.length > 0) return blocks;
  const text = extractTextContent(content).trim();
  if (text) return text;
  const hasParts =
    Array.isArray(content) &&
    content.some(
      (part) =>
        !part ||
        typeof part !== "object" ||
        !("type" in part) ||
        part.type !== "text",
    );
  return hasParts ? UNRELAYABLE_USER_MESSAGE : "";
}

/**
 * Latest user turn (see `latestUserTurn`) as a Claude Agent SDK prompt,
 * string when text-only. Queued messages are combined in order: texts are
 * separated by a blank line, attachments keep their position.
 */
export function latestUserPrompt(
  messages: Array<{ role?: string; content?: unknown }>,
  options?: ConvertMediaOptions,
): string | SdkUserPrompt {
  const parts = latestUserTurn(messages)
    .map((i) => userMessagePrompt(messages[i]!.content, options))
    .filter((part) => part.length > 0);
  if (parts.every((part) => typeof part === "string")) {
    return parts.join("\n\n");
  }
  return {
    type: "user",
    message: {
      role: "user",
      content: parts.flatMap((part) =>
        typeof part === "string" ? [{ type: "text" as const, text: part }] : part,
      ),
    },
    parent_tool_use_id: null,
  };
}

/**
 * Steering: user messages OpenCode queued while a bridged tool was running
 * arrive after the tool results in the resume request. A parked bridge only
 * consumes tool results, so without this they were silently dropped (and
 * OpenCode then treats them as answered). Returns the content of the real
 * user messages after the last tool result; empty when there are none.
 */
export function collectSteering(
  messages: Array<{ role?: string; content?: unknown }>,
): McpToolResultContent[] {
  return collectSteeringMessages(messages).flatMap((m) => m.blocks);
}

/**
 * Steering messages one by one, each with a `key` that identifies it across
 * resume requests: its content plus how many earlier user messages carry the
 * same content. A raw index would not do, because tool results of a split
 * park get inserted before the queued message in later requests.
 */
export function collectSteeringMessages(
  messages: Array<{ role?: string; content?: unknown }>,
  options?: ConvertMediaOptions,
): Array<{ key: string; blocks: McpToolResultContent[]; prompt: string | AnthropicContentBlock[] }> {
  let lastTool = -1;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]?.role === "tool") lastTool = i;
  }
  if (lastTool < 0) return [];
  const out: Array<{ key: string; blocks: McpToolResultContent[]; prompt: string | AnthropicContentBlock[] }> = [];
  const occurrences = new Map<string, number>();
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg?.role !== "user" || isSyntheticToolMediaAt(messages, i)) continue;
    const identity = JSON.stringify(msg.content ?? null);
    const nth = occurrences.get(identity) ?? 0;
    occurrences.set(identity, nth + 1);
    if (i <= lastTool) continue;
    const content = openaiToolResultToMcpContent(msg.content, options);
    const hasText = content.some((b) => b.type === "text" && b.text.trim());
    if (hasText || content.some((b) => b.type !== "text")) {
      out.push({
        key: `${nth}:${identity}`,
        blocks: content,
        prompt: userMessagePrompt(msg.content, options),
      });
    }
  }
  return out;
}

export function isSystemUpdate(text: string): boolean {
  return text.startsWith("<system-update>") && text.endsWith("</system-update>");
}

/** Append steering to a tool result so Claude reads it on resume. */
export function withSteering(
  result: McpToolResultContent[],
  steering: McpToolResultContent[],
): McpToolResultContent[] {
  if (steering.length === 0) return result;
  const texts = steering
    .filter((b): b is { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text.trim())
    .filter(Boolean);
  // OpenCode sends a changed session context entry as `<system-update>` user
  // text. It comes from the host, not the user, so it is not labelled as theirs.
  const updates = texts.filter(isSystemUpdate);
  const text = texts.filter((t) => !isSystemUpdate(t)).join("\n\n");
  const media = steering.filter((b) => b.type !== "text");
  const userSent = text.length > 0 || media.length > 0;
  return [
    ...result,
    ...(updates.length > 0
      ? [{ type: "text" as const, text: updates.join("\n\n") }]
      : []),
    ...(userSent
      ? [
          {
            type: "text" as const,
            text: [
              "<system-reminder>",
              "While this tool was running, the user sent the following message(s). Read them now and adjust your current work accordingly; they take priority over earlier instructions where they conflict:",
              "",
              text || "(attachments only, see below)",
              "</system-reminder>",
            ].join("\n"),
          },
        ]
      : []),
    ...media,
  ];
}

type ToolStepMessage = {
  role?: string;
  content?: unknown;
  tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
  tool_call_id?: string;
  name?: string;
};

/**
 * Index of the last assistant message when it called tools and at least one
 * of those calls has its result after it: a tool step OpenCode answered.
 * Null when the last assistant message is a plain reply (a normal new turn).
 */
export function answeredToolStepIndex(messages: ToolStepMessage[]): number | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role !== "assistant") continue;
    const ids = new Set(
      (msg.tool_calls ?? []).map((call) => call?.id).filter(Boolean),
    );
    if (ids.size === 0) return null;
    const answered = messages
      .slice(i + 1)
      .some((m) => m?.role === "tool" && !!m.tool_call_id && ids.has(m.tool_call_id));
    return answered ? i : null;
  }
  return null;
}

function buildAnsweredToolStepPrompt(
  blocks: AnthropicContentBlock[],
  userBlocks: AnthropicContentBlock[],
  options: { otherModel?: boolean } = {},
): SdkUserPrompt {
  const content: AnthropicContentBlock[] = [
    {
      type: "text",
      text: options.otherModel
        ? "<tool_results>\nThe model that handled the turns above called the tools below as its last step. Their results are relayed here. Do not repeat a call unless its result requires it."
        : "<tool_results>\nYour previous step called the tools below, but the session that made those calls ended before OpenCode returned their results. They are relayed here. Do not repeat a call unless its result requires it.",
    },
    ...blocks,
    {
      type: "text",
      text:
        userBlocks.length > 0
          ? "</tool_results>\n\nThe user sent the following after those calls. Respond to it with the results in mind:"
          : options.otherModel
            ? "</tool_results>\n\nContinue the task from these results."
            : `</tool_results>\n\n${HOST_STOP_NOTE} Continue the task from these results.`,
    },
    ...userBlocks,
  ];
  return {
    type: "user",
    message: { role: "user", content },
    parent_tool_use_id: null,
  };
}

/**
 * Prompt for tool results no parked turn waits for (proxy restart, cancelled
 * or reaped park, superseded turn). The Claude process that made the calls
 * is gone, so the turn is rebuilt: the history before the step is transferred
 * as usual, and this prompt carries the step itself: the calls, their full
 * results with media, and any user messages sent after them.
 */
export function answeredToolStepPrompt(
  messages: ToolStepMessage[],
  assistantIndex: number,
  options: { otherModel?: boolean; resize?: boolean } = {},
): SdkUserPrompt {
  const { blocks, userBlocks } = toolStepBlocks(
    messages,
    assistantIndex,
    options.resize ?? true,
  );
  return buildAnsweredToolStepPrompt(blocks, userBlocks, options);
}

/**
 * Async variant of `answeredToolStepPrompt`: caps replay images before
 * resizing (avoiding wasted subprocesses), resizes retained images without
 * blocking the event loop, then re-applies the replay cap so PNGs that grew
 * during resize still obey the byte budget (leaving user attachments outside
 * the replay budget).
 */
export async function answeredToolStepPromptAsync(
  messages: ToolStepMessage[],
  assistantIndex: number,
  options: { otherModel?: boolean } = {},
): Promise<SdkUserPrompt> {
  const { blocks, userBlocks } = toolStepBlocks(messages, assistantIndex, false);
  const resizedBlocks = capReplayImages(await downscaleAnthropicBlocksAsync(blocks));
  const resizedUserBlocks = await downscaleAnthropicBlocksAsync(userBlocks);
  return buildAnsweredToolStepPrompt(resizedBlocks, resizedUserBlocks, options);
}

const HOST_STOP_NOTE =
  "If your session shows these calls as rejected, or the request as interrupted by the user, that came from the plugin (a reload, or a wait that timed out), not from the user: nobody asked you to stop.";

const DEFAULT_REPLAY_MAX_IMAGES = 4;
const DEFAULT_REPLAY_MAX_IMAGE_BYTES = 1_500_000;

/**
 * Max number of images kept in a rebuilt tool step.
 * `0` omits all replayed images.
 */
export function replayMaxImages(): number {
  const raw = process.env.OPENCODE_CLAUDE_REPLAY_MAX_IMAGES?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isInteger(parsed) && parsed >= 0
    ? parsed
    : DEFAULT_REPLAY_MAX_IMAGES;
}

/**
 * Max total base64 bytes kept in a rebuilt tool step.
 * `0` means unlimited bytes (still bounded by `replayMaxImages()`).
 */
export function replayMaxImageBytes(): number {
  const raw = process.env.OPENCODE_CLAUDE_REPLAY_MAX_IMAGE_BYTES?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isInteger(parsed) && parsed >= 0
    ? parsed
    : DEFAULT_REPLAY_MAX_IMAGE_BYTES;
}

/**
 * Keep only the newest images in a rebuilt tool step within the count and
 * base64-byte budgets; replace older omitted images with a short note so a
 * rebuild cannot dump megabytes of screenshots into a fresh cache write.
 * Always keeps the newest image when `maxCount > 0`, and stops at the first
 * older image that exceeds either budget so older images never outlive a
 * newer one.
 */
function capReplayImages(blocks: AnthropicContentBlock[]): AnthropicContentBlock[] {
  const maxCount = replayMaxImages();
  const maxBytes = replayMaxImageBytes();
  let kept = 0;
  let bytes = 0;
  let stopped = false;
  const out = new Array<AnthropicContentBlock>(blocks.length);
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i]!;
    if (block.type !== "image" || block.source.type !== "base64") {
      out[i] = block;
      continue;
    }
    const size = block.source.data.length;
    const isNewest = kept === 0 && maxCount > 0;
    const withinCount = kept < maxCount;
    const withinBytes = maxBytes === 0 || bytes + size <= maxBytes;
    if (!stopped && (isNewest || (withinCount && withinBytes))) {
      kept++;
      bytes += size;
      out[i] = block;
    } else {
      stopped = true;
      out[i] = {
        type: "text",
        text: "[image omitted from rebuilt tool step to save context/quota — re-read the file if still needed]",
      };
    }
  }
  return out;
}

function downscaleAnthropicBlocksSync(
  blocks: AnthropicContentBlock[],
): AnthropicContentBlock[] {
  return blocks.map((block) => {
    if (block.type !== "image" || block.source.type !== "base64") return block;
    const resized = maybeDownscaleBase64Image(
      block.source.data,
      block.source.media_type,
    );
    if (resized.data === block.source.data && resized.mediaType === block.source.media_type) {
      return block;
    }
    return {
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: resized.mediaType,
        data: resized.data,
      },
    };
  });
}

/**
 * A tool step as content blocks: the step's text, each call with its full
 * result and media (capped on images before resizing to protect context/quota
 * and avoid wasting subprocess time on discarded images). User messages sent
 * after the calls come separately.
 */
function toolStepBlocks(
  messages: ToolStepMessage[],
  assistantIndex: number,
  resize = true,
): { blocks: AnthropicContentBlock[]; userBlocks: AnthropicContentBlock[] } {
  const assistant = messages[assistantIndex]!;
  const blocks: AnthropicContentBlock[] = [];
  const stepText = extractTextContent(assistant.content).trim();
  if (stepText) {
    blocks.push({ type: "text", text: `Your message in that step:\n${stepText}` });
  }
  const calls = new Map(
    (assistant.tool_calls ?? []).map((call) => [call?.id, call?.function]),
  );
  const userBlocks: AnthropicContentBlock[] = [];
  const stepMessages = messages.slice(assistantIndex + 1);
  for (const [index, msg] of stepMessages.entries()) {
    if (msg?.role === "tool" && msg.tool_call_id) {
      const call = calls.get(msg.tool_call_id);
      const result = openaiContentToAnthropicBlocks(decodeToolMessageContent(msg.content), {
        resize: false,
      });
      blocks.push(
        {
          type: "text",
          text: `Result of ${call?.name ?? msg.name ?? "tool"} ${call?.arguments ?? ""} (${msg.tool_call_id}):`,
        },
        ...(result.length > 0 ? result : [{ type: "text" as const, text: "(no output)" }]),
      );
    } else if (msg && isSyntheticToolMediaAt(messages, assistantIndex + 1 + index)) {
      blocks.push(
        { type: "text", text: "Media attached to these tool results:" },
        ...openaiContentToAnthropicBlocks(msg.content, { resize: false }).filter(
          (b) => !(b.type === "text" && b.text.trim() === SYNTHETIC_TOOL_MEDIA_PROMPT),
        ),
      );
    } else if (msg?.role === "user") {
      userBlocks.push(...openaiContentToAnthropicBlocks(msg.content, { resize: false }));
    }
  }
  const capped = capReplayImages(blocks);
  if (!resize) return { blocks: capped, userBlocks };
  // Re-check the replay budget after resizing because anti-aliasing can make
  // downscaled PNGs slightly larger in bytes; keep userBlocks outside the cap.
  return {
    blocks: capReplayImages(downscaleAnthropicBlocksSync(capped)),
    userBlocks: downscaleAnthropicBlocksSync(userBlocks),
  };
}

export async function* promptAsStream(
  prompt: string | SdkUserPrompt,
): AsyncGenerator<SdkUserPrompt, void, unknown> {
  if (typeof prompt === "string") {
    yield {
      type: "user",
      message: { role: "user", content: prompt },
      parent_tool_use_id: null,
    };
    return;
  }
  yield prompt;
}

/**
 * Conversation-history transfer.
 *
 * The Agent SDK turn only receives the latest user turn; earlier context
 * comes from resuming the sticky Claude session. When no session can be
 * resumed (first claude-code turn after a model switch, lost store, deleted
 * session file), the proxy injects the serialized prior conversation instead
 * so Claude still sees the whole chat.
 */

export type ConversationHistoryMessage = {
  role?: string;
  content?: unknown;
  tool_calls?: Array<{
    id?: string;
    type?: string;
    function?: { name?: string; arguments?: string };
  }>;
  tool_call_id?: string;
  name?: string;
};

/** Default history budget — generous on purpose ("keep it big"). */
const DEFAULT_HISTORY_MAX_CHARS = 400_000;
const TOOL_RESULT_MAX_CHARS = 8_000;
const TOOL_ARGS_MAX_CHARS = 2_000;
const ATTACHMENT_NOTE = "[attachment(s) omitted from transferred history]";

export function historyMaxChars(): number {
  const raw = process.env.OPENCODE_CLAUDE_HISTORY_MAX_CHARS;
  const parsed = raw ? Number(raw) : NaN;
  return Number.isInteger(parsed) && parsed >= 0
    ? parsed
    : DEFAULT_HISTORY_MAX_CHARS;
}

function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, Math.floor(max / 2));
  const tail = text.slice(text.length - Math.floor(max / 2));
  return `${head}\n… [${text.length - max} chars omitted] …\n${tail}`;
}

function serializeHistoryMessage(
  msg: ConversationHistoryMessage,
  toolNames: ReadonlyMap<string, string>,
): string | null {
  if (!msg || typeof msg !== "object") return null;
  const role = msg.role;
  // System prompts are OpenCode-internal and huge; the Claude Code preset
  // supplies the agent system prompt instead.
  if (role === "system") return null;

  if (role === "user") {
    const text = extractTextContent(msg.content).trim();
    const hasAttach = contentHasAttachments(msg.content);
    if (!text && !hasAttach) return null;
    return `User:\n${text}${hasAttach ? `\n${ATTACHMENT_NOTE}` : ""}`.trim();
  }

  if (role === "assistant") {
    const parts: string[] = [];
    const text = extractTextContent(msg.content).trim();
    if (text) parts.push(text);
    for (const call of msg.tool_calls ?? []) {
      const name = call?.function?.name;
      if (!name) continue;
      const raw = call.function?.arguments;
      const args = typeof raw === "string" ? raw.trim() : "";
      const label = `[called tool: ${name}]`;
      parts.push(args && args !== "{}" ? `${label} ${truncateMiddle(args, TOOL_ARGS_MAX_CHARS)}` : label);
    }
    if (parts.length === 0) return null;
    return `Assistant:\n${parts.join("\n")}`;
  }

  if (role === "tool") {
    const text = extractTextContent(decodeToolMessageContent(msg.content)).trim();
    if (!text) return null;
    // OpenAI-style tool messages carry only tool_call_id; the name is on the
    // assistant's call.
    const label =
      (typeof msg.name === "string" && msg.name) ||
      (typeof msg.tool_call_id === "string" &&
        (toolNames.get(msg.tool_call_id) || msg.tool_call_id)) ||
      "tool";
    return `Tool result (${label}):\n${truncateMiddle(text, TOOL_RESULT_MAX_CHARS)}`;
  }

  return null;
}

/**
 * Messages before the latest user turn — the context Claude is missing. Ends
 * before the FIRST message of that turn: queued messages travel in the
 * prompt and must not repeat in the transcript.
 *
 * When the turn is a stand-in (the newest user message, with assistant or
 * tool output after it), that output is context too and would otherwise land
 * in neither transcript nor prompt. The prompt only repeats the user message,
 * so the transcript keeps everything in order, that message included.
 */
export function priorMessagesOf(
  messages: ConversationHistoryMessage[],
): ConversationHistoryMessage[] {
  const start = latestUserTurn(messages)[0] ?? 0;
  const answeredAfter = messages
    .slice(start + 1)
    .some((m) => m?.role === "assistant" || m?.role === "tool");
  return answeredAfter ? messages.slice() : messages.slice(0, start);
}

/**
 * Serialize prior conversation into a compact transcript, keeping the NEWEST
 * messages within the char budget (older turns are dropped first).
 */
export function buildConversationTranscript(
  messages: ConversationHistoryMessage[],
  maxChars: number = historyMaxChars(),
): string {
  if (maxChars <= 0) return "";
  const toolNames = new Map<string, string>();
  for (const msg of messages) {
    for (const call of msg?.tool_calls ?? []) {
      if (call?.id && call.function?.name) toolNames.set(call.id, call.function.name);
    }
  }
  const serialized: string[] = [];
  for (const msg of messages) {
    const line = serializeHistoryMessage(msg, toolNames);
    if (line) serialized.push(line);
  }
  if (serialized.length === 0) return "";

  const kept: string[] = [];
  let total = 0;
  let omitted = 0;
  for (let i = serialized.length - 1; i >= 0; i--) {
    const entry = serialized[i];
    if (total + entry.length > maxChars) {
      omitted = i + 1;
      break;
    }
    kept.unshift(entry);
    total += entry.length;
  }
  const header = omitted > 0 ? `[${omitted} earlier message(s) omitted]\n\n` : "";
  return header + kept.join("\n\n");
}

/**
 * Prepend a transferred-history block to a prompt. Text prompts get a plain
 * prefix; multimodal prompts get an extra leading text block so attachments
 * still reach Claude.
 *
 * `missed` marks a transcript of only the turns a resumed session never saw
 * (another model answered them, or they failed before Claude ran).
 */
export function withConversationContext(
  prompt: string | SdkUserPrompt,
  transcript: string,
  missed = false,
): string | SdkUserPrompt {
  const body = transcript.trim();
  if (!body) return prompt;
  const intro = missed
    ? "These messages were added to this chat after your last turn, without you " +
      "(for example, the user switched to another model for them). Treat them as part " +
      "of the conversation — do not re-do completed work — and respond to the user's " +
      "latest message, which follows them.\n\n"
    : "The earlier conversation of this chat is included below because the previous " +
      "Claude session could not be resumed. Treat it as established context — do not " +
      "re-do completed work — and respond to the user's latest message, which follows " +
      "the history.\n\n";
  const prefix =
    "<conversation_history>\n" +
    intro +
    body +
    "\n</conversation_history>\n\nLatest user message:\n";
  if (typeof prompt === "string") {
    return prefix + prompt;
  }
  const content = Array.isArray(prompt.message.content)
    ? prompt.message.content
    : [];
  return {
    ...prompt,
    message: {
      role: "user",
      content: [{ type: "text", text: prefix }, ...content],
    },
  };
}

/** Put a text block ahead of the prompt, keeping any image/PDF blocks. */
export function withLeadingText(
  prompt: string | SdkUserPrompt,
  text: string,
): string | SdkUserPrompt {
  if (!text) return prompt;
  if (typeof prompt === "string") return `${text}\n\n${prompt}`;
  const content = Array.isArray(prompt.message.content)
    ? prompt.message.content
    : [{ type: "text" as const, text: prompt.message.content }];
  return {
    ...prompt,
    message: { role: "user", content: [{ type: "text", text }, ...content] },
  };
}

/**
 * What Claude is told about its host: stated plainly, once, in the appended
 * runtime note. The Claude Code system prompt itself is never replaced or
 * rewritten, and it already names the model.
 */
export function buildRuntimeInstructions(): string {
  return `<runtime_info>In case you're asked: you are running in ${currentHost().name} through the Claude Code harness. No need to mention this otherwise.</runtime_info>`;
}

/**
 * Input of a chat turn that stays open while the turn runs, so a message the
 * user sends mid-turn reaches Claude as a user message (`priority: "next"`:
 * the CLI adds it after the running tool's result, as Claude Code does with a
 * message typed while a tool runs). Ends with the turn.
 */
export type TurnInput = {
  stream: AsyncGenerator<SdkUserPrompt, void, unknown>;
  /** True when the SDK takes the message; false on close or timeout. */
  push(content: string | AnthropicContentBlock[]): Promise<boolean>;
  end(): void;
  ended(): boolean;
};

const TURN_INPUT_TAKE_MS = 2000;

export function createTurnInput(first: string | SdkUserPrompt): TurnInput {
  type Entry = { prompt: SdkUserPrompt; settle: (taken: boolean) => void };
  const queue: Entry[] = [];
  let wake: (() => void) | null = null;
  let done = false;
  const notify = () => {
    wake?.();
    wake = null;
  };
  const end = () => {
    done = true;
    for (const entry of queue.splice(0)) entry.settle(false);
    notify();
  };
  const firstPrompt: SdkUserPrompt =
    typeof first === "string"
      ? { type: "user", message: { role: "user", content: first }, parent_tool_use_id: null }
      : first;
  async function* stream(): AsyncGenerator<SdkUserPrompt, void, unknown> {
    try {
      yield firstPrompt;
      while (!done) {
        const entry = queue.shift();
        if (entry) {
          entry.settle(true);
          yield entry.prompt;
          continue;
        }
        await new Promise<void>((resolve) => (wake = resolve));
      }
    } finally {
      end();
    }
  }
  return {
    stream: stream(),
    push(content) {
      if (done) return Promise.resolve(false);
      // A CLI that stops reading must not hold the tool results back.
      return new Promise<boolean>((resolve) => {
        const entry: Entry = {
          prompt: {
            type: "user",
            message: { role: "user", content },
            parent_tool_use_id: null,
            priority: "next",
          } as SdkUserPrompt,
          settle(taken) {
            clearTimeout(timer);
            resolve(taken);
          },
        };
        const timer = setTimeout(() => {
          // Withdraw the message before it goes into the tool result.
          const index = queue.indexOf(entry);
          if (index >= 0) queue.splice(index, 1);
          resolve(false);
        }, TURN_INPUT_TAKE_MS);
        timer.unref?.();
        queue.push(entry);
        notify();
      });
    },
    end,
    ended: () => done,
  };
}
