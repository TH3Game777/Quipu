import { unzipSync } from "fflate";
import ICAL from "ical.js";
import type { PlannerItem } from "./storage";

const MAX_BYTES = 40 * 1024 * 1024;
const MAX_OCCURRENCES = 50_000;

export interface CalendarImport {
  events: PlannerItem[];
  duplicates: number;
  skipped: number;
  recurrenceLimit?: string;
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function wallDate(time: ICAL.Time) {
  return `${String(time.year).padStart(4, "0")}-${pad(time.month)}-${pad(time.day)}`;
}

function wallTime(time: ICAL.Time) {
  return `${pad(time.hour)}:${pad(time.minute)}`;
}

function dateParts(format: Intl.DateTimeFormat, date: Date) {
  const parts = new Map(format.formatToParts(date).map(({ type, value }) => [type, value]));
  return {
    date: `${parts.get("year")!.padStart(4, "0")}-${parts.get("month")}-${parts.get("day")}`,
    time: `${parts.get("hour")}:${parts.get("minute")}`,
  };
}

function registerMissingZones(calendar: ICAL.Component, components: ICAL.Component[]) {
  const zonedProperties = ["dtstart", "dtend", "recurrence-id", "rdate", "exdate"];
  const missing = new Set<string>();
  for (const component of components) {
    for (const name of zonedProperties) {
      for (const property of component.getAllProperties(name)) {
        const tzid = property.getParameter("tzid");
        if (typeof tzid === "string" && !calendar.getTimeZoneByID(tzid) && !ICAL.TimezoneService.has(tzid)) {
          missing.add(tzid);
        }
      }
    }
  }
  for (const tzid of missing) {
    try {
      const format = new Intl.DateTimeFormat("en", { timeZone: tzid, timeZoneName: "longOffset" });
      const zone = new ICAL.Timezone({ tzid });
      const offsetAt = (ms: number) => {
        const offset = format.formatToParts(ms).find(({ type }) => type === "timeZoneName")?.value ?? "GMT";
        if (offset === "GMT") return 0;
        const [hours, minutes, seconds] = offset.slice(4).split(":").map(Number);
        return (offset[3] === "-" ? -1 : 1) * (hours * 3600 + minutes * 60 + (seconds ?? 0));
      };
      zone.utcOffset = (time) => {
        const wall = Date.parse(`${wallDate(time)}T${wallTime(time)}:${pad(time.second)}Z`);
        const first = offsetAt(wall - 86_400_000);
        const instant = wall - first * 1000;
        const second = offsetAt(instant);
        // Keep the offset before a clock change for an ambiguous or skipped local time.
        return offsetAt(wall - second * 1000) === second && offsetAt(instant) !== first ? second : first;
      };
      ICAL.TimezoneService.register(zone);
      missing.delete(tzid);
    } catch {
      // Report events with unknown time zones instead of silently changing their hours.
    }
  }
  return missing;
}

function recurrenceKey(time: ICAL.Time) {
  if (time.isDate || time.zone === ICAL.Timezone.localTimezone) return time.toString();
  return String(time.toUnixTime());
}

function isCancelled(component: ICAL.Component) {
  return component.getFirstPropertyValue("status") === "CANCELLED";
}

function toItem(
  event: ICAL.Event,
  start: ICAL.Time,
  end: ICAL.Time,
  id: string,
  format: Intl.DateTimeFormat,
  now: string,
): PlannerItem {
  const display = (time: ICAL.Time) => {
    if (time.isDate) return { date: wallDate(time), time: "" };
    if (time.zone === ICAL.Timezone.localTimezone) return { date: wallDate(time), time: wallTime(time) };
    return dateParts(format, time.toJSDate());
  };
  const first = display(start);
  const last = display(end);
  return {
    id, type: "event", title: event.summary?.trim() || "Evento sin título",
    body: event.description || "", location: event.location || undefined,
    date: first.date, time: first.time, endTime: last.time,
    endDate: last.date > first.date ? last.date : undefined,
    createdAt: now, updatedAt: now, serverVersion: 0, tags: [],
  };
}

function eventSignature(item: PlannerItem) {
  const title = item.title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  return JSON.stringify([title, item.date, item.time || "", item.endDate || "", item.endTime || ""]);
}

function importedEventSignature(item: PlannerItem) {
  const location = (item.location ?? "").normalize("NFC").trim();
  const body = item.body.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if (!item.date || (!location && !body)) return undefined;
  return JSON.stringify([eventSignature({ ...item, endDate: item.endDate || item.date }), location, body]);
}

export function newCalendarEvents(imported: PlannerItem[], saved: PlannerItem[]) {
  const identities = new Set(saved.map((item) => item.id));
  const manual = new Set<string>();
  const knownImports = new Set<string>();
  for (const item of saved) {
    if (item.type !== "event" || item.deleted) continue;
    if (item.id.startsWith("ical:")) {
      if (item.conflictOf) continue;
      const signature = importedEventSignature(item);
      if (signature) knownImports.add(signature);
    } else manual.add(eventSignature(item));
  }
  return imported.filter((item) => {
    if (identities.has(item.id) || manual.has(eventSignature(item))) return false;
    const signature = importedEventSignature(item);
    if (signature && knownImports.has(signature)) return false;
    identities.add(item.id);
    if (signature) knownImports.add(signature);
    return true;
  });
}

function readCalendars(name: string, bytes: Uint8Array) {
  if (bytes.length > MAX_BYTES) throw new Error("El archivo supera los 40 MB. Exporta los calendarios por separado.");
  const decode = (data: Uint8Array) => new TextDecoder().decode(data);
  if (/\.ics$/i.test(name)) return [decode(bytes)];
  if (!/\.zip$/i.test(name)) throw new Error("Selecciona un archivo .ics o .zip de calendario.");
  let total = 0;
  const contents = unzipSync(bytes, { filter: (entry) => {
    if (!/\.ics$/i.test(entry.name) || entry.name.startsWith("__MACOSX/")) return false;
    total += entry.originalSize;
    if (total > MAX_BYTES) throw new Error("El ZIP contiene más de 40 MB de calendarios. Impórtalos por separado.");
    return true;
  } });
  const calendars = Object.values(contents).map(decode);
  if (!calendars.length) throw new Error("El ZIP no contiene archivos .ics.");
  return calendars;
}

export function parseCalendarImport(
  name: string,
  bytes: Uint8Array,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  now = new Date(),
): CalendarImport {
  const result: CalendarImport = { events: [], skipped: 0, duplicates: 0 };
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const horizon = new Date(now);
  horizon.setUTCFullYear(horizon.getUTCFullYear() + 2);
  const limit = horizon.toISOString().slice(0, 10);
  const events = new Map<string, PlannerItem>();
  let expanded = 0;

  for (const source of readCalendars(name, bytes)) {
    const calendar = ICAL.Component.fromString(source);
    if (calendar.name !== "vcalendar") throw new Error("El archivo no contiene un calendario válido.");
    const components = calendar.getAllSubcomponents("vevent");
    const missingZones = registerMissingZones(calendar, components);
    const groups = new Map<string, Map<string, ICAL.Event>>();

    for (const component of components) {
      try {
        const event = new ICAL.Event(component, { exceptions: [] });
        if (!event.uid || (!isCancelled(component) && !event.startDate)) throw new Error("Falta UID o fecha.");
        if (component.getAllProperties().some((prop) => missingZones.has(String(prop.getParameter("tzid"))))) {
          throw new Error("Zona horaria desconocida.");
        }
        const group = groups.get(event.uid) ?? new Map();
        const key = event.recurrenceId ? recurrenceKey(event.recurrenceId) : "";
        const prior = group.get(key);
        if (prior) result.duplicates++;
        if (!prior || (event.sequence ?? 0) >= (prior.sequence ?? 0)) group.set(key, event);
        groups.set(event.uid, group);
      } catch {
        result.skipped++;
      }
    }

    for (const [uid, group] of groups) {
      const master = group.get("");
      if (master && isCancelled(master.component)) continue;
      const included = new Set<string>();
      const add = (key: string, event: ICAL.Event, start: ICAL.Time, end: ICAL.Time) => {
        included.add(key);
        if (isCancelled(event.component)) return;
        if (++expanded > MAX_OCCURRENCES) throw new RangeError("El archivo contiene más de 50.000 fechas. Importa los calendarios por separado.");
        const id = "ical:" + JSON.stringify([uid, key]);
        if (events.has(id)) {
          result.duplicates++;
          return;
        }
        try {
          events.set(id, toItem(event, start, end, id, format, now.toISOString()));
        } catch {
          result.skipped++;
        }
      };

      if (master?.isRecurring()) {
        for (const [key, exception] of group) {
          if (key) master.relateException(exception);
        }
        const openEnded = master.component.getAllProperties("rrule").some((prop) => {
          const rule = prop.getFirstValue() as ICAL.Recur;
          return !rule.count && !rule.until;
        });
        const iterator = master.iterator();
        for (let occurrence = iterator.next(); occurrence; occurrence = iterator.next()) {
          if (openEnded && wallDate(occurrence) > limit && occurrence.compare(master.startDate) > 0) {
            result.recurrenceLimit = limit;
            break;
          }
          const key = recurrenceKey(occurrence);
          if (included.has(key)) continue;
          const exception = group.get(key);
          if (exception && isCancelled(exception.component)) {
            included.add(key);
            continue;
          }
          const detail = master.getOccurrenceDetails(occurrence);
          add(key, detail.item, detail.startDate, detail.endDate);
        }
      } else if (master) {
        add("", master, master.startDate, master.endDate);
      }

      for (const [key, event] of group) {
        if (key && !included.has(key) && !isCancelled(event.component)) {
          add(key, event, event.startDate, event.endDate);
        }
      }
    }
  }
  result.events = [...events.values()].sort((a, b) => a.date!.localeCompare(b.date!));
  return result;
}
