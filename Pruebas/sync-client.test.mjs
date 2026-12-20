import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";

test("la cola envía registros válidos y deja de reintentar los rechazados", async (t) => {
  const position = { sequence: 1, generation: "generation", marker: "marker" };
  const record = (id, body = "") => ({ id, title: id, body, type: "note" });
  const queue = new Map([
    ["grande", { id: "grande", opId: "1", baseVersion: 0, item: record("grande", "á".repeat(2_500_000)) }],
    ["inválida", { id: "inválida", opId: "2", baseVersion: 0, item: record("inválida") }],
    ["válida", { id: "válida", opId: "3", baseVersion: 0, item: record("válida") }],
  ]);
  const rejected = [];
  const requests = [];
  const cache = new Map();
  t.mock.method(globalThis, "fetch", async (path, init) => {
    requests.push(init.method ?? "GET");
    if (init.method !== "POST") return Response.json({ ...position, records: [] });
    const { changes } = JSON.parse(init.body);
    assert.deepEqual(changes.map((entry) => entry.opId), ["2", "3"]);
    return Response.json({
      acknowledged: [{ opId: "3", id: "válida", version: 1, record: record("válida") }],
      rejected: [{ opId: "2", error: "El registro enviado no es válido." }],
    });
  });

  const storage = {
    getOutbox: async () => [...queue.values()],
    getPendingCount: async () => queue.size,
    getSyncToken: () => "token",
    listItems: async () => [],
    saveRemoteMany: async () => {},
    applySyncSnapshot: async () => {},
    acknowledgeItem: async (entry) => { queue.delete(entry.id); },
    markSyncRejected: async (entry, reason) => {
      rejected.push(entry.id);
      queue.set(entry.id, { ...entry, failure: reason });
    },
  };
  const storageModule = "data:text/javascript," + encodeURIComponent(
    "export const { " + Object.keys(storage).join(", ") + " } = globalThis.quipuTestStorage;",
  );
  Object.defineProperty(globalThis, "quipuTestStorage", { value: storage, configurable: true });
  Object.defineProperty(globalThis, "navigator", { value: { onLine: true }, configurable: true });
  Object.defineProperty(globalThis, "localStorage", {
    value: { getItem: (key) => cache.get(key), setItem: (key, value) => cache.set(key, value) },
    configurable: true,
  });

  const source = readFileSync(new URL("../App/src/sync.ts", import.meta.url), "utf8");
  const transpiled = stripTypeScriptTypes(source.replace('"./storage"', JSON.stringify(storageModule)));
  const { syncOnce } = await import("data:text/javascript;base64," + Buffer.from(transpiled).toString("base64"));
  const result = await syncOnce();
  assert.equal(result.pending, 2);
  assert.equal(result.state, "error");
  assert.deepEqual(rejected, ["grande", "inválida"]);
  assert.deepEqual(requests.splice(0), ["GET", "POST", "GET"]);
  await syncOnce();
  assert.deepEqual(requests, ["GET"]);
  assert.equal(rejected.length, 2);
});
