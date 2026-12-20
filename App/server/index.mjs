import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createNoteAudio } from "./note-audio.mjs";
import { createShoppingPriceReader } from "./shopping-prices.mjs";
import { buildCalendar, calendarKey } from "./calendar-feed.mjs";
import { createTezcatlTasks } from "./tezcatl-tareas.mjs";
import { entornoDePrueba } from "./entorno.mjs";
const root = resolve(import.meta.dirname, "..");
const { dataDir, port } = entornoDePrueba();
const readShoppingPrices = createShoppingPriceReader(resolve(dataDir, "precios-ficticios.xlsx"));
mkdirSync(dataDir, { recursive: true });
const tokenFile = resolve(dataDir, "sync.token");
if (!existsSync(tokenFile)) writeFileSync(tokenFile, randomBytes(24).toString("hex"), { encoding: "utf8", flag: "wx" });
const token = readFileSync(tokenFile, "utf8").trim();
function loadRoutineLink(name) {
  const file = resolve(dataDir, name);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}
const weightLink = loadRoutineLink("ocelotl-weight-link.json");
const walkLinks = loadRoutineLink("onyxapp-walk-link.json");
const multivitaminLink = loadRoutineLink("kuxtal-multivitamin-link.json");
const mealLinks = loadRoutineLink("kuxtal-meal-link.json");
const weightOperation = "ocelotl-weight";
const walkOperation = "onyxapp-walk";
const multivitaminOperation = "kuxtal-multivitamin";
const mealOperation = "kuxtal-meal";
const routineOperations = [weightOperation, walkOperation, multivitaminOperation, mealOperation];
const dailyIntegrations = new Map([
  ["/api/integrations/ocelotl/weight", { link: weightLink, operation: weightOperation,
    invalid: "Fechas de medición no válidas.", missing: "No se encuentra la rutina vinculada de Registrar peso." }],
  ["/api/integrations/kuxtal/multivitamin", { link: multivitaminLink, operation: multivitaminOperation,
    invalid: "Fechas de toma no válidas.", missing: "No se encuentra la rutina vinculada de Multivitaminico." }],
]);
const groupedIntegrations = new Map([
  ["/api/integrations/onyxapp/walks", { links: walkLinks, operation: walkOperation,
    collection: "walks", category: "period", categories: ["am", "pm"],
    invalid: "Fechas u horarios de paseo no válidos.", missing: "No se encuentra una de las rutinas vinculadas de paseo." }],
  ["/api/integrations/kuxtal/meals", { links: mealLinks, operation: mealOperation,
    collection: "meals", category: "meal", categories: ["desayuno", "almuerzo", "cena"],
    invalid: "Fechas o tipos de comida no válidos.", missing: "No se encuentra una de las rutinas vinculadas de comidas." }],
]);
const db = new DatabaseSync(resolve(dataDir, "planner.sqlite"));
db.exec("PRAGMA busy_timeout = 5000");
db.exec("PRAGMA journal_mode = WAL");
db.exec("CREATE TABLE IF NOT EXISTS planner_items (id TEXT PRIMARY KEY,type TEXT NOT NULL,payload TEXT NOT NULL,version INTEGER NOT NULL,updated_at TEXT NOT NULL,sequence INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS change_log (sequence INTEGER PRIMARY KEY AUTOINCREMENT,item_id TEXT NOT NULL,version INTEGER NOT NULL,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS applied_ops (op_id TEXT PRIMARY KEY,result TEXT NOT NULL)");
const putItem = db.prepare("INSERT INTO planner_items (id,type,payload,version,updated_at,sequence) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET type=excluded.type,payload=excluded.payload,version=excluded.version,updated_at=excluded.updated_at,sequence=excluded.sequence");
const putChange = db.prepare("INSERT INTO change_log (item_id,version,payload) VALUES (?,?,?)");
const findItem = db.prepare("SELECT * FROM planner_items WHERE id=?");
const findOp = db.prepare("SELECT result FROM applied_ops WHERE op_id=?");
const putOp = db.prepare("INSERT OR IGNORE INTO applied_ops (op_id,result) VALUES (?,?)");
const readChanges = db.prepare("SELECT payload FROM change_log WHERE sequence>? ORDER BY sequence ASC");
const readChangePage = db.prepare("SELECT sequence,payload FROM change_log WHERE sequence>? ORDER BY sequence ASC LIMIT ?");
// Older versions of an item are not needed to sync: keep only the latest one of each item.
const compactChanges = db.prepare("DELETE FROM change_log WHERE sequence < (SELECT p.sequence FROM planner_items p WHERE p.id = change_log.item_id)");
const latestSeq = db.prepare("SELECT COALESCE(MAX(sequence),0) AS value FROM change_log");

db.exec(
  "CREATE TABLE IF NOT EXISTS sync_identity (id INTEGER PRIMARY KEY CHECK(id = 1), generation TEXT NOT NULL);" +
  "INSERT OR IGNORE INTO sync_identity VALUES (1, lower(hex(randomblob(16))));" +
  "CREATE TABLE IF NOT EXISTS sync_cursor (sequence INTEGER PRIMARY KEY, marker TEXT NOT NULL);" +
  "CREATE TRIGGER IF NOT EXISTS mark_sync_cursor AFTER INSERT ON change_log BEGIN " +
  "INSERT INTO sync_cursor VALUES (NEW.sequence, lower(hex(randomblob(12)))); END;" +
  "INSERT OR IGNORE INTO sync_cursor SELECT sequence, lower(hex(randomblob(12))) FROM change_log;"
);
const syncGeneration = db.prepare("SELECT generation FROM sync_identity WHERE id = 1").get().generation;
const readCursor = db.prepare("SELECT marker FROM sync_cursor WHERE sequence = ?");

function syncPosition(sequence) {
  // Markers survive compaction. A restored DB can reuse a sequence, but it cannot reuse the marker for a lost change.
  return { sequence, generation: syncGeneration, marker: readCursor.get(sequence)?.marker ?? "" };
}

function positionMatches(position) {
  if (!position || position.generation !== syncGeneration || !Number.isSafeInteger(position.sequence) || position.sequence < 0) return false;
  const expected = syncPosition(position.sequence).marker;
  return position.sequence === 0 ? position.marker === "" : Boolean(expected) && position.marker === expected;
}

const readAlertItems = db.prepare("SELECT payload FROM planner_items WHERE type IN ('reminder','task')");
const feedKey = calendarKey(token);

function json(res, code, body) { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); }
function auth(candidate) { if (typeof candidate !== "string") return false; const a = Buffer.from(candidate); const b = Buffer.from(token); return a.length === b.length && timingSafeEqual(a, b); }
async function bodyOf(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 5_000_000) throw new Error("El archivo enviado es demasiado grande.");
    chunks.push(chunk);
  }
  return bytes ? JSON.parse(Buffer.concat(chunks, bytes).toString("utf8")) : {};
}

function storeRecord(item, version) {
  const saved = { ...item, serverVersion: version };
  const payload = JSON.stringify(saved);
  const seq = Number(putChange.run(saved.id, version, payload).lastInsertRowid);
  putItem.run(saved.id, saved.type, payload, version, saved.updatedAt || new Date().toISOString(), seq);
  return seq;
}

function isDateKey(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

function routineLogId(trackerId, day, taskId) {
  return `tracker-log:${trackerId}:${day}:${taskId}`;
}

function completeRoutineDays(link, days, integration) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const tracker = JSON.parse(findItem.get(link.trackerId)?.payload ?? "null");
    const config = tracker?.tracker;
    if (tracker?.type !== "tracker" || tracker.deleted || tracker.conflictOf || config?.kind !== "routine"
      || !config.tasks?.some((task) => task.id === link.taskId)) {
      db.exec("ROLLBACK");
      return false;
    }
    for (const day of days) {
      if (day < config.start || !config.weekdays.includes(new Date(day + "T00:00:00Z").getUTCDay())) continue;
      const id = routineLogId(link.trackerId, day, link.taskId);
      const opId = `${integration}:${id}`;
      if (findOp.get(opId)) continue;
      const current = findItem.get(id);
      const previous = current && JSON.parse(current.payload);
      let version = current?.version ?? 0;
      if (!previous || previous.deleted || previous.trackerEntry?.value !== 1) {
        const now = new Date().toISOString();
        version += 1;
        storeRecord({
          id, type: "trackerLog", title: tracker.title, body: "", tags: [],
          trackerEntry: { trackerId: tracker.id, day, value: 1, routineTaskId: link.taskId },
          createdAt: previous?.createdAt ?? now, updatedAt: now,
        }, version);
      }
      putOp.run(opId, JSON.stringify({ id, version }));
    }
    db.exec("COMMIT");
    return true;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Citas que Alfred encuentra en invitaciones de Gmail (.ics). Cada una queda como evento con id fijo
// "gmail-cita:<uid>", así una actualización del correo cambia el mismo evento y nunca se duplica.
// Si el usuario borró el evento en Quipu, no se vuelve a crear. Si lo editó a mano, sus cambios se respetan
// hasta que el correo traiga una versión nueva de la cita. Una cita cancelada queda con "[Cancelada]".
function recordGmailAppointments(citas) {
  let changed = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const c of citas) {
      const id = `gmail-cita:${createHash("sha1").update(c.uid).digest("hex").slice(0, 24)}`;
      const work = c.de === "example.invalid";
      const source = {
        title: (c.cancelada ? "[Cancelada] " : "") + c.titulo,
        date: c.dia, time: c.hora || undefined, endTime: c.fin || undefined, endDate: c.dia,
        location: work ? undefined : (c.lugar || undefined),
        body: c.enlace ? `Enlace: ${c.enlace}` : "",
      };
      const hash = createHash("sha1").update(JSON.stringify(source)).digest("hex");
      const current = findItem.get(id);
      const previous = current && JSON.parse(current.payload);
      if (previous?.deleted) continue;
      if (previous && previous.gmailHash === hash) continue;
      const now = new Date().toISOString();
      const item = { ...(previous || {}), ...source, id, type: "event",
        tags: previous?.tags ?? [work ? "Trabajo" : "Gmail"], priority: previous?.priority ?? 0,
        completed: previous?.completed ?? false, pinned: previous?.pinned ?? false, important: previous?.important ?? false,
        steps: previous?.steps ?? [], recurrence: "none", source: "gmail", gmailHash: hash,
        createdAt: previous?.createdAt ?? now, updatedAt: now };
      for (const key of ["time", "endTime", "location"]) if (item[key] === undefined) delete item[key];
      storeRecord(item, (current?.version ?? 0) + 1);
      changed++;
    }
    db.exec("COMMIT");
    return changed;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Avisos de las apps de la casa (Bóveda, Mantenimiento, Despensa). Cada aviso se crea una sola vez:
// si la persona lo borra o lo completa en Quipu, no se vuelve a crear ni a cambiar.
const casaApps = { boveda: "Bóveda", mantenimiento: "Mantenimiento", despensa: "Despensa" };
function recordCasaAvisos(app, avisos) {
  const received = [];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const a of avisos) {
      const id = `casa-aviso:${createHash("sha1").update(app + ":" + a.clave).digest("hex").slice(0, 24)}`;
      received.push(a.id);
      if (findItem.get(id)) continue;
      const now = new Date().toISOString();
      const date = a.fecha && a.fecha > today ? a.fecha : today;
      const item = { id, type: "reminder", title: a.titulo.trim(),
        body: `Desde ${casaApps[app]}${a.vence ? ` · fecha límite ${a.vence}` : ""}.`,
        date, time: "09:00", alerts: [0], tags: ["Casa", casaApps[app]], priority: 0,
        completed: false, pinned: false, important: false, steps: [], recurrence: "none",
        source: app, createdAt: now, updatedAt: now };
      storeRecord(item, 1);
    }
    db.exec("COMMIT");
    return received;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Fields that only describe the save itself, not what the person changed.
const bookkeepingFields = new Set(["updatedAt", "serverVersion"]);
function changedFields(from, to) {
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
  return [...keys].filter((key) => !bookkeepingFields.has(key) && JSON.stringify(from[key]) !== JSON.stringify(to[key]));
}
// Combines two edits made from the same starting point when they touched different fields.
// Returns null when both touched the same field or one of them deleted the item.
function mergeFields(base, mine, theirs) {
  if (!base || typeof base !== "object" || base.id !== mine.id || theirs.id !== mine.id) return null;
  const mineChanged = changedFields(base, mine);
  const theirsChanged = new Set(changedFields(base, theirs));
  if (mineChanged.includes("deleted") || theirsChanged.has("deleted")) return null;
  const sameCompletion = mine.completed === true && theirs.completed === true && (mine.type === "task" || mine.type === "reminder");
  const overlaps = mineChanged.filter((key) => theirsChanged.has(key));
  if (overlaps.some((key) => !(sameCompletion && key === "completedAt")
    && JSON.stringify(mine[key]) !== JSON.stringify(theirs[key]))) return null;
  const merged = { ...theirs };
  for (const key of mineChanged) {
    if (sameCompletion && key === "completedAt" && theirsChanged.has(key)) continue;
    if (key in mine) merged[key] = mine[key];
    else delete merged[key];
  }
  merged.updatedAt = new Date().toISOString();
  return merged;
}

function validSyncChange(change) {
  const item = change?.item;
  return typeof change?.opId === "string" && Boolean(change.opId)
    && typeof item?.id === "string" && Boolean(item.id)
    && typeof item?.title === "string" && typeof item.type === "string";
}

function applyChange(change) {
  const known = findOp.get(change.opId);
  if (known) return JSON.parse(known.result);
  const item = change.item;
  if (!item || typeof item.id !== "string" || typeof item.title !== "string" || typeof item.type !== "string") throw new Error("El elemento enviado no es válido.");
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = findItem.get(item.id);
    let result;
    if (current && item.id.startsWith("recurring:") && change.opId === "recurrence-create:" + item.id) {
      result = { id: item.id, version: Number(current.version) };
    } else if (current && Number(current.version) !== Number(change.baseVersion ?? 0)) {
      const entry = item.trackerEntry;
      const sameAutomaticCheck = item.type === "trackerLog" && !item.deleted && entry?.value === 1
        && item.id === routineLogId(entry.trackerId, entry.day, entry.routineTaskId)
        && routineOperations.some((operation) => findOp.get(`${operation}:${item.id}`));
      const currentItem = sameAutomaticCheck && JSON.parse(current.payload);
      const merged = !sameAutomaticCheck && mergeFields(change.base, item, JSON.parse(current.payload));
      if (currentItem && !currentItem.deleted && currentItem.trackerEntry?.value === 1) {
        result = { id: item.id, version: Number(current.version) };
      } else if (merged) {
        const version = Number(current.version) + 1;
        storeRecord(merged, version);
        result = { id: item.id, version, merged: true };
      } else {
        const conflictId = randomUUID();
        storeRecord({ ...item, id: conflictId, title: item.title + " (copia en conflicto)", conflictOf: item.id, updatedAt: new Date().toISOString() }, 1);
        result = { id: item.id, version: Number(current.version), conflictId, conflictVersion: 1 };
      }
    } else {
      const version = current ? Number(current.version) + 1 : 1;
      storeRecord(item, version);
      result = { id: item.id, version };
    }
    putOp.run(change.opId, JSON.stringify(result));
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
function mime(path) { return ({ ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".ico": "image/x-icon" })[extname(path).toLowerCase()] ?? "application/octet-stream"; }
function staticFile(pathname, res) {
  const base = resolve(root, "dist");
  const clean = decodeURIComponent(pathname).replace(/^\/+/, "") || "index.html";
  let file = resolve(base, clean);
  if (file !== base && !file.startsWith(base + sep)) return json(res, 403, { error: "Ruta no permitida." });
  if (!existsSync(file) || !extname(file)) file = resolve(base, "index.html");
  if (!existsSync(file)) return json(res, 404, { error: "Ejecuta npm run build para generar la app." });
  res.writeHead(200, { "Content-Type": mime(file), "Cache-Control": /(?:index\.html|sw\.js)$/.test(file) ? "no-cache" : "public, max-age=3600" });
  createReadStream(file).pipe(res);
}
const handleNoteAudio = createNoteAudio({ db, dataDir, json });
const tezcatlTasks = createTezcatlTasks({ db, dataDir, findItem, storeRecord, findOp, putOp, routineLogId, isDateKey });

// Daily copy of the database in data/backups, keeping the most recent ones.
const backupDir = resolve(dataDir, "backups");
const backupsToKeep = 14;
function backupDatabase() {
  try {
    mkdirSync(backupDir, { recursive: true });
    const day = new Date().toLocaleDateString("sv-SE");
    const target = resolve(backupDir, `planner-${day}.sqlite`);
    if (!existsSync(target)) {
      db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
      // Compact only right after a fresh copy, so the full history stays in the backup.
      compactChanges.run();
    }
    const old = readdirSync(backupDir).filter((name) => /^planner-\d{4}-\d{2}-\d{2}\.sqlite$/.test(name)).sort().slice(0, -backupsToKeep);
    for (const name of old) unlinkSync(resolve(backupDir, name));
  } catch (error) {
    console.error("No se pudo respaldar la base de datos:", error instanceof Error ? error.message : error);
  }
}
backupDatabase();
setInterval(backupDatabase, 60 * 60 * 1000).unref();
async function handleRequest(req, res) {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/api/health" && req.method === "GET") return json(res, 200, { ok: true });
  const feed = /^\/api\/calendar\/([0-9a-f]{32})\.ics$/.exec(url.pathname);
  if (feed && req.method === "GET") {
    const given = Buffer.from(feed[1]);
    if (!timingSafeEqual(given, Buffer.from(feedKey))) return json(res, 404, { error: "Ruta no encontrada." });
    const items = readAlertItems.all().map((row) => JSON.parse(row.payload));
    res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(buildCalendar(items));
  }
  if (url.pathname.startsWith("/api/")) {
    if (!auth(req.headers["x-sync-token"])) return json(res, 401, { error: "Código de sincronización incorrecto." });
    if (url.pathname === "/api/shopping-prices" && req.method === "GET") {
      try { return json(res, 200, await readShoppingPrices()); }
      catch (error) {
        const missing = error?.code === "ENOENT";
        const columns = error?.message === "El Excel necesita columnas de producto, tienda, fecha y precio.";
        return json(res, 503, { error: missing ? "El PC no encuentra el Excel de compras." :
          columns ? error.message : "El PC no pudo leer el Excel de compras." });
      }
    }
    if (url.pathname === "/api/calendar-link" && req.method === "GET") return json(res, 200, { path: "/api/calendar/" + feedKey + ".ics" });
    if (url.pathname === "/api/note-audio" || url.pathname.startsWith("/api/note-audio/")) return handleNoteAudio(req, res, url.pathname);
    const dailyIntegration = dailyIntegrations.get(url.pathname);
    if (dailyIntegration && req.method === "POST") {
      const { link, operation, invalid, missing } = dailyIntegration;
      if (!link || req.socket.remoteAddress !== "127.0.0.1") return json(res, 404, { error: "Ruta no encontrada." });
      try {
        const { days } = await bodyOf(req);
        if (!Array.isArray(days) || !days.length || days.length > 100 || !days.every(isDateKey)) {
          return json(res, 400, { error: invalid });
        }
        if (!completeRoutineDays(link, days, operation)) return json(res, 409, { error: missing });
        return json(res, 200, { ok: true });
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : "No se pudo registrar el cumplimiento." });
      }
    }
    if (url.pathname === "/api/integrations/casa/avisos" && req.method === "POST") {
      if (req.socket.remoteAddress !== "127.0.0.1") return json(res, 404, { error: "Ruta no encontrada." });
      try {
        const { app, avisos } = await bodyOf(req);
        const str = (v, max) => typeof v === "string" && v.length <= max;
        if (!Object.hasOwn(casaApps, app) || !Array.isArray(avisos) || avisos.length > 500 || !avisos.every((a) => str(a?.id, 100) && str(a.clave, 300)
          && str(a.titulo, 300) && a.titulo.trim() && (a.fecha === undefined || isDateKey(a.fecha)) && (a.vence == null || isDateKey(a.vence)))) {
          return json(res, 400, { error: "Avisos no válidos." });
        }
        return json(res, 200, { ok: true, recibidos: recordCasaAvisos(app, avisos) });
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : "No se pudieron registrar los avisos." });
      }
    }
    if (url.pathname === "/api/integrations/alfred/citas" && req.method === "POST") {
      if (req.socket.remoteAddress !== "127.0.0.1") return json(res, 404, { error: "Ruta no encontrada." });
      try {
        const { citas } = await bodyOf(req);
        const hhmm = (v) => v === undefined || v === "" || (typeof v === "string" && /^\d{2}:\d{2}$/.test(v));
        const str = (v, max) => v === undefined || v === "" || (typeof v === "string" && v.length <= max);
        if (!Array.isArray(citas) || citas.length > 500 || !citas.every((c) => typeof c?.uid === "string" && c.uid && c.uid.length <= 1000
          && typeof c.titulo === "string" && c.titulo.trim() && c.titulo.length <= 300 && isDateKey(c.dia) && hhmm(c.hora) && hhmm(c.fin)
          && str(c.lugar, 500) && str(c.de, 200) && (c.enlace === undefined || c.enlace === "" || (typeof c.enlace === "string" && c.enlace.length <= 2000 && /^https:\/\//.test(c.enlace))))) {
          return json(res, 400, { error: "Citas no válidas." });
        }
        return json(res, 200, { ok: true, cambiadas: recordGmailAppointments(citas) });
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : "No se pudieron registrar las citas." });
      }
    }
    // Tareas de la casa cronometradas en Tezcatl (ver server/tezcatl-tareas.mjs).
    if (url.pathname === "/api/integrations/tezcatl/tareas" && req.method === "POST") {
      if (req.socket.remoteAddress !== "127.0.0.1") return json(res, 404, { error: "Ruta no encontrada." });
      try {
        const { tareas } = await bodyOf(req);
        if (!tezcatlTasks.validas(tareas)) return json(res, 400, { error: "Tareas no válidas." });
        return json(res, 200, { ok: true, resultados: tezcatlTasks.registrar(tareas) });
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : "No se pudieron registrar las tareas." });
      }
    }
    const groupedIntegration = groupedIntegrations.get(url.pathname);
    if (groupedIntegration && req.method === "POST") {
      const { links, operation, collection, category, categories, invalid, missing } = groupedIntegration;
      if (!links || req.socket.remoteAddress !== "127.0.0.1") return json(res, 404, { error: "Ruta no encontrada." });
      try {
        const entries = (await bodyOf(req))?.[collection];
        if (!Array.isArray(entries) || !entries.length || entries.length > 100
          || !entries.every((entry) => isDateKey(entry?.day) && categories.includes(entry[category]))) {
          return json(res, 400, { error: invalid });
        }
        let complete = true;
        for (const name of categories) {
          const days = entries.filter((entry) => entry[category] === name).map((entry) => entry.day);
          if (days.length && (!links[name] || !completeRoutineDays(links[name], days, operation))) complete = false;
        }
        if (!complete) return json(res, 409, { error: missing });
        return json(res, 200, { ok: true });
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : "No se pudo registrar el cumplimiento." });
      }
    }
    if (url.pathname === "/api/sync" && req.method === "GET") {
      const since = Math.max(0, Number(url.searchParams.get("since") ?? 0) || 0);
      const head = Number(latestSeq.get().value);
      const generation = url.searchParams.get("generation");
      const marker = url.searchParams.get("marker");
      if (generation !== null && (since > head || !positionMatches({ sequence: since, generation, marker }))) {
        return json(res, 200, { records: [], ...syncPosition(head), reset: true });
      }
      const limit = Math.floor(Number(url.searchParams.get("limit") ?? 0));
      if (limit > 0) {
        const size = Math.min(limit, 2000);
        const rows = readChangePage.all(since, size + 1);
        const more = rows.length > size;
        const page = rows.slice(0, size);
        return json(res, 200, { records: page.map((row) => JSON.parse(row.payload)), more,
          ...syncPosition(more ? Number(page.at(-1).sequence) : head) });
      }
      const records = readChanges.all(since).map((row) => JSON.parse(row.payload));
      return json(res, 200, { records, ...syncPosition(head) });
    }
    if (url.pathname === "/api/sync" && req.method === "POST") {
      let body;
      try { body = await bodyOf(req); }
      catch (error) { return json(res, 400, { error: error instanceof Error ? error.message : "El envío no se pudo leer." }); }
      const changes = Array.isArray(body?.changes) ? body.changes.slice(0, 500) : [];
      if (body?.position !== undefined) {
        if (!positionMatches(body.position)) {
          return json(res, 409, { error: "El PC cambió de respaldo. Vuelve a sincronizar." });
        }
        const acknowledged = [], rejected = [];
        try {
          for (const change of changes) {
            if (!validSyncChange(change)) {
              rejected.push({ opId: change?.opId, error: "El registro enviado no es válido." });
              continue;
            }
            const result = applyChange(change);
            const confirmed = findItem.get(result.conflictId ?? result.id);
            const original = result.conflictId ? findItem.get(result.id) : undefined;
            acknowledged.push({ ...result, opId: change.opId,
              record: confirmed && JSON.parse(confirmed.payload), original: original && JSON.parse(original.payload) });
          }
        } catch {
          // Changes already committed keep their receipts and are safe to retry.
          return json(res, 500, { error: "El PC no pudo confirmar el envío. Se reintentará." });
        }
        return json(res, 200, { acknowledged, rejected });
      }
      try {
        const acknowledged = changes.map((change) => {
          if (!validSyncChange(change)) throw new Error("El registro enviado no es válido.");
          return applyChange(change);
        });
        return json(res, 200, { acknowledged, sequence: Number(latestSeq.get().value) });
      } catch (error) { return json(res, 400, { error: error instanceof Error ? error.message : "No se pudo guardar." }); }
    }
    return json(res, 404, { error: "Ruta no encontrada." });
  }
  staticFile(url.pathname, res);
}
const server = createServer(handleRequest);
server.listen(port, "127.0.0.1", () => {
  console.log("Servidor de Quipu listo en el puerto " + server.address().port + ".");
  if (process.send) process.send({ app: root, datos: dataDir, interfaz: server.address().address, puerto: server.address().port });
});
