import { puertoLibre } from "./puerto.mjs";
// Pruebas del servidor de sincronización. Cada prueba arranca el servidor real
// en una carpeta temporal, así nunca toca data/ del proyecto.
// Ejecutar con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const serverFile = resolve(fileURLToPath(import.meta.url), "..", "..", "App", "server", "index.mjs");
const token = "prueba-codigo-sincronizacion";

async function startServer(dir) {
  const port = await puertoLibre();
  const child = spawn(process.execPath, [serverFile], { cwd: dir, windowsHide: true, env: { ...process.env, QUIPU2_TEST_PORT: String(port), QUIPU2_TEST_DATA: join(dir, "data") }, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(base + "/api/health")).ok) break; } catch { /* still starting */ }
    await new Promise((done) => setTimeout(done, 50));
  }
  const call = async (path, body) => {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", "X-Sync-Token": token },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  const stop = () => new Promise((done) => { child.once("exit", done); child.kill(); });
  return { call, stop, base };
}

async function withServer(run) {
  const dir = mkdtempSync(join(tmpdir(), "quipu-test-"));
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(dir, "data"));
  writeFileSync(join(dir, "data", "sync.token"), token);
  const server = await startServer(dir);
  try { await run(server, dir); } finally { await server.stop(); rmSync(dir, { recursive: true, force: true }); }
}

const task = (fields = {}) => ({ id: "t1", type: "task", title: "Comprar pan", body: "", tags: [], createdAt: "2026-11-23T10:00:00.000Z",
  updatedAt: "2026-11-23T10:00:00.000Z", serverVersion: 0, completed: false, ...fields });
let op = 0;
const send = (call, item, baseVersion, base) => call("/api/sync", { changes: [{ opId: "op-" + ++op, baseVersion, item, base }] })
  .then((response) => response.body.acknowledged[0]);

test("guarda un elemento nuevo y lo devuelve al pedir cambios", () => withServer(async ({ call }) => {
  assert.deepEqual(await send(call, task(), 0), { id: "t1", version: 1 });
  const { body } = await call("/api/sync?since=0");
  assert.equal(body.records.length, 1);
  assert.equal(body.records[0].title, "Comprar pan");
}));

test("rechaza peticiones sin el código de sincronización", () => withServer(async ({ base }) => {
  assert.equal((await fetch(base + "/api/sync?since=0")).status, 401);
  assert.equal((await fetch(base + "/api/sync?since=0", { headers: { "X-Sync-Token": "otro" } })).status, 401);
}));

test("repetir el mismo envío no crea otra versión", () => withServer(async ({ call }) => {
  const change = { opId: "repetido", baseVersion: 0, item: task() };
  const first = await call("/api/sync", { changes: [change] });
  const again = await call("/api/sync", { changes: [change] });
  assert.deepEqual(again.body.acknowledged, first.body.acknowledged);
  assert.equal((await call("/api/sync?since=0")).body.records.length, 1);
}));

test("une cambios simultáneos en campos distintos", () => withServer(async ({ call }) => {
  const base = { ...task(), serverVersion: 1 };
  await send(call, task(), 0);
  await send(call, { ...base, title: "Comprar pan integral" }, 1, base);
  const ack = await send(call, { ...base, completed: true }, 1, base);
  assert.equal(ack.conflictId, undefined);
  assert.equal(ack.merged, true);
  const latest = (await call("/api/sync?since=0")).body.records.at(-1);
  assert.equal(latest.title, "Comprar pan integral");
  assert.equal(latest.completed, true);
  assert.equal(latest.serverVersion, 3);
}));

test("guarda una copia cuando dos equipos cambian el mismo campo", () => withServer(async ({ call }) => {
  const base = { ...task(), serverVersion: 1 };
  await send(call, task(), 0);
  await send(call, { ...base, title: "Pan integral" }, 1, base);
  const ack = await send(call, { ...base, title: "Pan blanco" }, 1, base);
  assert.ok(ack.conflictId);
  const titles = (await call("/api/sync?since=0")).body.records.map((item) => item.title);
  assert.ok(titles.includes("Pan blanco (copia en conflicto)"));
}));

test("guarda una copia si un equipo borró lo que el otro editó", () => withServer(async ({ call }) => {
  const base = { ...task(), serverVersion: 1 };
  await send(call, task(), 0);
  await send(call, { ...base, deleted: true }, 1, base);
  assert.ok((await send(call, { ...base, completed: true }, 1, base)).conflictId);
}));

test("sin punto de partida se mantiene la copia en conflicto (equipos con la versión anterior)", () => withServer(async ({ call }) => {
  const base = { ...task(), serverVersion: 1 };
  await send(call, task(), 0);
  await send(call, { ...base, title: "Pan integral" }, 1, base);
  assert.ok((await send(call, { ...base, completed: true }, 1)).conflictId);
}));

test("descarga los cambios por partes", () => withServer(async ({ call }) => {
  for (let index = 0; index < 5; index++) await send(call, task({ id: "t" + index }), 0);
  const ids = [];
  let since = 0;
  for (;;) {
    const { body } = await call(`/api/sync?limit=2&since=${since}`);
    ids.push(...body.records.map((item) => item.id));
    since = body.sequence;
    if (!body.more) break;
  }
  assert.deepEqual(ids, ["t0", "t1", "t2", "t3", "t4"]);
  assert.equal(since, 5);
}));

test("al arrancar respalda la base y compacta el historial", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quipu-test-"));
  const { mkdirSync, readdirSync } = await import("node:fs");
  mkdirSync(join(dir, "data"));
  writeFileSync(join(dir, "data", "sync.token"), token);
  try {
    let server = await startServer(dir);
    await send(server.call, task(), 0);
    await send(server.call, task({ serverVersion: 1, title: "v2" }), 1);
    await send(server.call, task({ serverVersion: 2, title: "v3" }), 2);
    assert.equal((await server.call("/api/sync?since=0")).body.records.length, 3);
    await server.stop();
    rmSync(join(dir, "data", "backups"), { recursive: true, force: true });
    server = await startServer(dir);
    const { body } = await server.call("/api/sync?since=0");
    assert.deepEqual(body.records.map((item) => item.title), ["v3"]);
    assert.equal(readdirSync(join(dir, "data", "backups")).length, 1);
    await server.stop();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("sirve el calendario solo con la clave correcta", () => withServer(async ({ call, base }) => {
  await send(call, task({ type: "reminder", date: "2026-11-24", time: "08:00" }), 0);
  const { body } = await call("/api/calendar-link");
  const feed = await fetch(base + body.path);
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get("content-type"), /text\/calendar/);
  assert.match(await feed.text(), /DTSTART:20261124T080000/);
  assert.equal((await fetch(base + "/api/calendar/" + "0".repeat(32) + ".ics")).status, 404);
}));


test("un registro inválido no impide confirmar los demás", () => withServer(async ({ call }) => {
  const { body: position } = await call("/api/sync?since=0");
  const { status, body } = await call("/api/sync", { position, changes: [
    { opId: "invalid", item: { id: "incompleto" }, baseVersion: 0 },
    { opId: "valid", item: task(), baseVersion: 0 },
  ] });
  assert.equal(status, 200);
  assert.deepEqual(body.rejected.map((entry) => entry.opId), ["invalid"]);
  assert.equal(body.acknowledged[0].opId, "valid");
  assert.equal(body.acknowledged[0].record.id, "t1");
}));

test("detecta un respaldo restaurado incluso si el PC reutilizó el número del último cambio", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quipu-restore-test-"));
  const { mkdirSync, copyFileSync, readdirSync } = await import("node:fs");
  const data = join(dir, "data");
  mkdirSync(data);
  writeFileSync(join(data, "sync.token"), token);
  const server = await startServer(dir);
  let before;
  try {
    await send(server.call, task({ title: "Versión antes de restaurar" }), 0);
    before = (await server.call("/api/sync?since=0")).body;
  } finally { await server.stop(); }
  const backups = join(data, "backups");
  // Un respaldo debe abrirse sin los archivos auxiliares de la base anterior.
  const recovery = mkdtempSync(join(dir, "quipu-restore-clean-"));
  const clean = join(recovery, "data");
  mkdirSync(clean);
  writeFileSync(join(clean, "sync.token"), token);
  copyFileSync(join(backups, readdirSync(backups)[0]), join(clean, "planner.sqlite"));
  const restored = await startServer(recovery);
  try {
    await send(restored.call, task({ title: "Cambio después de restaurar" }), 0);
    const fresh = (await restored.call("/api/sync?since=0")).body;
    assert.equal(fresh.sequence, before.sequence);
    assert.equal(fresh.generation, before.generation);
    assert.notEqual(fresh.marker, before.marker);
    const stale = (await restored.call("/api/sync?" + new URLSearchParams({
      since: String(before.sequence), generation: before.generation, marker: before.marker,
    }))).body;
    assert.equal(stale.reset, true);
    assert.equal((await restored.call("/api/sync", { position: before, changes: [] })).status, 409);
  } finally {
    await restored.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dos dispositivos completan una ocurrencia sin duplicar la siguiente", () => withServer(async ({ call }) => {
  const { recurringSuccessor } = await import("../App/src/recurrence.ts");
  const first = task({ date: "2026-01-31", recurrence: "monthly" });
  await send(call, first, 0);
  const base = { ...first, serverVersion: 1 };
  const nowPc = "2026-01-31T15:00:00.000Z";
  const nowPhone = "2026-01-31T15:01:00.000Z";
  await send(call, { ...base, completed: true, completedAt: nowPc }, 1, base);
  const second = await send(call, { ...base, completed: true, completedAt: nowPhone }, 1, base);
  assert.equal(second.conflictId, undefined);
  const nextPc = recurringSuccessor(base, nowPc);
  const nextPhone = recurringSuccessor(base, nowPhone);
  const opId = "recurrence-create:" + nextPc.id;
  for (const item of [nextPc, nextPhone]) {
    const { status } = await call("/api/sync", { changes: [{ opId, baseVersion: 0, item }] });
    assert.equal(status, 200);
  }
  const records = (await call("/api/sync?since=0")).body.records;
  assert.equal(records.filter((item) => item.id === nextPc.id).length, 1);
  assert.equal(records.filter((item) => item.date === "2026-02-28").length, 1);
}));
