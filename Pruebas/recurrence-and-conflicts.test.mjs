import assert from "node:assert/strict";
import { test } from "node:test";
import { recurringSuccessor } from "../App/src/recurrence.ts";
import { rebasePending } from "../App/src/syncRecords.ts";

const now = "2026-01-31T15:00:00.000Z";
const item = {
  id: "registro", type: "task", title: "Registro de prueba", body: "Enviado",
  tags: [], createdAt: now, updatedAt: now, serverVersion: 1,
};

test("una serie mensual vuelve al día original después de un mes corto", () => {
  const start = { ...item, date: "2026-01-31", recurrence: "monthly" };
  const feb = recurringSuccessor(start, now);
  const mar = recurringSuccessor(feb, now);
  assert.equal(feb.date, "2026-02-28");
  assert.equal(mar.date, "2026-03-31");
  assert.equal(recurringSuccessor(start, "2026-01-31T16:00:00Z").id, feb.id);
});

test("una serie anual conserva el 29 de febrero del primer año", () => {
  let next = { ...item, date: "2024-02-29", recurrence: "yearly" };
  for (const date of ["2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]) {
    next = recurringSuccessor(next, now);
    assert.equal(next.date, date);
  }
});

test("los cambios escritos durante un conflicto quedan en cola sobre la copia del PC", () => {
  const sent = { id: item.id, opId: "sent", baseVersion: 1, item };
  const pending = { ...sent, opId: "new", item: { ...item, body: "Escrito mientras se enviaba" } };
  const copy = { ...item, id: "copia", conflictOf: item.id, title: item.title + " (copia en conflicto)" };
  const rebased = rebasePending(sent, pending, {
    id: item.id, opId: sent.opId, version: 2, conflictId: copy.id, conflictVersion: 1, record: copy,
  }, "rebased");
  assert.equal(rebased.id, copy.id);
  assert.equal(rebased.opId, "rebased");
  assert.equal(rebased.item.body, pending.item.body);
  assert.equal(rebased.item.title, copy.title);
  assert.equal(rebased.item.conflictOf, item.id);
  assert.equal(rebased.base, copy);
});

test("al confirmar una fusión se conservan los campos nuevos de ambos equipos", () => {
  const sent = { id: item.id, opId: "sent", baseVersion: 1, item };
  const pending = { ...sent, opId: "new", item: { ...item, body: "Edición posterior" } };
  const server = { ...item, serverVersion: 3, tags: ["En el otro equipo"] };
  const rebased = rebasePending(sent, pending, {
    id: item.id, opId: sent.opId, version: 3, record: server,
  }, "rebased");
  assert.equal(rebased.item.body, pending.item.body);
  assert.deepEqual(rebased.item.tags, server.tags);
  assert.equal(rebased.baseVersion, 3);
});
