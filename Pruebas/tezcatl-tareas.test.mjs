import { puertoLibre } from "./puerto.mjs";
// Pruebas de las tareas que llegan desde Tezcatl. Arrancan el servidor real en una carpeta temporal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const serverFile = resolve(fileURLToPath(import.meta.url), "..", "..", "App", "server", "index.mjs");
const token = "prueba-codigo-sincronizacion";

async function withServer(run) {
  const dir = mkdtempSync(join(tmpdir(), "quipu-tezcatl-"));
  mkdirSync(join(dir, "data"));
  writeFileSync(join(dir, "data", "sync.token"), token);
  const port = await puertoLibre();
  const child = spawn(process.execPath, [serverFile], { cwd: dir, windowsHide: true, env: { ...process.env, QUIPU2_TEST_PORT: String(port), QUIPU2_TEST_DATA: join(dir, "data") }, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base + "/api/health")).ok) break; } catch {} await new Promise((d) => setTimeout(d, 50)); }
  const call = async (path, body) => {
    const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", "X-Sync-Token": token }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  try { await run(call); } finally { await new Promise((d) => { child.once("exit", d); child.kill(); }); rmSync(dir, { recursive: true, force: true }); }
}
let op = 0;
const rutina = (id, title, group, startTime, endTime) => ({ id, type: "tracker", title, tags: [], body: "", createdAt: "2026-11-20T10:00:00.000Z", updatedAt: "2026-11-20T10:00:00.000Z",
  tracker: { start: "2026-11-20", group, kind: "routine", weekdays: [0, 1, 2, 3, 4, 5, 6], tasks: [{ id: id + "-t", title, startTime, endTime }] } });
const guardar = (call, item) => call("/api/sync", { changes: [{ opId: "op-" + ++op, baseVersion: 0, item }] });
// El historial puede traer varias versiones del mismo elemento: se queda la última.
const registros = async (call) => [...new Map((await call("/api/sync?since=0")).body.records.map((x) => [x.id, x])).values()];

test("marca la rutina de la franja más cercana y une los grupos de aseo", () => withServer(async (call) => {
  await guardar(call, rutina("des", "Lavar loza del desayuno", "Aseo apto", "08:00", "10:00"));
  await guardar(call, rutina("alm", "Lavar loza", "Aseo apartamento", "12:30", "14:00"));
  const r = await call("/api/integrations/tezcatl/tareas", { tareas: [{ id: "s1", tarea: "Lavar loza", grupo: "Aseo hogar", dia: "2026-11-26", hora: "13:10", minutos: 18 }] });
  assert.equal(r.status, 200);
  assert.equal(r.body.resultados[0].estado, "registrada");
  assert.equal(r.body.resultados[0].rutina, "Lavar loza");
  const todo = await registros(call);
  const log = todo.find((x) => x.id === "tracker-log:alm:2026-11-26:alm-t");
  assert.equal(log.trackerEntry.value, 1);
  assert.equal(log.body, "18 min · Tezcatl");
  assert.ok(todo.filter((x) => x.type === "tracker").every((x) => x.tracker.group === "Aseo hogar"));
  // Repetir el mismo envío no suma dos veces.
  await call("/api/integrations/tezcatl/tareas", { tareas: [{ id: "s1", tarea: "Lavar loza", grupo: "Aseo hogar", dia: "2026-11-26", hora: "13:10", minutos: 18 }] });
  assert.equal((await registros(call)).find((x) => x.id === log.id).body, "18 min · Tezcatl");
}));

test("crea la tarea una sola vez si no existe y no la recrea si se borra", () => withServer(async (call) => {
  const enviar = (id) => call("/api/integrations/tezcatl/tareas", { tareas: [{ id, tarea: "Lavandería", grupo: "Aseo hogar", dia: "2026-11-26", hora: "09:00", minutos: 40 }] });
  const r = await enviar("a");
  assert.equal(r.body.resultados[0].estado, "creada");
  let rutinas = (await registros(call)).filter((x) => x.type === "tracker");
  assert.equal(rutinas.length, 1);
  assert.equal(rutinas[0].tracker.group, "Aseo hogar");
  assert.equal((await enviar("b")).body.resultados[0].estado, "registrada");
  rutinas = (await registros(call)).filter((x) => x.type === "tracker");
  assert.equal(rutinas.length, 1, "no se duplica");
  const borrada = { ...rutinas[0], deleted: true };
  await call("/api/sync", { changes: [{ opId: "op-borrar", baseVersion: rutinas[0].serverVersion, item: borrada }] });
  assert.equal((await enviar("c")).body.resultados[0].estado, "omitida");
}));

test("rechaza entradas no válidas", () => withServer(async (call) => {
  assert.equal((await call("/api/integrations/tezcatl/tareas", { tareas: [{ id: "x", tarea: "", dia: "2026-11-26", hora: "09:00", minutos: 5 }] })).status, 400);
}));
