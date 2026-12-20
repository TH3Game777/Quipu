import { useEffect, useRef, useState } from "react";
import type { PlannerItem } from "./storage";
import { alertLabel, alertsOf, occursOn } from "./recurrence";

// Alerts for reminders, tasks and events while Quipu is open, on the PC or the iPhone.
export interface DueAlert { key: string; itemId: string; title: string; body: string; at: number; }

const checkedKey = "quipu-alerts-checked";
const shownKey = "quipu-alerts-shown";
// After a long time closed, only the alerts of the last few hours are shown.
const maxCatchUp = 6 * 60 * 60 * 1000;

const isDay = (value?: string) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isTime = (value?: string) => typeof value === "string" && /^\d{2}:\d{2}$/.test(value);
const localTime = (day: string, time: string) => new Date(day + "T" + time + ":00").getTime();

const dayKey = (time: number) => {
  const d = new Date(time);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
};
const kindOf = (item: PlannerItem) => item.type === "event" ? "Evento" : item.type === "task" ? "Tarea" : "Recordatorio";

/** Every alert moment (and its label) of an item between two instants, repeats included. */
export function alertMoments(item: PlannerItem, from: number, to: number): { at: number; key: string; body: string }[] {
  if (item.deleted || item.conflictOf || item.completed) return [];
  if (item.type !== "reminder" && item.type !== "task" && item.type !== "event") return [];
  const found: { at: number; key: string; body: string }[] = [];
  if (item.type === "task" && item.reminderAt && isDay(item.reminderAt.slice(0, 10)) && isTime(item.reminderAt.slice(11, 16))) {
    const at = localTime(item.reminderAt.slice(0, 10), item.reminderAt.slice(11, 16));
    if (at > from && at <= to) found.push({ at, key: item.id + "@" + at, body: "Tarea · " + item.reminderAt.slice(11, 16) });
    return found;
  }
  if (!isDay(item.date)) return found;
  const alerts = alertsOf(item);
  if (!alerts.length) return found;
  const start = isTime(item.time) ? item.time! : "09:00";
  const lead = Math.max(...alerts) * 60_000;
  // Walk the days whose start could fall inside the window once the earliest alert is subtracted.
  for (let day = from - 86_400_000; day <= to + lead + 86_400_000; day += 86_400_000) {
    const key = dayKey(day);
    if (!occursOn(item, key)) continue;
    const begins = localTime(key, start);
    for (const minutes of alerts) {
      const at = begins - minutes * 60_000;
      if (at <= from || at > to) continue;
      const when = isTime(item.time) ? " · " + item.time : " · todo el día";
      found.push({ at, key: item.id + "@" + key + "@" + minutes, body: kindOf(item) + when + (minutes ? " · " + alertLabel(minutes) : "") });
    }
  }
  return found;
}

export function dueAlerts(items: PlannerItem[], from: number, to: number): DueAlert[] {
  return items.flatMap((item) => alertMoments(item, from, to).map((moment) => ({
    key: moment.key, itemId: item.id, title: item.title || "Sin título", body: moment.body, at: moment.at,
  }))).sort((a, b) => a.at - b.at);
}

function readNumber(key: string) {
  try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; }
}
function readShown(): string[] {
  try { return JSON.parse(localStorage.getItem(shownKey) ?? "[]") as string[]; } catch { return []; }
}
function remember(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable: alerts may repeat */ }
}

export const notificationsSupported = () => typeof Notification !== "undefined";

async function showSystemNotification(alert: DueAlert) {
  if (!notificationsSupported() || Notification.permission !== "granted") return;
  const options = { body: alert.body, tag: alert.key, data: { itemId: alert.itemId } };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) { await registration.showNotification(alert.title, options); return; }
  } catch { /* falls back to a page notification */ }
  try { new Notification(alert.title, options); } catch { /* not allowed on this device */ }
}

// Checks every 30 seconds and returns the alerts not yet dismissed in the app.
export function useReminderAlerts(items: PlannerItem[]) {
  const latest = useRef(items);
  const [alerts, setAlerts] = useState<DueAlert[]>([]);
  useEffect(() => { latest.current = items; }, [items]);
  useEffect(() => {
    const check = () => {
      const now = Date.now();
      const from = Math.max(readNumber(checkedKey) || now, now - maxCatchUp);
      const shown = readShown();
      const fresh = dueAlerts(latest.current, from, now).filter((alert) => !shown.includes(alert.key));
      remember(checkedKey, String(now));
      if (!fresh.length) return;
      remember(shownKey, JSON.stringify([...shown, ...fresh.map((alert) => alert.key)].slice(-200)));
      fresh.forEach((alert) => void showSystemNotification(alert));
      setAlerts((current) => [...current, ...fresh].slice(-5));
    };
    const first = window.setTimeout(check, 1500);
    const timer = window.setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, []);
  const dismiss = (key: string) => setAlerts((current) => current.filter((alert) => alert.key !== key));
  return { alerts, dismiss };
}
