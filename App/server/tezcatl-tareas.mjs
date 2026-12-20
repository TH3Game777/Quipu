import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";

const GRUPOS = [
  { nombre: "Aseo hogar", patron: /^aseo\b/i },
  { nombre: "Mascota", patron: /^mascota$/i },
];
const normal = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const minutosDe = (hhmm) => { const m = /^(\d{2}):(\d{2})$/.exec(hhmm || ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

export function createTezcatlTasks({ db, dataDir, findItem, storeRecord, findOp, putOp, routineLogId, isDateKey }) {
  const linkFile = resolve(dataDir, "tezcatl-tareas-link.json");
  const leerVinculos = () => (existsSync(linkFile) ? JSON.parse(readFileSync(linkFile, "utf8")) : {});
  const rutinas = db.prepare("SELECT id, payload, version FROM planner_items WHERE type = 'tracker'");

  function rutinasVivas() {
    return rutinas.all().map((r) => ({ row: r, item: JSON.parse(r.payload) }))
      .filter(({ item }) => !item.deleted && !item.conflictOf && item.tracker?.kind === "routine");
  }
  // Une los grupos con nombres distintos en «Aseo hogar» y «Mascota». Idempotente.
  function unirGrupos() {
    let cambios = 0;
    for (const { row, item } of rutinasVivas()) {
      const g = item.tracker.group || "";
      const destino = GRUPOS.find((x) => x.patron.test(g.trim()));
      if (!destino || g === destino.nombre) continue;
      storeRecord({ ...item, tracker: { ...item.tracker, group: destino.nombre }, updatedAt: new Date().toISOString() }, Number(row.version) + 1);
      cambios++;
    }
    return cambios;
  }
  function buscar(tarea, dia, hora) {
    const buscado = normal(tarea);
    const diaSemana = new Date(dia + "T00:00:00Z").getUTCDay();
    const ahora = minutosDe(hora);
    const candidatos = [];
    for (const { item } of rutinasVivas()) {
      const cfg = item.tracker;
      if (dia < cfg.start || !cfg.weekdays?.includes(diaSemana)) continue;
      for (const t of cfg.tasks || []) {
        const n = normal(t.title);
        if (!n || !(n === buscado || n.startsWith(buscado) || buscado.startsWith(n) || n.includes(buscado))) continue;
        const ini = minutosDe(t.startTime || cfg.startTime), fin = minutosDe(t.endTime || cfg.endTime);
        let distancia = 0;
        if (ahora !== null && ini !== null && fin !== null) distancia = ahora < ini ? ini - ahora : ahora > fin ? ahora - fin : 0;
        else if (ahora !== null && ini !== null) distancia = Math.abs(ahora - ini);
        const hecha = JSON.parse(findItem.get(routineLogId(item.id, dia, t.id))?.payload ?? "null");
        const marcada = !!(hecha && !hecha.deleted && hecha.trackerEntry?.value === 1);
        // Una sesión de Tezcatl de hace menos de 90 min se considera la misma tarea que continúa (suma minutos).
        const horaPrevia = minutosDe(hecha?.tezcatl?.hora);
        const continua = !!(marcada && hecha.tezcatl && (horaPrevia !== null && ahora !== null
          ? Math.abs(ahora - horaPrevia) <= 90
          : Date.now() - Date.parse(hecha.updatedAt || 0) < 90 * 60 * 1000));
        const yaHecha = marcada && !continua;
        candidatos.push({ tracker: item, task: t, ini, yaHecha, continua, puntaje: distancia + (yaHecha ? 10000 : 0) + (n === buscado ? 0 : 1) });
      }
    }
    if (!candidatos.length) return null;
    // 1) Si sigue una sesión reciente, se suma a esa. 2) Si no, la franja pendiente más reciente que ya empezó
    //    (lavar loza a las 11:57 es la del desayuno, no la del almuerzo de las 12:30). 3) Si ninguna ha empezado,
    //    la más cercana. Ajuste del 27-11-2026: antes ganaba la franja más cercana aunque aún no empezara.
    const sigue = candidatos.filter((c) => c.continua);
    if (sigue.length) return sigue[0];
    const empezadas = candidatos.filter((c) => !c.yaHecha && ahora !== null && c.ini !== null && c.ini <= ahora);
    if (empezadas.length) return empezadas.sort((a, b) => b.ini - a.ini)[0];
    candidatos.sort((a, b) => a.puntaje - b.puntaje);
    return candidatos[0];
  }
  function crear(tarea, grupo, dia, vinculos) {
    const now = new Date().toISOString();
    const task = { id: randomUUID(), title: tarea };
    const tracker = { id: randomUUID(), type: "tracker", title: tarea, tags: [],
      body: "Creada por Tezcatl la primera vez que registraste esta tarea desde una pantalla de la casa.",
      tracker: { start: dia, group: grupo, kind: "routine", weekdays: [0, 1, 2, 3, 4, 5, 6], tasks: [task] },
      createdAt: now, updatedAt: now };
    storeRecord(tracker, 1);
    vinculos[normal(tarea)] = { trackerId: tracker.id, taskId: task.id, creada: now };
    writeFileSync(linkFile, JSON.stringify(vinculos, null, 2), "utf8");
    return { tracker, task };
  }

  // entradas: [{ id, tarea, grupo, dia: 'AAAA-MM-DD', hora: 'HH:MM' (fin), minutos }]
  function registrar(entradas) {
    const resultados = [];
    db.exec("BEGIN IMMEDIATE");
    try {
      unirGrupos();
      const vinculos = leerVinculos();
      for (const e of entradas) {
        const opId = `tezcatl-tarea:${e.id}`;
        const previo = findOp.get(opId);
        if (previo) { resultados.push({ id: e.id, ...JSON.parse(previo.result) }); continue; }
        let destino = buscar(e.tarea, e.dia, e.hora), creada = false;
        if (!destino) {
          const v = vinculos[normal(e.tarea)];
          if (v) {
            // Ya se creó una vez; si el usuario la borró, no se vuelve a crear.
            resultados.push({ id: e.id, estado: "omitida", motivo: "La rutina creada para esta tarea fue borrada en Quipu." });
            putOp.run(opId, JSON.stringify({ estado: "omitida" }));
            continue;
          }
          destino = crear(e.tarea, e.grupo || "Aseo hogar", e.dia, vinculos);
          creada = true;
        }
        const { tracker, task } = destino;
        const logId = routineLogId(tracker.id, e.dia, task.id);
        const actual = findItem.get(logId);
        const antes = actual && JSON.parse(actual.payload);
        const minutosPrevios = antes && !antes.deleted && antes.tezcatl ? Number(antes.tezcatl.minutos) || 0 : 0;
        const minutos = minutosPrevios + e.minutos;
        const now = new Date().toISOString();
        storeRecord({
          id: logId, type: "trackerLog", title: tracker.title, body: `${minutos} min · Tezcatl`, tags: [],
          trackerEntry: { trackerId: tracker.id, day: e.dia, value: 1, routineTaskId: task.id },
          tezcatl: { minutos, veces: (antes?.tezcatl?.veces || 0) + 1, hora: e.hora },
          createdAt: antes?.createdAt ?? now, updatedAt: now,
        }, (actual?.version ?? 0) + 1);
        const r = { estado: creada ? "creada" : "registrada", rutina: tracker.title, grupo: tracker.tracker.group || "", minutos };
        putOp.run(opId, JSON.stringify(r));
        resultados.push({ id: e.id, ...r });
      }
      db.exec("COMMIT");
      return resultados;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function validas(entradas) {
    const hhmm = (v) => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);
    return Array.isArray(entradas) && entradas.length > 0 && entradas.length <= 100 && entradas.every((e) =>
      typeof e?.id === "string" && e.id.length <= 100 && typeof e.tarea === "string" && e.tarea.trim() && e.tarea.length <= 120
      && (e.grupo === undefined || (typeof e.grupo === "string" && e.grupo.length <= 60)) && isDateKey(e.dia) && hhmm(e.hora)
      && Number.isInteger(e.minutos) && e.minutos > 0 && e.minutos < 24 * 60);
  }
  return { registrar, validas, unirGrupos };
}
