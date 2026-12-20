// Calendar feed (.ics) with Quipu's reminders and tasks, so the iPhone Calendar
// can alert at their time even without a network. Calendar refreshes the feed
// whenever the iPhone reaches the PC on the home network.
import { createHash } from "node:crypto";

// The feed address uses a key derived from the sync code: it can read the
// reminders but cannot be used to change anything.
export function calendarKey(token) {
  return createHash("sha256").update("quipu-calendar:" + token).digest("hex").slice(0, 32);
}

const rrules = {
  daily: "FREQ=DAILY",
  weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  weekly: "FREQ=WEEKLY",
  monthly: "FREQ=MONTHLY",
  yearly: "FREQ=YEARLY",
};
const isDay = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isTime = (value) => typeof value === "string" && /^\d{2}:\d{2}$/.test(value);
const compactDay = (day) => day.replaceAll("-", "");
const nextDay = (day) => {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return compactDay(date.toISOString().slice(0, 10));
};
const escapeText = (text) => String(text ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// Lines longer than 75 bytes are folded as the iCalendar format requires.
function fold(line) {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts = [];
  let current = "";
  for (const char of line) {
    const limit = parts.length ? 74 : 75;
    if (Buffer.byteLength(current + char, "utf8") > limit) { parts.push(current); current = ""; }
    current += char;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

// When a reminder or task should alert: { day, time } with time empty for all-day items.
export function alertMoment(item) {
  if (!item || item.deleted || item.conflictOf || item.completed) return undefined;
  if (item.type === "task" && typeof item.reminderAt === "string" && isDay(item.reminderAt.slice(0, 10)) && isTime(item.reminderAt.slice(11, 16))) {
    return { day: item.reminderAt.slice(0, 10), time: item.reminderAt.slice(11, 16) };
  }
  if ((item.type === "task" || item.type === "reminder") && isDay(item.date)) {
    return { day: item.date, time: isTime(item.time) ? item.time : "" };
  }
  return undefined;
}

const byDay = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
// Chosen weekdays ("cada martes y jueves") and the last date of a repeat.
function ruleDetails(item) {
  let extra = "";
  if (item.recurrence === "weekly" && Array.isArray(item.repeatDays)) {
    const days = item.repeatDays.filter((day) => Number.isInteger(day) && day >= 0 && day < 7).map((day) => byDay[day]);
    if (days.length) extra += ";BYDAY=" + days.join(",");
  }
  if (isDay(item.repeatUntil)) extra += ";UNTIL=" + compactDay(item.repeatUntil) + "T235959";
  return extra;
}

export function buildCalendar(items, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Quipu//Recordatorios//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Quipu", "X-PUBLISHED-TTL:PT1H", "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
  ];
  for (const item of items) {
    const moment = alertMoment(item);
    if (!moment) continue;
    lines.push("BEGIN:VEVENT", "UID:" + item.id + "@quipu", "DTSTAMP:" + stamp,
      "SUMMARY:" + escapeText(item.title || "Sin título"));
    if (moment.time) {
      lines.push("DTSTART:" + compactDay(moment.day) + "T" + moment.time.replace(":", "") + "00", "DURATION:PT15M");
    } else {
      lines.push("DTSTART;VALUE=DATE:" + compactDay(moment.day), "DTEND;VALUE=DATE:" + nextDay(moment.day));
    }
    if (item.body) lines.push("DESCRIPTION:" + escapeText(item.body));
    lines.push("CATEGORIES:" + (item.type === "task" ? "Tarea" : "Recordatorio"));
    // Completing a recurring task creates its next occurrence as a new item, so only reminders repeat here.
    if (item.type === "reminder" && rrules[item.recurrence]) lines.push("RRULE:" + rrules[item.recurrence] + ruleDetails(item));
    // All-day items alert at 9:00 of that day; timed ones at each chosen moment before the start.
    const alerts = !moment.time || item.type !== "reminder" || !Array.isArray(item.alerts) ? [null] : item.alerts.filter((m) => Number.isInteger(m) && m >= 0).slice(0, 2);
    for (const minutes of alerts) {
      lines.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + escapeText(item.title || "Recordatorio"),
        "TRIGGER:" + (minutes === null ? (moment.time ? "PT0S" : "PT9H") : minutes ? "-PT" + minutes + "M" : "PT0S"), "END:VALARM");
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
