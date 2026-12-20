import { useState, type FormEvent } from "react";
import {
  formatRoutineTimeInput, isRoutineWindowValid, trackerNames, type Milestone, type RoutineTask, type Tracker, type TrackerConfig, type TrackerKind,
} from "./tracking";

const days: { value: number; label: string; name: string }[] = [
  { value: 1, label: "L", name: "Lunes" }, { value: 2, label: "M", name: "Martes" },
  { value: 3, label: "X", name: "Miércoles" }, { value: 4, label: "J", name: "Jueves" },
  { value: 5, label: "V", name: "Viernes" }, { value: 6, label: "S", name: "Sábado" },
  { value: 0, label: "D", name: "Domingo" },
];

const descriptions: Record<TrackerKind, string> = {
  habit: "Registra si cumpliste en los días que elijas.",
  routine: "Agrupa varias tareas y márcalas por separado cada día.",
  target: "Mide cuánto te acercas a un valor antes de una fecha.",
  average: "Compara tu promedio de los últimos 7 o 30 días con un objetivo.",
  project: "Divide un plan en hitos y marca los que hayas terminado.",
};

const id = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

type Props = {
  current: Tracker | "new";
  today: string;
  groups: string[];
  onClose: () => void;
  onSave: (item: Tracker) => Promise<unknown>;
};

export function TrackerEditor({ current, today, groups, onClose, onSave }: Props) {
  const previous = current === "new" ? undefined : current;
  const config = previous?.tracker;
  const [kind, setKind] = useState<TrackerKind>(config?.kind ?? "habit");
  const [title, setTitle] = useState(previous?.title ?? "");
  const [body, setBody] = useState(previous?.body ?? "");
  const [group, setGroup] = useState(config?.group ?? "");
  const [start, setStart] = useState(config?.start ?? today);
  const [due, setDue] = useState(previous?.date ?? "");
  const [weekdaysByKind, setWeekdaysByKind] = useState(() => ({
    habit: config?.kind === "habit" ? config.weekdays : days.map((day) => day.value),
    routine: config?.kind === "routine" ? config.weekdays : days.map((day) => day.value),
  }));
  const scheduleKind = kind === "routine" ? "routine" : "habit";
  const weekdays = weekdaysByKind[scheduleKind];
  const [avoid, setAvoid] = useState(config?.kind === "habit" && config.avoid);
  const [baseline, setBaseline] = useState(config?.kind === "target" ? String(config.baseline) : "0");
  const [target, setTarget] = useState(config?.kind === "target" || config?.kind === "average" ? String(config.target) : "");
  const [unit, setUnit] = useState(config?.kind === "target" || config?.kind === "average" ? config.unit : "");
  const [windowDays, setWindowDays] = useState<7 | 30>(config?.kind === "average" ? config.window : 7);
  const [atMost, setAtMost] = useState(config?.kind === "average" && config.atMost);
  const [milestones, setMilestones] = useState<Milestone[]>(config?.kind === "project" ? config.milestones : []);
  const legacyRoutineWindow = config?.kind === "routine" ? config.tasks.find((task) => task.startTime && task.endTime) : undefined;
  const [routineStartTime, setRoutineStartTime] = useState(config?.kind === "routine" ? config.startTime ?? legacyRoutineWindow?.startTime ?? "" : "");
  const [routineEndTime, setRoutineEndTime] = useState(config?.kind === "routine" ? config.endTime ?? legacyRoutineWindow?.endTime ?? "" : "");
  const [routineTasks, setRoutineTasks] = useState<RoutineTask[]>(() => config?.kind === "routine" ? config.tasks : [{ id: id(), title: "" }]);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  function selectWeekday(day: number, checked: boolean) {
    setWeekdaysByKind((current) => {
      const selected = new Set(current[scheduleKind]);
      if (checked) selected.add(day);
      else selected.delete(day);
      return { ...current, [scheduleKind]: days.map(({ value }) => value).filter((value) => selected.has(value)) };
    });
  }

  const updateMilestone = (key: string, patch: Partial<Milestone>) => {
    setMilestones((list) => list.map((item) => item.id === key ? { ...item, ...patch } : item));
  };

  const updateRoutineTask = (key: string, patch: Partial<RoutineTask>) => {
    setRoutineTasks((tasks) => tasks.map((task) => task.id === key ? { ...task, ...patch } : task));
  };

  async function store(item: Tracker) {
    setBusy(true);
    setError("");
    try {
      await onSave(item);
      onClose();
    } catch {
      setError("No se pudo guardar. Vuelve a intentarlo.");
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !title.trim() || !start) return;
    if ((kind === "habit" || kind === "routine") && !weekdays.length) { setError("Elige al menos un día."); return; }
    if (kind === "target" && Number(baseline) === Number(target)) {
      setError("El valor inicial y la meta deben ser distintos.");
      return;
    }
    const numeric = kind === "target" || kind === "average";
    if (numeric && (!target || !Number.isFinite(Number(target)))) return;
    const shared = { start, group: group.trim() };
    let tracker: TrackerConfig;
    switch (kind) {
      case "habit": tracker = { ...shared, kind, weekdays, avoid }; break;
      case "routine": {
        const tasks = routineTasks.map((task) => ({ id: task.id, title: task.title.trim() })).filter((task) => task.title);
        if (!tasks.length) { setError("Añade al menos una tarea a la rutina."); return; }
        const startTime = formatRoutineTimeInput(routineStartTime) || undefined;
        const endTime = formatRoutineTimeInput(routineEndTime) || undefined;
        if (!isRoutineWindowValid({ startTime, endTime })) {
          setError("Indica un rango horario completo para la rutina, con una hora de fin posterior.");
          return;
        }
        tracker = { ...shared, kind, weekdays, startTime, endTime, tasks };
        break;
      }
      case "target": tracker = { ...shared, kind, baseline: Number(baseline), target: Number(target), unit: unit.trim() }; break;
      case "average": tracker = { ...shared, kind, target: Number(target), unit: unit.trim(), window: windowDays, atMost }; break;
      case "project": tracker = { ...shared, kind, milestones: milestones.map((milestone) => ({ ...milestone, title: milestone.title.trim() })).filter((milestone) => milestone.title) }; break;
    }
    const now = new Date().toISOString();
    void store({
      id: previous?.id ?? id(), type: "tracker", title: title.trim(), body: body.trim(), tracker,
      createdAt: previous?.createdAt ?? now, updatedAt: now, serverVersion: previous?.serverVersion ?? 0,
      tags: previous?.tags ?? [], date: kind === "project" || kind === "target" ? due || undefined : undefined,
      conflictOf: previous?.conflictOf,
    });
  }

  return (
    <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <form className="modal tracker-editor" onSubmit={submit} role="dialog" aria-modal="true"
        aria-labelledby="tracker-editor-title" onKeyDown={(event) => { if (event.key === "Escape" && !busy) onClose(); }}>
        <div className="modal-head">
          <h2 id="tracker-editor-title">{previous ? "Editar seguimiento" : "Nuevo seguimiento"}</h2>
          <button type="button" className="x" aria-label="Cerrar" onClick={onClose} disabled={busy}>×</button>
        </div>
        {!previous && <div className="tracker-kind-picker" aria-label="Tipo de seguimiento">
          {(Object.keys(trackerNames) as TrackerKind[]).map((value) => (
            <button type="button" key={value} aria-pressed={kind === value}
              onClick={() => { setKind(value); setError(""); }}>{trackerNames[value]}</button>
          ))}
        </div>}
        <p className="tracker-help">{descriptions[kind]}</p>
        <label>{kind === "routine" ? "Nombre de la rutina" : "Nombre"}<input value={title}
          placeholder={kind === "routine" ? "Ej. Limpieza después del almuerzo" : undefined} onChange={(event) => setTitle(event.target.value)} required autoFocus maxLength={140} /></label>
        <div className="form-grid">
          <label>Área o rutina<input list="tracker-groups" value={group} onChange={(event) => setGroup(event.target.value)}
            placeholder="Ej. Rutina de mañana" maxLength={80} />
            <datalist id="tracker-groups">{groups.map((name) => <option key={name} value={name} />)}</datalist>
          </label>
          <label>Fecha de inicio<input type="date" value={start} onChange={(event) => setStart(event.target.value)}
            min="1900-01-01" max="9999-12-31" required /></label>
        </div>
        {(kind === "target" || kind === "project") && <label>Fecha límite
          <input type="date" value={due} onChange={(event) => setDue(event.target.value)} min={start}
            max="9999-12-31" required={kind === "target"} />
        </label>}
        {kind === "habit" && <label>Qué quieres hacer
            <select value={avoid ? "avoid" : "do"} onChange={(event) => setAvoid(event.target.value === "avoid")}>
              <option value="do">Practicar un hábito</option><option value="avoid">Evitar un hábito</option>
            </select>
          </label>}
        {(kind === "habit" || kind === "routine") && <fieldset className="tracker-weekdays" disabled={busy}>
          <legend>Días programados</legend>
          <div className="tracker-weekday-grid">
            {days.map((day) => <label key={day.value}>
              <input type="checkbox" aria-label={day.name} checked={weekdays.includes(day.value)}
                onChange={(event) => selectWeekday(day.value, event.currentTarget.checked)} />
              <span aria-hidden="true">{day.label}</span>
            </label>)}
          </div>
        </fieldset>}
        {kind === "routine" && <fieldset className="tracker-routine-fields">
          <legend>Tareas de la rutina</legend>
          <p className="tracker-help">El rango horario es opcional y se aplica a todas las tareas.</p>
          <div className="routine-task-hours">
            <label>Desde<input inputMode="numeric" placeholder="00:00" maxLength={5} aria-label="Hora de inicio para todas las tareas"
              value={routineStartTime} onChange={(event) => setRoutineStartTime(formatRoutineTimeInput(event.target.value))} /></label>
            <label>Hasta<input inputMode="numeric" placeholder="00:00" maxLength={5} aria-label="Hora de fin para todas las tareas"
              value={routineEndTime} onChange={(event) => setRoutineEndTime(formatRoutineTimeInput(event.target.value))} /></label>
          </div>
          {routineTasks.map((task, index) => (
            <div key={task.id}>
              <input value={task.title} aria-label={"Tarea " + (index + 1)} placeholder={index === 0 ? "Ej. Lavar la loza del desayuno" : "Nombre de la tarea"}
                onChange={(event) => updateRoutineTask(task.id, { title: event.target.value })} maxLength={140} />
              <button type="button" className="secondary" aria-label={"Quitar tarea " + (index + 1)}
                onClick={() => setRoutineTasks((tasks) => tasks.filter((row) => row.id !== task.id))}>×</button>
            </div>
          ))}
          <button type="button" className="secondary" onClick={() => setRoutineTasks((tasks) => [...tasks, { id: id(), title: "" }])}>＋ Añadir otra tarea</button>
        </fieldset>}
        {(kind === "target" || kind === "average") && <>
          <div className="form-grid">
            {kind === "target" && <label>Valor inicial<input type="number" step="any" value={baseline}
              onChange={(event) => setBaseline(event.target.value)} required /></label>}
            <label>{kind === "average" ? "Promedio objetivo" : "Valor meta"}<input type="number" step="any" value={target}
              onChange={(event) => setTarget(event.target.value)} required /></label>
            {kind === "average" && <label>Condición
              <select value={atMost ? "max" : "min"} onChange={(event) => setAtMost(event.target.value === "max")}>
                <option value="min">Al menos</option><option value="max">Como máximo</option>
              </select>
            </label>}
          </div>
          <div className="form-grid">
            <label>Unidad<input value={unit} onChange={(event) => setUnit(event.target.value)} placeholder="Ej. kg, horas, páginas" maxLength={32} /></label>
            {kind === "average" && <label>Período
              <select value={windowDays} onChange={(event) => setWindowDays(event.target.value === "30" ? 30 : 7)}>
                <option value={7}>Últimos 7 días</option><option value={30}>Últimos 30 días</option>
              </select>
            </label>}
          </div>
        </>}
        {kind === "project" && <fieldset className="tracker-milestone-fields">
          <legend>Hitos</legend>
          {milestones.map((milestone, index) => (
            <div key={milestone.id}>
              <input value={milestone.title} aria-label={`Nombre del hito ${index + 1}`} placeholder="Nombre del hito"
                onChange={(event) => updateMilestone(milestone.id, { title: event.target.value })} maxLength={140} />
              <input type="date" aria-label={`Fecha del hito ${index + 1}`} value={milestone.due ?? ""} min={start} max={due || "9999-12-31"}
                onChange={(event) => updateMilestone(milestone.id, { due: event.target.value || undefined })} />
              <button type="button" className="secondary" aria-label={`Quitar hito ${index + 1}`}
                onClick={() => setMilestones((items) => items.filter((item) => item.id !== milestone.id))}>×</button>
            </div>
          ))}
          <button type="button" className="secondary" onClick={() => setMilestones((items) => [...items, { id: id(), title: "" }])}>＋ Añadir hito</button>
        </fieldset>}
        <label>Notas<textarea rows={2} value={body} onChange={(event) => setBody(event.target.value)} /></label>
        {error && <p className="tracker-error" role="alert">{error}</p>}
        {confirmDelete && <div className="info-box warning"><strong>¿Quitar este seguimiento y su historial de la vista?</strong>
          <button type="button" className="secondary" disabled={busy} onClick={() => previous && void store({ ...previous, deleted: true })}>Confirmar eliminación</button>
        </div>}
        <div className="modal-actions">
          {previous && !confirmDelete && <button type="button" className="delete-button" disabled={busy} onClick={() => setConfirmDelete(true)}>Eliminar</button>}
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="submit" className="primary" disabled={busy}>Guardar</button>
        </div>
      </form>
    </div>
  );
}
