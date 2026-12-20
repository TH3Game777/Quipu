import { puertoLibre } from "./puerto.mjs";
// Pruebas de lo que aprende la transcripción: correcciones y vocabulario personal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { applyCorrections, learnFrom, promptFor } from "../App/server/voice-learning.mjs";

test("aprende solo las palabras que cambiaron", () => {
  assert.deepEqual(learnFrom("Cita con la doctora Broma mañana.", "Cita con la doctora Bruma mañana."), [{ wrong: "broma", right: "Bruma" }]);
  assert.deepEqual(learnFrom("Hola a todos", "Hola, a todos."), []);
  assert.deepEqual(learnFrom("Comprar pan y leche", "Comprar pan"), []);
  assert.deepEqual(learnFrom("y la", "y el"), []);
});

test("aplica las correcciones con palabras completas, sin importar tildes ni mayúsculas", () => {
  const fixes = [{ wrong: "broma", right: "Bruma" }, { wrong: "fisio terapia", right: "fisioterapia" }, { wrong: "quipo", right: "Quipu" }];
  assert.equal(applyCorrections("Broma dijo: fisio terapia el lunes. Equipo de quipo.", fixes), "Bruma dijo: fisioterapia el lunes. Equipo de Quipu.");
});

test("el vocabulario va primero y sin repetidos", () => {
  assert.equal(promptFor("Quipu\nBruma", [{ right: "bruma" }, { right: "Prisma" }]),
    "Nota personal en español de Colombia. Palabras frecuentes: Quipu, Bruma, Prisma.");
});

test("guarda una transcripción corregida y aprende de ella", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quipu-voz-test-"));
  mkdirSync(join(dir, "data"));
  writeFileSync(join(dir, "data", "sync.token"), "tok");
  const port = await puertoLibre();
  const server = resolve(fileURLToPath(import.meta.url), "..", "..", "App", "server", "index.mjs");
  const child = spawn(process.execPath, [server], { cwd: dir, windowsHide: true, env: { ...process.env, QUIPU2_TEST_PORT: String(port), QUIPU2_TEST_DATA: join(dir, "data") }, stdio: "ignore" });
  const base = "http://127.0.0.1:" + port;
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(base + "/api/health")).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 50)); }
    const id = "11111111-2222-4333-8444-555555555555";
    const put = await fetch(base + "/api/note-audio/" + id, { method: "PUT", body: new Uint8Array([1, 2, 3]), headers: {
      "X-Sync-Token": "tok", "Content-Type": "audio/mp4", "X-Note-Id": "n1", "X-Audio-Duration": "1000", "X-Audio-Created": "2026-11-23T10:00:00.000Z" } });
    assert.equal(put.status, 201);
    const db = new DatabaseSync(join(dir, "data", "planner.sqlite"));
    db.prepare("UPDATE note_audio SET status='ready', segments=? WHERE id=?").run(JSON.stringify([{ startMs: 0, endMs: 900, text: "Llamar a la doctora Broma" }]), id);
    db.close();
    const headers = { "X-Sync-Token": "tok", "Content-Type": "application/json" };
    const fixed = await fetch(base + "/api/note-audio/" + id + "/segments", { method: "PUT", headers, body: JSON.stringify({ segments: [{ text: "Llamar a la doctora Bruma" }] }) }).then((r) => r.json());
    assert.equal(fixed.segments[0].text, "Llamar a la doctora Bruma");
    assert.equal(fixed.segments[0].endMs, 900);
    assert.deepEqual(fixed.learned, [{ wrong: "broma", right: "Bruma" }]);
    const state = await fetch(base + "/api/note-audio/learning", { headers }).then((r) => r.json());
    assert.equal(state.corrections[0].right, "Bruma");
    const saved = await fetch(base + "/api/note-audio/learning", { method: "PUT", headers, body: JSON.stringify({ vocabulary: "Quipu", corrections: [] }) }).then((r) => r.json());
    assert.deepEqual(saved, { vocabulary: "Quipu", corrections: [] });
  } finally {
    await new Promise((done) => { child.once("exit", done); child.kill(); });
    rmSync(dir, { recursive: true, force: true });
  }
});
