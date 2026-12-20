import { acknowledgeItem, applySyncSnapshot, getOutbox, getPendingCount, getSyncToken, listItems, markSyncRejected, saveRemoteMany, type OutboxEntry, type PlannerItem } from "./storage";
import type { SyncAcknowledgement } from "./syncRecords";

export type SyncState = "setup" | "offline" | "syncing" | "synced" | "pending" | "error";
export interface SyncResult { state: SyncState; pending: number; pcAvailable: boolean; message?: string; }
interface Position { sequence: number; generation: string; marker: string; }
interface ServerPage extends Position { records: PlannerItem[]; more?: boolean; reset?: boolean; }
interface UploadResult { acknowledged: SyncAcknowledgement[]; rejected: { opId: string; error: string }[]; }
const positionKey = "planner-sync-position";
const batchTarget = 1_000_000;
// Same hard limit as bodyOf() on the PC.
const requestLimit = 5_000_000;
const encoder = new TextEncoder();

class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message?: string) {
    super(status === 401 ? "Revisa el código de sincronización en Configuración." : message ?? "El servidor respondió con un error.");
    this.status = status;
  }
}

async function api<T>(path: string, signal: AbortSignal, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, path === "/api/health" ? 2400 : 10_000);
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    const headers: Record<string, string> = path === "/api/health" ? {} : {
      "Content-Type": "application/json", "X-Sync-Token": getSyncToken(),
    };
    const response = await fetch(path, { ...init, headers, cache: "no-store", signal: controller.signal });
    if (!response.ok) {
      const detail = await response.json().catch(() => null) as { error?: unknown } | null;
      throw new ApiError(response.status, typeof detail?.error === "string" ? detail.error : undefined);
    }
    return await response.json() as T;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

function readPosition(): Position | undefined {
  try {
    const position = JSON.parse(localStorage.getItem(positionKey) ?? "null") as Position | null;
    return position && Number.isSafeInteger(position.sequence) && position.sequence >= 0
      && typeof position.generation === "string" && typeof position.marker === "string" ? position : undefined;
  } catch { return undefined; }
}

function savePosition(position: Position) {
  localStorage.setItem(positionKey, JSON.stringify(position));
  localStorage.setItem("planner-sync-sequence", String(position.sequence));
}

// Position markers also distinguish a restored database which has reused a sequence number.
async function pull(start: Position | undefined, signal: AbortSignal) {
  const records = new Map<string, PlannerItem>();
  let position = start;
  for (;;) {
    const query = new URLSearchParams({ limit: "500", since: String(position?.sequence ?? 0) });
    if (position) {
      query.set("generation", position.generation);
      query.set("marker", position.marker);
    }
    const page = await api<ServerPage>("/api/sync?" + query, signal);
    if (typeof page.generation !== "string" || typeof page.marker !== "string") {
      throw new ApiError(426, "Reinicia el servidor de Quipu en el PC para usar esta versión.");
    }
    if (page.reset || (position && page.generation !== position.generation)) return undefined;
    for (const record of page.records) records.set(record.id, record);
    const next = { sequence: page.sequence, generation: page.generation, marker: page.marker };
    if (!page.more) return { records: [...records.values()], position: next };
    if (page.sequence <= (position?.sequence ?? 0)) throw new Error("La secuencia del servidor no avanzó.");
    position = next;
  }
}

async function push(entries: OutboxEntry[], position: Position, signal: AbortSignal) {
  const prefix = '{"position":' + JSON.stringify(position) + ',"changes":[';
  const envelope = encoder.encode(prefix).length + 2;
  let batch: OutboxEntry[] = [];
  let serialized: string[] = [];
  let bytes = envelope;
  let sent = false;

  async function flush() {
    if (!batch.length) return;
    const response = await api<UploadResult>("/api/sync", signal, {
      method: "POST", body: prefix + serialized.join(",") + "]}",
    });
    const operations = new Map(batch.map((entry) => [entry.opId, entry]));
    for (const ack of response.acknowledged) {
      const entry = operations.get(ack.opId);
      if (entry && ack.record) {
        await acknowledgeItem(entry, ack);
        sent = true;
      }
    }
    for (const rejected of response.rejected) {
      const entry = operations.get(rejected.opId);
      if (entry) await markSyncRejected(entry, rejected.error);
    }
    batch = [];
    serialized = [];
    bytes = envelope;
  }

  for (const entry of entries) {
    if (entry.failure) continue;
    const change = JSON.stringify({ opId: entry.opId, baseVersion: entry.baseVersion, item: entry.item, base: entry.base });
    const length = encoder.encode(change).length;
    if (envelope + length > requestLimit) {
      await markSyncRejected(entry, "Supera el límite de tamaño del servidor.");
      continue;
    }
    if (batch.length && (batch.length >= 250 || bytes + length + 1 > batchTarget)) await flush();
    if (batch.length) bytes++;
    batch.push(entry);
    serialized.push(change);
    bytes += length;
  }
  await flush();
  return sent;
}

let inFlight: Promise<SyncResult> | undefined;
let activeSync: AbortController | undefined;

export function cancelSync() {
  activeSync?.abort();
}

export function syncOnce(): Promise<SyncResult> {
  if (inFlight && activeSync?.signal.aborted) return inFlight.then(syncOnce);
  if (!inFlight) {
    activeSync = new AbortController();
    const { signal } = activeSync;
    const task = navigator.locks
      ? navigator.locks.request("quipu-sync", { signal }, () => runSync(signal)).catch(async (error: unknown) => {
        if (!signal.aborted) throw error;
        return { state: "offline" as const, pending: await getPendingCount(), pcAvailable: false };
      })
      : runSync(signal);
    inFlight = task.finally(() => { inFlight = undefined; activeSync = undefined; });
  }
  return inFlight;
}

async function runSync(signal: AbortSignal): Promise<SyncResult> {
  const queued = await getPendingCount();
  if (!navigator.onLine) return { state: "offline", pending: queued, pcAvailable: false };
  try {
    if (!getSyncToken()) {
      const health = await api<{ ok?: boolean }>("/api/health", signal);
      if (!health.ok) throw new Error("El PC no está disponible.");
      return { state: "setup", pending: queued, pcAvailable: true };
    }

    const cursor = readPosition();
    let page = await pull(cursor, signal);
    if (!cursor || !page) {
      page ??= await pull(undefined, signal);
      if (!page) throw new ApiError(409, "El PC cambió de respaldo. Vuelve a sincronizar.");
      await applySyncSnapshot(page.records);
    } else {
      await saveRemoteMany(page.records);
    }
    savePosition(page.position);

    if (await push(await getOutbox(), page.position, signal)) {
      const updated = await pull(page.position, signal);
      if (!updated) throw new ApiError(409, "El PC cambió de respaldo. Vuelve a sincronizar.");
      await saveRemoteMany(updated.records);
      savePosition(updated.position);
    }

    const pending = await getOutbox();
    const blocked = pending.filter((entry) => entry.failure);
    if (blocked.length) {
      const detail = blocked.length === 1 ? "«" + (blocked[0].item.title || "Sin título").slice(0, 100) + "»: " + blocked[0].failure
        : blocked.length + " registros requieren revisión.";
      return { state: "error", pending: pending.length, pcAvailable: true,
        message: detail + " Edita y vuelve a guardar para reintentar." };
    }
    const hasConflicts = (await listItems()).some((item) => !item.deleted && item.conflictOf);
    return { state: pending.length ? "pending" : "synced", pending: pending.length, pcAvailable: true,
      message: hasConflicts ? "Se guardó una copia de un cambio simultáneo." : undefined };
  } catch (error) {
    const pending = await getPendingCount();
    if (!navigator.onLine || signal.aborted) return { state: "offline", pending, pcAvailable: false };
    if (error instanceof ApiError && error.status === 401) {
      return { state: "setup", pending, pcAvailable: true, message: error.message };
    }
    if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
      return { state: "error", pending, pcAvailable: true, message: error.message };
    }
    return { state: "offline", pending, pcAvailable: false, message: "No se pudo conectar con el PC." };
  }
}

