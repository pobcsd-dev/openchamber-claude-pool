/** Closing a completed Node response must leave its bridge reader alone. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { serve } from "../src/node-serve.ts";

const nativeServe = Bun.serve;
const createServer = http.createServer;
let cancelled = 0;
let handle: http.RequestListener;
try {
  // Bun's own node:http listen() requires Bun.serve. Capture the adapter's
  // handler instead so both kinds of close can be exercised deterministically.
  (Bun as any).serve = undefined;
  http.createServer = ((listener: http.RequestListener) => {
    handle = listener;
    return Object.assign(new EventEmitter(), { listen: (_port: number, _host: string, ready: () => void) => ready() });
  }) as typeof http.createServer;
  await serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 0,
    fetch() {
      const response = new Response("finished");
      const reader = response.body!.getReader();
      reader.cancel = async () => { cancelled++; };
      Object.assign(response.body!, { getReader: () => reader });
      return response;
    },
  });
} finally {
  Bun.serve = nativeServe;
  http.createServer = createServer;
}
for (const writableFinished of [true, false]) {
  const res = Object.assign(new EventEmitter(), {
    writableFinished, writeHead() {}, write: () => true, end() { this.emit("close"); },
  });
  await handle!({ headers: {} } as http.IncomingMessage, res as unknown as http.ServerResponse);
  assert.equal(cancelled, writableFinished ? 0 : 1);
}
