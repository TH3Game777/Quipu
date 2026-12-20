import type { MicrosoftList } from "./microsoftTodoImport";
import { eventTodoId, includesEventTodo, type TodoFlags } from "./calendarTodo";
import type { TrackerConfig, TrackerEntry } from "./tracking";
import type { NoteRichText } from "./noteDocument";
import type { ShoppingEntry } from "./shoppingTypes";
import { recurringSuccessor } from "./recurrence";
import { rebasePending, type SyncAcknowledgement } from "./syncRecords";

export type ItemType = "note" | "reminder" | "event" | "task" | "taskList" | "tracker" | "trackerLog" | "eventTodoState";
export interface TaskStep { id: string; text: string; completed: boolean; }
export interface PlannerItem {
  id: string; type: ItemType; title: string; body: string; createdAt: string; updatedAt: string;
  serverVersion: number; deleted?: boolean; date?: string; time?: string; endTime?: string;
  folder?: string; listName?: string; tags: string[]; priority?: number; completed?: boolean;
  pinned?: boolean; recurrence?: string; conflictOf?: string;
  important?: boolean; myDay?: string; steps?: TaskStep[]; reminderAt?: string;
  endDate?: string; location?: string;
  repeatDays?: number[]; repeatUntil?: string; alerts?: number[];
  completedAt?: string; importedRecurrence?: unknown;
  repeatAnchor?: string; recurrenceSeriesId?: string;
  stayRange?: { start: string; end: string };
  tracker?: TrackerConfig;
  trackerEntry?: TrackerEntry;
  eventTodoDisabled?: boolean;
  noteRich?: NoteRichText;
  noteEventId?: string;
  noteTemplate?: boolean;
  sourceNoteId?: string;
  sourceVoiceClipId?: string;
  sourceVoiceSuggestionId?: string;
  voiceTextIds?: string[];
  shoppingItems?: ShoppingEntry[];
}
export type NoteChanges = Partial<Pick<PlannerItem, "title" | "body" | "noteRich" | "noteEventId" | "noteTemplate" | "folder" | "tags" | "pinned" | "deleted" | "voiceTextIds" | "shoppingItems">>;
// base is the item as the server last confirmed it (at baseVersion), so the PC can
// combine edits from two devices that changed different fields.
export interface OutboxEntry { id: string; opId: string; baseVersion: number; item: PlannerItem; base?: PlannerItem; failure?: string; }

let dbPromise: Promise<IDBDatabase> | undefined;
function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open("un-lugar-personal", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("items")) req.result.createObjectStore("items", { keyPath: "id" });
      if (!req.result.objectStoreNames.contains("outbox")) req.result.createObjectStore("outbox", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
function value<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
}
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
}
export async function listItems(): Promise<PlannerItem[]> {
  const db = await openDb(); const tx = db.transaction("items", "readonly");
  return value(tx.objectStore("items").getAll()) as Promise<PlannerItem[]>;
}
export async function getOutbox(): Promise<OutboxEntry[]> {
  const db = await openDb(); const tx = db.transaction("outbox", "readonly");
  return value(tx.objectStore("outbox").getAll()) as Promise<OutboxEntry[]>;
}
export async function getPendingCount(): Promise<number> {
  const db = await openDb();
  return value(db.transaction("outbox", "readonly").objectStore("outbox").count());
}
export async function saveItem(item: PlannerItem): Promise<PlannerItem> {
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const saved = await queueItem(tx, item);
  await committed;
  return saved;
}

export async function updateNote(id: string, changes: NoteChanges | ((current: PlannerItem) => NoteChanges)): Promise<PlannerItem> {
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const current = await value(tx.objectStore("items").get(id)) as PlannerItem | undefined;
  if (current?.type !== "note" || current.deleted) {
    await committed;
    throw new Error("No se pudo encontrar la nota.");
  }
  const patch = typeof changes === "function" ? changes(current) : changes;
  const saved = Object.keys(patch).length ? await queueItem(tx, { ...current, ...patch }, current) : current;
  await committed;
  return saved;
}

async function queueItem(tx: IDBTransaction, item: PlannerItem, current?: PlannerItem, operationId?: string): Promise<PlannerItem> {
  const items = tx.objectStore("items");
  const outbox = tx.objectStore("outbox");
  const [savedItem, prior] = await Promise.all([
    current ? Promise.resolve(current) : value(items.get(item.id)) as Promise<PlannerItem | undefined>,
    value(outbox.get(item.id)) as Promise<OutboxEntry | undefined>,
  ]);
  const version = savedItem?.serverVersion ?? item.serverVersion ?? 0;
  const saved = { ...item, serverVersion: version, updatedAt: new Date().toISOString() };
  const entry: OutboxEntry = {
    id: item.id, opId: operationId ?? newOperationId(),
    baseVersion: prior?.baseVersion ?? version, item: saved,
    base: prior ? prior.base : savedItem,
  };
  items.put(saved);
  outbox.put(entry);
  return saved;
}


export async function completeRecurringItem(id: string): Promise<PlannerItem[]> {
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const items = tx.objectStore("items");
  const current = await value(items.get(id)) as PlannerItem | undefined;
  if (!current || current.deleted || current.completed || (current.type !== "task" && current.type !== "reminder")) {
    await committed;
    return [];
  }

  const now = new Date().toISOString();
  const next = recurringSuccessor(current, now);
  const existing = next ? await value(items.getKey(next.id)) : undefined;
  const completed = await queueItem(tx, { ...current, completed: true, completedAt: now }, current);
  const records = [completed];
  if (next && existing === undefined) {
    records.push(await queueItem(tx, next, undefined, "recurrence-create:" + next.id));
  }
  await committed;
  return records;
}

export async function saveEventTodoFlags(eventId: string, flags: Partial<TodoFlags>): Promise<PlannerItem | undefined> {
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const items = tx.objectStore("items");
  const id = eventTodoId(eventId);
  const [event, current] = await Promise.all([
    value(items.get(eventId)) as Promise<PlannerItem | undefined>,
    value(items.get(id)) as Promise<PlannerItem | undefined>,
  ]);
  let saved: PlannerItem | undefined;
  if (event && includesEventTodo(event)) {
    const state = current ?? {
      id, type: "eventTodoState" as const, title: "Estado de To Do", body: "", tags: [],
      createdAt: new Date().toISOString(), updatedAt: event.updatedAt, serverVersion: 0,
    };
    saved = await queueItem(tx, { ...state, ...flags }, current);
  }
  await committed;
  return saved;
}
export async function saveRemote(item: PlannerItem): Promise<void> {
  await saveRemoteMany([item]);
}
// Saves records from the PC in one transaction; items with local changes waiting to be sent are kept.
export async function saveRemoteMany(records: PlannerItem[]): Promise<void> {
  if (!records.length) return;
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const items = tx.objectStore("items");
  const outbox = tx.objectStore("outbox");
  await Promise.all(records.map(async (item) => {
    const [current, pending] = await Promise.all([
      value(items.get(item.id)) as Promise<PlannerItem | undefined>,
      value(outbox.getKey(item.id)),
    ]);
    if (!pending && (current?.serverVersion ?? 0) <= item.serverVersion) items.put(item);
  }));
  await committed;
}
// Import helpers are loaded only when importing, to keep the app's first download small.
export async function saveCalendarImport(events: PlannerItem[]): Promise<PlannerItem[]> {
  const { newCalendarEvents } = await import("./calendarImport");
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const items = tx.objectStore("items");
  const outbox = tx.objectStore("outbox");
  const saved = await value(items.getAll()) as PlannerItem[];
  const added = newCalendarEvents(events, saved);
  for (const item of added) {
    const entry: OutboxEntry = { id: item.id, opId: "calendar-import:" + item.id, baseVersion: 0, item };
    items.add(item);
    outbox.put(entry);
  }
  await committed;
  return added;
}
export async function saveMicrosoftTodo(lists: MicrosoftList[]) {
  const { prepareMicrosoftTodo } = await import("./microsoftTodoImport");
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const items = tx.objectStore("items");
  const outbox = tx.objectStore("outbox");
  const saved = await value(items.getAll()) as PlannerItem[];
  const result = prepareMicrosoftTodo(lists, saved);
  for (const item of result.records) {
    const entry: OutboxEntry = { id: item.id, opId: "microsoft-import:" + item.id, baseVersion: 0, item };
    items.add(item);
    outbox.put(entry);
  }
  await committed;
  return result;
}
export async function saveAppleNotes(notes: PlannerItem[]) {
  const { newAppleNotes } = await import("./noteImport");
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const items = tx.objectStore("items");
  const outbox = tx.objectStore("outbox");
  const added = newAppleNotes(notes, await value(items.getAll()) as PlannerItem[]);
  for (const item of added) {
    const entry: OutboxEntry = { id: item.id, opId: "notes-import:" + item.id, baseVersion: 0, item };
    items.add(item);
    outbox.put(entry);
  }
  await committed;
  return added;
}
// Restores items from a backup file: only ids missing on this device are added and sent to the PC.
export async function restoreItems(records: PlannerItem[]): Promise<number> {
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const items = tx.objectStore("items");
  const outbox = tx.objectStore("outbox");
  const existing = new Set(await value(items.getAllKeys()) as string[]);
  let added = 0;
  for (const record of records) {
    if (existing.has(record.id)) continue;
    existing.add(record.id);
    const item = { ...record, serverVersion: 0, deleted: undefined, updatedAt: new Date().toISOString() };
    items.put(item);
    outbox.put({ id: item.id, opId: "restore:" + item.id + ":" + Date.now(), baseVersion: 0, item });
    added++;
  }
  await committed;
  return added;
}
const newOperationId = () => globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + Math.random();

export async function markSyncRejected(sent: OutboxEntry, failure: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("outbox", "readwrite");
  const committed = done(tx);
  const outbox = tx.objectStore("outbox");
  const pending = await value(outbox.get(sent.id)) as OutboxEntry | undefined;
  if (pending?.opId === sent.opId) outbox.put({ ...pending, failure });
  await committed;
}

export async function applySyncSnapshot(records: PlannerItem[]): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const items = tx.objectStore("items");
  const outbox = tx.objectStore("outbox");
  const [existing, pending] = await Promise.all([
    value(items.getAll()) as Promise<PlannerItem[]>,
    value(outbox.getAll()) as Promise<OutboxEntry[]>,
  ]);
  const remote = new Map(records.map((item) => [item.id, item]));
  const pendingIds = new Set(pending.map((entry) => entry.id));
  items.clear();
  for (const record of remote.values()) if (!pendingIds.has(record.id)) items.put(record);
  for (const record of existing) {
    if (record.serverVersion === 0 && !pendingIds.has(record.id) && !remote.has(record.id)) items.put(record);
  }
  for (const entry of pending) {
    const server = remote.get(entry.id);
    const sameBase = server && entry.base && JSON.stringify(server) === JSON.stringify(entry.base);
    // After a restore the same version number can describe a different record.
    // Force a merge or conflict when we no longer recognise the version it was edited from.
    outbox.put({ ...entry, baseVersion: sameBase ? server.serverVersion : server ? -1 : 0 });
    items.put(entry.item);
  }
  await committed;
}

export async function acknowledgeItem(sent: OutboxEntry, ack: SyncAcknowledgement): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(["items", "outbox"], "readwrite");
  const committed = done(tx);
  const items = tx.objectStore("items");
  const outbox = tx.objectStore("outbox");
  const pending = await value(outbox.get(sent.id)) as OutboxEntry | undefined;
  if (!pending) { await committed; return; }

  outbox.delete(sent.id);
  if (ack.original) items.put(ack.original);
  if (pending.opId === sent.opId) {
    items.put(ack.record);
  } else {
    const next = rebasePending(sent, pending, ack, newOperationId());
    items.put(next.item);
    outbox.put(next);
  }
  await committed;
}

export const getSyncToken = () => localStorage.getItem("planner-sync-token") ?? "";
export const setSyncToken = (value: string) => localStorage.setItem("planner-sync-token", value.trim());
