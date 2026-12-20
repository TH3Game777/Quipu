import type { PlannerItem } from "./storage";

export type TodoItem = PlannerItem & { calendarEvent?: PlannerItem };
export type TodoFlags = Pick<PlannerItem, "completed" | "important" | "myDay">;

export function eventTodoId(eventId: string) {
  return `event-todo:${eventId}`;
}

export function includesEventTodo(event: PlannerItem) {
  return event.type === "event" && Boolean(event.date) && !event.deleted && !event.eventTodoDisabled;
}

export function makeTodoItems(items: PlannerItem[]): TodoItem[] {
  const stateById = new Map(items
    .filter((item) => item.type === "eventTodoState" && !item.deleted && !item.conflictOf)
    .map((item) => [item.id, item]));
  const tasks: TodoItem[] = [];
  for (const item of items) {
    if (item.type === "task" && !item.deleted) tasks.push(item);
    if (!includesEventTodo(item)) continue;
    const id = eventTodoId(item.id);
    const state = stateById.get(id);
    tasks.push({
      id, type: "task", calendarEvent: item, listName: "Calendario",
      title: item.title, body: item.body, date: item.date, time: item.time, location: item.location, tags: item.tags,
      createdAt: item.createdAt, updatedAt: item.updatedAt, serverVersion: state?.serverVersion ?? 0,
      completed: state?.completed, important: state?.important, myDay: state?.myDay,
    });
  }
  return tasks;
}

export function isInMyDay(item: TodoItem, date: string) {
  return item.myDay === date || Boolean(item.calendarEvent && item.date === date);
}
