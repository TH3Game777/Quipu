import { decodeHTML } from "entities";
import type { PlannerItem } from "./storage";

interface GraphDate {
  dateTime?: string;
  timeZone?: string;
}

interface GraphTask {
  id: string;
  title?: string;
  status?: string;
  importance?: string;
  body?: { contentType?: string; content?: string };
  dueDateTime?: GraphDate;
  reminderDateTime?: GraphDate;
  isReminderOn?: boolean;
  createdDateTime?: string;
  completedDateTime?: GraphDate;
  categories?: string[];
  checklistItems?: { id: string; displayName: string; isChecked?: boolean }[];
  recurrence?: {
    pattern?: { type?: string; interval?: number; daysOfWeek?: string[]; dayOfMonth?: number; month?: number };
    range?: { type?: string };
  };
}

export interface MicrosoftList {
  id: string;
  displayName: string;
  wellknownListName?: string;
  tasks: GraphTask[];
}

const idOf = (kind: "list" | "task", id: string) => "ms-todo:" + kind + ":" + id;
const normalized = (value: string) => value.normalize("NFC").trim().toLocaleLowerCase("es");

export function parseMicrosoftTodo(input: string): MicrosoftList[] {
  const data = JSON.parse(input.replace(/^\uFEFF/, ""));
  if (data?.format !== "un-lugar-microsoft-todo-v1" || !Array.isArray(data.lists)) {
    throw new Error("Selecciona el JSON que genera la exportación de Microsoft To Do para Quipu.");
  }
  for (const list of data.lists) {
    if (typeof list?.id !== "string" || !list.id || typeof list.displayName !== "string" ||
        !Array.isArray(list.tasks) || list.tasks.some((task: GraphTask) => typeof task?.id !== "string" || !task.id)) {
      throw new Error("El archivo contiene una lista o tarea incompleta.");
    }
  }
  return data.lists;
}

function noteText(body?: GraphTask["body"]) {
  if (!body?.content || typeof body.content !== "string") return "";
  if (body.contentType?.toLowerCase() !== "html") return body.content;
  const content = body.content
    .replace(/<(head|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\b[^>]*>|<\/(?:p|div|li|tr)>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  return decodeHTML(content).replaceAll("\u00a0", " ").trim();
}

function dateTimeValue(value?: GraphDate) {
  return typeof value?.dateTime === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value.dateTime)
    ? value.dateTime : undefined;
}

function localReminder(value: GraphDate | undefined, timeZone: string) {
  const dateTime = dateTimeValue(value);
  if (!dateTime) return undefined;
  const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/i.test(dateTime);
  if (!hasOffset && value?.timeZone !== "UTC" && value?.timeZone !== "Etc/UTC") return dateTime.slice(0, 16);
  const date = new Date(hasOffset ? dateTime : dateTime + "Z");
  if (Number.isNaN(date.valueOf())) return undefined;
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const parts = new Map(format.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}T${parts.get("hour")}:${parts.get("minute")}`;
}

function repeatRule(rule: GraphTask["recurrence"], date?: string) {
  const pattern = rule?.pattern;
  if (!pattern?.type) return "none";
  if (pattern.interval !== 1 || rule?.range?.type !== "noEnd" || !date) return "external";
  if (pattern.type === "daily") return "daily";
  const day = new Date(date + "T00:00:00Z").getUTCDay();
  const weekdayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const days = pattern.daysOfWeek ?? [];
  if (pattern.type === "weekly" && days.length === 1 && days[0] === weekdayNames[day]) return "weekly";
  if (pattern.type === "weekly" && days.length === 5 && weekdayNames.slice(1, 6).every((name) => days.includes(name))) {
    return "weekdays";
  }
  // Quipu's dates clamp at the end of shorter months.
  const monthDay = Number(date.slice(8, 10));
  if (pattern.type === "absoluteMonthly" && pattern.dayOfMonth === monthDay && monthDay <= 28) return "monthly";
  if (pattern.type === "absoluteYearly" && pattern.dayOfMonth === monthDay && monthDay <= 28 &&
      pattern.month === Number(date.slice(5, 7))) return "yearly";
  return "external";
}

export function prepareMicrosoftTodo(
  lists: MicrosoftList[],
  saved: PlannerItem[],
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  now = new Date().toISOString(),
) {
  const byId = new Map(saved.map((item) => [item.id, item]));
  const usedNames = new Set(["tareas", ...saved
    .filter((item) => !item.deleted && (item.type === "taskList" || item.type === "task"))
    .map((item) => normalized(item.type === "taskList" ? item.title : item.listName || "Tareas"))]);
  const records: PlannerItem[] = [];
  let duplicates = 0;
  let customRepeats = 0;

  for (const list of lists) {
    const listId = idOf("list", list.id);
    if (byId.get(listId)?.deleted) continue;
    const base = list.displayName.trim() || "Lista de Microsoft To Do";
    const priorList = byId.get(listId);
    const isDefault = list.wellknownListName === "defaultList";
    let title = isDefault ? "Tareas" : priorList?.title ?? base;
    if (!isDefault && !priorList) {
      for (let number = 2; usedNames.has(normalized(title)); number++) title = `${base} (${number})`;
      const row: PlannerItem = { id: listId, type: "taskList", title, listName: title, body: "", tags: [], createdAt: now, updatedAt: now, serverVersion: 0 };
      usedNames.add(normalized(title));
      records.push(row);
      byId.set(listId, row);
    }
    for (const task of list.tasks) {
      const id = idOf("task", task.id);
      if (byId.has(id)) {
        duplicates++;
        continue;
      }
      const due = dateTimeValue(task.dueDateTime);
      const date = due?.slice(0, 10);
      const recurrence = repeatRule(task.recurrence, date);
      if (recurrence === "external") customRepeats++;
      const row: PlannerItem = {
        id, type: "task", listName: title, title: (typeof task.title === "string" && task.title.trim()) || "Tarea sin título",
        body: noteText(task.body),
        date, time: due && due.slice(11, 16) !== "00:00" ? due.slice(11, 16) : undefined,
        tags: (task.categories ?? []).filter((tag) => typeof tag === "string" && tag.trim()),
        completed: task.status === "completed",
        completedAt: dateTimeValue(task.completedDateTime),
        important: task.importance === "high",
        ...(recurrence === "external" && { importedRecurrence: task.recurrence }),
        recurrence,
        reminderAt: task.isReminderOn ? localReminder(task.reminderDateTime, timeZone) : undefined,
        steps: (task.checklistItems ?? []).map((step) => ({ id: step.id, text: step.displayName, completed: Boolean(step.isChecked) })),
        createdAt: task.createdDateTime || now, updatedAt: now, serverVersion: 0,
      };
      records.push(row);
      byId.set(id, row);
    }
  }
  return { records, duplicates, customRepeats };
}
