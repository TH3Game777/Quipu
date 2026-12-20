import type { PlannerItem } from "./storage";

// Repeats are stored once and shown on every date they fall on, so a weekly event
// or a monthly reminder appears in every week and month of the calendar.
export const repeatOptions = [
  ["none", "Nunca"],
  ["daily", "Cada día"],
  ["weekdays", "Días laborables"],
  ["weekly", "Cada semana"],
  ["monthly", "Cada mes"],
  ["yearly", "Cada año"],
] as const;

export const weekdayLetters = ["L", "M", "X", "J", "V", "S", "D"];
export const weekdayNames = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

const parts = (key: string) => key.split("-").map(Number);
const daysIn = (year: number, month: number) => new Date(year, month, 0).getDate();
/** 0 = Monday … 6 = Sunday. */
export function weekdayOf(key: string) {
  const [y, m, d] = parts(key);
  return (new Date(y, m - 1, d).getDay() + 6) % 7;
}

export function repeats(item: PlannerItem) {
  return Boolean(item.recurrence && item.recurrence !== "none" && item.recurrence !== "external");
}

/** True when a repeating item falls on this date (the first date included). */
export function occursOn(item: PlannerItem, key: string) {
  if (!item.date) return false;
  if (key === item.date) return true;
  if (!repeats(item) || key < item.date || item.completed) return false;
  if (item.repeatUntil && key > item.repeatUntil) return false;
  const anchor = item.repeatAnchor ?? item.date;
  const [, sm, sd] = parts(anchor);
  const [y, m, d] = parts(key);
  switch (item.recurrence) {
    case "daily": return true;
    case "weekdays": return weekdayOf(key) < 5;
    case "weekly": {
      const days = item.repeatDays?.length ? item.repeatDays : [weekdayOf(anchor)];
      return days.includes(weekdayOf(key));
    }
    case "monthly": return d === Math.min(sd, daysIn(y, m));
    case "yearly": return m === sm && d === Math.min(sd, daysIn(y, m));
    default: return false;
  }
}

export function repeatSummary(item: Pick<PlannerItem, "recurrence" | "repeatDays" | "repeatUntil" | "date" | "repeatAnchor">) {
  if (!item.recurrence || item.recurrence === "none") return "";
  if (item.recurrence === "external") return "Repetición por configurar";
  let text: string;
  if (item.recurrence === "weekly" && item.repeatDays?.length && item.repeatDays.length > 1) {
    const names = [...item.repeatDays].sort().map((day) => weekdayNames[day]);
    text = "Cada " + names.slice(0, -1).join(", ") + " y " + names[names.length - 1];
  } else if (item.recurrence === "weekly") {
    const day = item.repeatDays?.[0] ?? (item.date ? weekdayOf(item.repeatAnchor ?? item.date) : undefined);
    text = day === undefined ? "Cada semana" : "Cada " + weekdayNames[day];
  } else {
    text = repeatOptions.find(([value]) => value === item.recurrence)?.[1] ?? "Se repite";
  }
  if (item.repeatUntil) {
    const [y, m, d] = parts(item.repeatUntil);
    text += " hasta el " + new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" }).format(new Date(y, m - 1, d));
  }
  return text;
}

export const alertChoices = [
  [0, "A la hora"],
  [5, "5 min antes"],
  [15, "15 min antes"],
  [30, "30 min antes"],
  [60, "1 hora antes"],
  [1440, "1 día antes"],
] as const;

/** Minutes before the start; items made before alerts existed alert at the start time. */
export function alertsOf(item: PlannerItem): number[] {
  if (item.alerts) return item.alerts;
  return item.time ? [0] : [];
}

export function alertLabel(minutes: number) {
  return alertChoices.find(([value]) => value === minutes)?.[1] ?? minutes + " min antes";
}

const shift = (key: string, days: number) => {
  const [y, m, d] = parts(key);
  const next = new Date(y, m - 1, d + days);
  return [next.getFullYear(), String(next.getMonth() + 1).padStart(2, "0"), String(next.getDate()).padStart(2, "0")].join("-");
};

/** The next date a repeating item falls on after its current date, or undefined when the repeat has ended. */
export function nextOccurrence(item: PlannerItem): string | undefined {
  if (!item.date || !repeats(item)) return undefined;
  const open = { ...item, completed: false };
  for (let key = shift(item.date, 1), i = 0; i < 800; key = shift(key, 1), i++) {
    if (item.repeatUntil && key > item.repeatUntil) return undefined;
    if (occursOn(open, key)) return key;
  }
  return undefined;
}


/** All devices generate the same identity for the next date in a series. */
export function recurringSuccessor(item: PlannerItem, now: string): PlannerItem | undefined {
  const date = nextOccurrence(item);
  if (!date) return undefined;
  const recurrenceSeriesId = item.recurrenceSeriesId ?? item.id;
  const id = "recurring:" + JSON.stringify([recurrenceSeriesId, date]);
  return {
    ...item, id, recurrenceSeriesId, repeatAnchor: item.repeatAnchor ?? item.date,
    createdAt: now, updatedAt: now, serverVersion: 0, date,
    myDay: undefined, completed: false, completedAt: undefined, conflictOf: undefined,
    steps: (item.steps ?? []).map((step, index) => ({ ...step, id: id + ":" + index, completed: false })),
    reminderAt: item.reminderAt ? date + "T" + item.reminderAt.slice(11, 16) : undefined,
  };
}
