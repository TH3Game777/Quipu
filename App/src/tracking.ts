import type { PlannerItem } from "./storage";

export type TrackerKind = "habit" | "routine" | "target" | "average" | "project";
export interface RoutineTask {
  id: string;
  title: string;
  startTime?: string;
  endTime?: string;
}
export interface Milestone {
  id: string;
  title: string;
  due?: string;
  completedAt?: string;
}
export type TrackerConfig = { start: string; group: string } & (
  | { kind: "habit"; weekdays: number[]; avoid: boolean }
  | { kind: "routine"; weekdays: number[]; tasks: RoutineTask[]; startTime?: string; endTime?: string }
  | { kind: "target"; baseline: number; target: number; unit: string }
  | { kind: "average"; target: number; unit: string; window: 7 | 30; atMost: boolean }
  | { kind: "project"; milestones: Milestone[] }
);
export interface TrackerEntry { trackerId: string; day: string; value: number; routineTaskId?: string; outcome?: ActivityOutcome }
export interface Tracker extends PlannerItem { type: "tracker"; tracker: TrackerConfig }

export const trackerNames: Record<TrackerKind, string> = {
  habit: "Hábito", routine: "Rutina", target: "Meta numérica", average: "Promedio", project: "Proyecto",
};

export function isTracker(item: PlannerItem): item is Tracker {
  return item.type === "tracker" && Boolean(item.tracker);
}

export function shiftDay(day: string, offset: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function trackerLogId(trackerId: string, day: string, routineTaskId?: string) {
  return `tracker-log:${trackerId}:${day}` + (routineTaskId ? ":" + routineTaskId : "");
}

type ScheduledTracker = Extract<TrackerConfig, { kind: "habit" | "routine" }>;

export function scheduledOn(config: ScheduledTracker, day: string) {
  if (day < config.start) return false;
  return config.weekdays.includes(new Date(day + "T00:00:00Z").getUTCDay());
}

const clockTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function formatRoutineTimeInput(value: string) {
  const digits = value.replace(/[^0-9]/g, "").slice(0, 4);
  return digits.length > 2 ? digits.slice(0, 2) + ":" + digits.slice(2) : digits;
}

export function isRoutineWindowValid({ startTime, endTime }: Pick<RoutineTask, "startTime" | "endTime">) {
  if (!startTime && !endTime) return true;
  return Boolean(startTime && endTime && clockTimePattern.test(startTime)
    && clockTimePattern.test(endTime) && startTime < endTime);
}

export type ActivityOutcome = "completed" | "skipped" | "late" | "missed";
export type ActivityPeriod = "morning" | "afternoon" | "night" | "unscheduled";

interface RoutineWindow { startTime: string; endTime: string }
export interface DailyActivity {
  id: string;
  tracker: Tracker;
  title: string;
  taskId?: string;
  window?: RoutineWindow;
  period: ActivityPeriod;
}

export const activityPeriods: Record<ActivityPeriod, string> = {
  morning: "Mañana", afternoon: "Tarde", night: "Noche", unscheduled: "Sin horario",
};

export const activityOutcomes: Record<ActivityOutcome, string> = {
  completed: "Completada", skipped: "Omitida", late: "Fuera de tiempo", missed: "No ejecutada",
};

export function activityOutcome(entry?: TrackerEntry): ActivityOutcome | undefined {
  if (entry?.outcome) return entry.outcome;
  if (entry?.value === 1) return "completed";
  if (entry?.value === 0 && !entry.routineTaskId) return "missed";
}

export function isActivityDone(outcome?: ActivityOutcome) {
  return outcome === "completed" || outcome === "late";
}

function routineWindow(config: Extract<TrackerConfig, { kind: "routine" }>, task: RoutineTask) {
  for (const { startTime, endTime } of [config, task]) {
    if (startTime && endTime && isRoutineWindowValid({ startTime, endTime })) return { startTime, endTime };
  }
}

function periodAt(startTime?: string): ActivityPeriod {
  if (!startTime) return "unscheduled";
  if (startTime < "12:00") return "morning";
  return startTime < "18:00" ? "afternoon" : "night";
}

export function excludedByStayRange(activity: DailyActivity, items: PlannerItem[], day: string) {
  if (!/^mascota$/i.test(activity.tracker.tracker.group.trim()) || !activity.window) return false;
  if (items.some(item => item.id === activity.id && !item.deleted && item.trackerEntry && activityOutcome(item.trackerEntry))) return false;
  const label = `${activity.tracker.title} ${activity.title}`;
  if (!/pase|salida|aliment|comida|dar de comer|cepill|aseo|bañ|jugar|juego|entren|agua/i.test(label)) return false;
  const start = `${day}T${activity.window.startTime}`;
  const end = `${day}T${activity.window.endTime}`;
  return items.some(item => !item.deleted && !item.conflictOf && item.stayRange
    && item.stayRange.start <= start && item.stayRange.end >= end);
}

export function dailyActivities(trackers: Tracker[], day: string, items: PlannerItem[] = []) {
  const activities: DailyActivity[] = [];
  for (const tracker of trackers) {
    const config = tracker.tracker;
    if ((config.kind !== "routine" && config.kind !== "habit") || !scheduledOn(config, day)) continue;
    if (config.kind === "habit") {
      activities.push({ id: trackerLogId(tracker.id, day), tracker, title: tracker.title, period: "unscheduled" });
      continue;
    }
    for (const task of config.tasks) {
      const window = routineWindow(config, task);
      activities.push({
        id: trackerLogId(tracker.id, day, task.id), tracker, title: task.title, taskId: task.id,
        window, period: periodAt(window?.startTime),
      });
    }
  }
  return activities.filter(activity => !excludedByStayRange(activity, items, day)).sort((a, b) => (a.window?.startTime ?? "24:00").localeCompare(b.window?.startTime ?? "24:00")
    || (a.window?.endTime ?? "").localeCompare(b.window?.endTime ?? ""));
}

export function overdueRoutineTasks(trackers: Tracker[], items: PlannerItem[], day: string, time: string) {
  const recorded = new Set(items.filter(({ type, deleted, conflictOf, trackerEntry }) => type === "trackerLog"
    && !deleted && !conflictOf && trackerEntry?.day === day && activityOutcome(trackerEntry)).map(({ id }) => id));
  return dailyActivities(trackers.filter((tracker) => !tracker.deleted && !tracker.conflictOf && tracker.tracker.kind === "routine"), day, items)
    .flatMap(({ id, title, window }) => window && time >= window.endTime && !recorded.has(id)
      ? [{ logId: id, title, endTime: window.endTime }]
      : [])
    .sort((a, b) => a.endTime.localeCompare(b.endTime));
}

// The angle and distance keep scrolling and short movements from changing a task.
export function activitySwipe(dx: number, dy: number) {
  if (Math.abs(dx) < 54 || Math.abs(dx) <= Math.abs(dy) * 1.5) return undefined;
  return dx > 0 ? "complete" : "options";
}
export function habitStats(config: Extract<TrackerConfig, { kind: "habit" }>, entries: ReadonlyMap<string, TrackerEntry>, day: string) {
  let streak = 0;
  let best = 0;
  let successful = 0;
  const days = [...entries].filter(([date, entry]) => date <= day && scheduledOn(config, date)
    && activityOutcome(entry) && activityOutcome(entry) !== "skipped").sort(([a], [b]) => a.localeCompare(b));

  for (const [date, entry] of days) {
    if (!isActivityDone(activityOutcome(entry))) {
      streak = 0;
      continue;
    }
    successful++;
    const previous = previousHabitDay(config, date, entries);
    streak = previous && isActivityDone(activityOutcome(entries.get(previous))) ? streak + 1 : 1;
    best = Math.max(best, streak);
  }

  // Today can still be completed; an earlier scheduled day without a result interrupts a streak.
  const current = activityOutcome(entries.get(day));
  const latest = current && current !== "skipped" && scheduledOn(config, day) ? day : previousHabitDay(config, day, entries);
  if (!latest || latest !== days.at(-1)?.[0]) streak = 0;
  return { streak, best, successful, recorded: days.length };
}

function previousHabitDay(config: Extract<TrackerConfig, { kind: "habit" }>, day: string, entries: ReadonlyMap<string, TrackerEntry>) {
  for (let date = shiftDay(day, -1); date >= config.start; date = shiftDay(date, -1)) {
    if (scheduledOn(config, date) && activityOutcome(entries.get(date)) !== "skipped") return date;
  }
}

export function elapsedFraction(start: string, end: string | undefined, day: string) {
  if (!end || day < start) return 0;
  if (day >= end) return 1;
  const millis = (date: string) => Date.parse(date + "T00:00:00Z");
  return (millis(day) - millis(start)) / (millis(end) - millis(start));
}

export function targetProgress(baseline: number, target: number, current: number) {
  if (baseline === target) return Number(current === target);
  return Math.max(0, Math.min(1, (current - baseline) / (target - baseline)));
}

export function rollingAverage(values: readonly { day: string; value: number }[], day: string, window: 7 | 30) {
  const start = shiftDay(day, 1 - window);
  const included = values.filter((entry) => entry.day >= start && entry.day <= day);
  const count = included.length;
  const average = count ? included.reduce((sum, entry) => sum + entry.value / count, 0) : undefined;
  return { average, count };
}

// Routine and habit activities scheduled for a day that are not recorded yet.
export function pendingRoutineActivities(trackers: Tracker[], items: PlannerItem[], day: string, time: string) {
  const recorded = new Set(items.filter(({ type, deleted, conflictOf, trackerEntry }) => type === "trackerLog"
    && !deleted && !conflictOf && trackerEntry?.day === day && activityOutcome(trackerEntry)).map(({ id }) => id));
  return dailyActivities(trackers.filter((tracker) => !tracker.deleted && !tracker.conflictOf), day, items)
    .filter(({ id }) => !recorded.has(id))
    .map(({ id, title, window }) => ({ id, title, startTime: window?.startTime, endTime: window?.endTime,
      overdue: Boolean(window && time >= window.endTime) }));
}
