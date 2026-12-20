// Pruebas del calendario suscribible del iPhone. Ejecutar con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { alertMoment, buildCalendar, calendarKey } from "../App/server/calendar-feed.mjs";

const base = { title: "Pagar luz", body: "", tags: [], createdAt: "", updatedAt: "", serverVersion: 1 };

test("un recordatorio con hora avisa a esa hora", () => {
  const ics = buildCalendar([{ ...base, id: "r1", type: "reminder", date: "2026-11-24", time: "08:30" }], new Date("2026-11-23T12:00:00Z"));
  assert.match(ics, /DTSTART:20261124T083000\r\n/);
  assert.match(ics, /TRIGGER:PT0S/);
  assert.match(ics, /SUMMARY:Pagar luz/);
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n") && ics.endsWith("END:VCALENDAR\r\n"));
});

test("sin hora es de todo el día y avisa a las 9:00", () => {
  const ics = buildCalendar([{ ...base, id: "r1", type: "reminder", date: "2026-11-30" }]);
  assert.match(ics, /DTSTART;VALUE=DATE:20261130\r\nDTEND;VALUE=DATE:20261201/);
  assert.match(ics, /TRIGGER:PT9H/);
});

test("una tarea usa su hora de aviso", () => {
  assert.deepEqual(alertMoment({ ...base, id: "t1", type: "task", date: "2026-11-24", reminderAt: "2026-11-24T07:15" }), { day: "2026-11-24", time: "07:15" });
});

test("omite completados, borrados, copias en conflicto, eventos y sin fecha", () => {
  const ics = buildCalendar([
    { ...base, id: "a", type: "reminder", date: "2026-11-24", completed: true },
    { ...base, id: "b", type: "reminder", date: "2026-11-24", deleted: true },
    { ...base, id: "c", type: "reminder", date: "2026-11-24", conflictOf: "x" },
    { ...base, id: "d", type: "event", date: "2026-11-24", time: "10:00" },
    { ...base, id: "e", type: "task" },
  ]);
  assert.doesNotMatch(ics, /BEGIN:VEVENT/);
});

test("los recordatorios que se repiten llevan su regla", () => {
  assert.match(buildCalendar([{ ...base, id: "r", type: "reminder", date: "2026-11-24", recurrence: "weekdays" }]), /RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR/);
});

test("escapa el texto y parte las líneas largas", () => {
  const ics = buildCalendar([{ ...base, id: "r", type: "reminder", date: "2026-11-24", title: "Comprar pan, leche; huevos " + "ñ".repeat(60) }]);
  assert.match(ics, /SUMMARY:Comprar pan\\, leche\; huevos/);
  for (const line of ics.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75);
});

test("la clave del calendario no revela el código de sincronización", () => {
  const key = calendarKey("codigo-secreto");
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.ok(!key.includes("codigo"));
});

test("respeta los días elegidos, la fecha final y los avisos antes", () => {
  const ics = buildCalendar([{ ...base, id: "r", type: "reminder", date: "2026-11-24", time: "07:00", recurrence: "weekly", repeatDays: [1, 3], repeatUntil: "2026-12-31", alerts: [15, 1440] }]);
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261231T235959/);
  assert.match(ics, /TRIGGER:-PT15M/);
  assert.match(ics, /TRIGGER:-PT1440M/);
  const silent = buildCalendar([{ ...base, id: "s", type: "reminder", date: "2026-11-24", time: "07:00", alerts: [] }]);
  assert.doesNotMatch(silent, /VALARM/);
});
