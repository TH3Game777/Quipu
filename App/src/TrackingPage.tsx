import { useMemo, useRef, useState, type FormEvent } from "react";
import type { PlannerItem } from "./storage";
import { TrackingActivityRow } from "./TrackingActivityRow";
import {
  activityOutcome, activityOutcomes, activityPeriods, dailyActivities, elapsedFraction, habitStats, isActivityDone,
  rollingAverage, scheduledOn, shiftDay, targetProgress, trackerLogId, trackerNames,
  type ActivityOutcome, type ActivityPeriod, type DailyActivity, type Tracker, type TrackerKind,
} from "./tracking";
import "./tracking.css";

type Save = (item: PlannerItem) => Promise<unknown>;

type Props = {
  trackers: Tracker[];
  items: PlannerItem[];
  today: string;
  overdueIds: ReadonlySet<string>;
  onNew: () => void;
  onEdit: (item: Tracker) => void;
  onSave: Save;
};

const number = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 2 });
const shortDate = new Intl.DateTimeFormat("es-CO", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const printDate = (date: string) => shortDate.format(new Date(date + "T00:00:00Z"));
const valueLabel = (value: number, unit: string) => number.format(value) + (unit ? " " + unit : "");
const percent = (value: number) => Math.round(value * 100);

export function TrackingPage({ trackers, items, today, overdueIds, onNew, onEdit, onSave }: Props) {
  const [chosenDay, setDay] = useState<string>();
  const day = chosenDay ?? today;

  const [kind, setKind] = useState<TrackerKind | "all">("all");
  const [group, setGroup] = useState("");
  const [onlyPending, setOnlyPending] = useState(false);
  const [openActivity, setOpenActivity] = useState<string>();
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(() => new Set());
  const saving = useRef(new Set<string>());
  const [activityError, setActivityError] = useState("");
  const selectDay = (date: string) => { setDay(date === today ? undefined : date); setOpenActivity(undefined); };
  const logs = useMemo(() => {
    const byTracker = new Map<string, Map<string, PlannerItem>>();
    for (const item of items) {
      const entry = item.trackerEntry;
      if (item.deleted || item.conflictOf || item.type !== "trackerLog" || !entry) continue;
      const trackerEntries = byTracker.get(entry.trackerId) ?? new Map<string, PlannerItem>();
      trackerEntries.set(trackerLogId(entry.trackerId, entry.day, entry.routineTaskId), item);
      byTracker.set(entry.trackerId, trackerEntries);
    }
    return byTracker;
  }, [items]);
  const groups = [...new Set(trackers.map((item) => item.tracker.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
  const matching = trackers.filter((item) => (!group || item.tracker.group === group) && (kind === "all" || item.tracker.kind === kind));
  const activities = dailyActivities(matching, day, items).map((activity) => {
    const previous = logs.get(activity.tracker.id)?.get(activity.id);
    return { activity, previous, outcome: activityOutcome(previous?.trackerEntry) };
  });
  const pendingActivities = activities.filter(({ outcome }) => !outcome);
  const visibleActivities = onlyPending ? pendingActivities : activities;
  const scheduledIds = new Set(dailyActivities(matching, day).map((activity) => activity.tracker.id));
  const details = matching.filter((item) => item.tracker.kind !== "routine" || !scheduledIds.has(item.id));
  const pendingDetails = details.filter(({ id, tracker }) => (tracker.kind === "target" || tracker.kind === "average")
    && day >= tracker.start && !logs.get(id)?.has(trackerLogId(id, day)));
  const visibleDetails = onlyPending ? pendingDetails : details;
  const pendingCount = pendingActivities.length + pendingDetails.length;

  async function saveActivity(activity: DailyActivity, previous: PlannerItem | undefined, outcome?: ActivityOutcome) {
    if (saving.current.has(activity.id) || activityOutcome(previous?.trackerEntry) === outcome) return;
    const now = new Date().toISOString();
    const record: PlannerItem | undefined = outcome ? {
      id: activity.id, type: "trackerLog", title: activity.title, body: "", tags: [],
      trackerEntry: {
        trackerId: activity.tracker.id, day, value: Number(isActivityDone(outcome)), routineTaskId: activity.taskId, outcome,
      },
      createdAt: previous?.createdAt ?? now, updatedAt: now, serverVersion: previous?.serverVersion ?? 0,
    } : previous && { ...previous, deleted: true };
    if (!record) return;
    saving.current.add(activity.id);
    setSavingIds(new Set(saving.current));
    setActivityError("");
    try {
      await onSave(record);
      setOpenActivity((current) => current === activity.id ? undefined : current);
    } catch {
      setActivityError("No se pudo guardar «" + activity.title + "».");
    } finally {
      saving.current.delete(activity.id);
      setSavingIds(new Set(saving.current));
    }
  }

  return (
    <section className="tracking-page" aria-label="Seguimiento">
      {trackers.length ? <>
        <div className="tracking-toolbar">
          <div>
            <label>Registros del día <input type="date" aria-label="Día de seguimiento" value={day} min="1900-01-01" max={today}
              onChange={(event) => { if (event.target.validity.valid && event.target.value) selectDay(event.target.value); }} /></label>
            {day !== today && <button className="secondary" onClick={() => selectDay(today)}>Hoy</button>}
          </div>
          <div>
            <label>Área o rutina <select value={group} onChange={(event) => setGroup(event.target.value)}>
              <option value="">Todas</option>{groups.map((name) => <option key={name}>{name}</option>)}
            </select></label>
            <button className="secondary tracking-pending" aria-pressed={onlyPending}
              onClick={() => setOnlyPending((value) => !value)}>Por registrar <span>{pendingCount}</span></button>
          </div>
        </div>
        <nav className="tracking-filters" aria-label="Tipos de seguimiento">
          <button aria-pressed={kind === "all"} onClick={() => setKind("all")}>Todos</button>
          {(Object.keys(trackerNames) as TrackerKind[]).map((type) => (
            <button key={type} aria-pressed={kind === type} onClick={() => setKind(type)}>{trackerNames[type]}</button>
          ))}
        </nav>
        {visibleActivities.length > 0 && <div className="activity-list">
          {(Object.keys(activityPeriods) as ActivityPeriod[]).map((period) => {
            const rows = visibleActivities.filter(({ activity }) => activity.period === period);
            if (!rows.length) return null;
            const finished = rows.filter(({ outcome }) => isActivityDone(outcome)).length;
            return <section className="activity-group" key={period} aria-labelledby={"activity-period-" + period}>
              <h2 id={"activity-period-" + period}>{activityPeriods[period]} <small>{finished}/{rows.length} hechas</small></h2>
              <ul>
                {rows.map(({ activity, previous, outcome }) => <TrackingActivityRow
                  key={activity.id} activity={activity} outcome={outcome}
                  overdue={overdueIds.has(activity.id)} busy={savingIds.has(activity.id)}
                  open={openActivity === activity.id}
                  onOpen={(open) => setOpenActivity(open ? activity.id : undefined)}
                  onChange={(next) => void saveActivity(activity, previous, next)}
                  onEdit={() => { setOpenActivity(undefined); onEdit(activity.tracker); }} />)}
              </ul>
            </section>;
          })}
        </div>}
        {activityError && <p className="tracker-error" role="alert">{activityError}</p>}
        {visibleDetails.length > 0 && <section className="tracking-support" aria-labelledby="other-trackers-title">
          <h2 className="tracking-section-title" id="other-trackers-title">Metas e historial</h2>
          <div className="tracking-grid">
            {visibleDetails.map((item) => (
              <TrackerCard key={item.id} item={item} entries={logs.get(item.id)} day={day} today={today}
                onDay={selectDay} onEdit={() => onEdit(item)} onSave={onSave} />
            ))}
          </div>
        </section>}
        {!visibleActivities.length && !visibleDetails.length && <div className="empty tracker-empty">
          <strong>{onlyPending ? "Estás al día con esta selección" : "No hay seguimientos con estos filtros"}</strong>
          <p>{onlyPending ? "Puedes volver a todos los seguimientos para consultar su progreso." : "Prueba otra área o tipo de seguimiento."}</p>
        </div>}
      </> : <div className="empty tracker-empty">
        <strong>Crea tu primer seguimiento</strong>
        <p>Registra un hábito, crea una rutina, mide una meta o arma un proyecto por hitos.</p>
        <button className="secondary" onClick={onNew}>Empezar</button>
      </div>}
    </section>
  );
}

function TrackerCard({ item, entries, day, today, onDay, onEdit, onSave }: {
  item: Tracker; entries?: Map<string, PlannerItem>; day: string; today: string;
  onDay: (day: string) => void; onEdit: () => void; onSave: Save;
}) {
  const config = item.tracker;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const entry = entries?.get(trackerLogId(item.id, day));
  const linked = [...(entries?.values() ?? [])].flatMap((row) => row.trackerEntry ? [row.trackerEntry] : []);
  const byDay = new Map(linked.map((entry) => [entry.day, entry]));
  const history = linked.filter((value) => value.day >= config.start && value.day <= day).sort((a, b) => a.day.localeCompare(b.day));
  const selectedValue = entry?.trackerEntry?.value;

  async function save(item: PlannerItem) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave(item);
    } catch {
      setError("No se pudo guardar el cambio.");
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  }

  function log(value: number) {
    if (!Number.isFinite(value)) return;
    const now = new Date().toISOString();
    void save({
      id: trackerLogId(item.id, day), type: "trackerLog", title: item.title, body: "",
      trackerEntry: { trackerId: item.id, day, value }, tags: [],
      createdAt: entry?.createdAt ?? now, updatedAt: now, serverVersion: entry?.serverVersion ?? 0,
    });
  }

  function logNumber(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("amount") as HTMLInputElement;
    log(input.valueAsNumber);
  }

  const remove = entry && <button className="tracker-link" disabled={busy}
    onClick={() => void save({ ...entry, deleted: true })}>Quitar registro</button>;

  let details;
  let summary = trackerNames[config.kind];
  if (config.kind === "habit") {
    const stats = habitStats(config, byDay, day);
    summary = stats.streak + (stats.streak === 1 ? " día de racha" : " días de racha");
    const rate = stats.recorded ? percent(stats.successful / stats.recorded) + "%" : "—";
    details = <>
      <div className="tracker-stats">
        <div><strong>{stats.streak}</strong><span>Racha actual</span></div>
        <div><strong>{stats.best}</strong><span>Mejor racha</span></div>
        <div><strong>{rate}</strong><span>Cumplimiento registrado</span></div>
      </div>
      <div className="habit-history" aria-label="Últimos 14 días">
        {Array.from({ length: 14 }, (_, i) => shiftDay(day, i - 13)).map((date) => {
          const outcome = scheduledOn(config, date) ? activityOutcome(byDay.get(date)) : undefined;
          const state = outcome ? activityOutcomes[outcome] : scheduledOn(config, date) ? "Sin registro" : "Libre";
          return <button key={date} className={"habit-day " + (isActivityDone(outcome) ? "met" : outcome === "missed" ? "missed" : "")}
            aria-label={printDate(date) + ": " + state} aria-pressed={date === day} onClick={() => onDay(date)}>{date.slice(8, 10)}</button>;
        })}
      </div>
    </>;
  } else if (config.kind === "routine") {
    summary = day < config.start ? "Aún no inicia" : "Sin programación";
    details = <p className="tracker-muted">{summary} para este día.</p>;
  } else if (config.kind === "project") {
    const done = config.milestones.filter((step) => step.completedAt && step.completedAt <= day).length;
    const progress = config.milestones.length ? done / config.milestones.length : 0;
    summary = done + " de " + config.milestones.length + " hitos";
    details = <>
      <Progress value={progress} time={item.date ? elapsedFraction(config.start, item.date, day) : undefined}
        label={`${done} de ${config.milestones.length} hitos`} />
      {config.milestones.length ? <ul className="tracker-checklist">
        {config.milestones.map((step) => <li key={step.id}>
          <label>
            <input type="checkbox" checked={Boolean(step.completedAt && step.completedAt <= day)}
              disabled={busy || day !== today || day < config.start} onChange={(event) => void save({
                ...item, tracker: { ...config, milestones: config.milestones.map((milestone) => milestone.id === step.id
                  ? { ...milestone, completedAt: event.target.checked ? today : undefined }
                  : milestone) },
              })} />
            <span>{step.title}</span>
            {step.due && <time dateTime={step.due}>{printDate(step.due)}</time>}
          </label>
        </li>)}
      </ul> : <button className="tracker-link" onClick={onEdit}>Añadir hitos</button>}
    </>;
  } else {
    const rolling = config.kind === "average" ? rollingAverage(history, day, config.window) : undefined;
    const current = config.kind === "target" ? history.at(-1)?.value ?? config.baseline
      : rolling?.average;
    if (current !== undefined) summary = valueLabel(current, config.unit);
    const pace = item.date ? elapsedFraction(config.start, item.date, day) : 0;
    const paceValue = config.kind === "target" ? config.baseline + (config.target - config.baseline) * pace : undefined;
    const averageMet = config.kind === "average" && current !== undefined
      && (config.atMost ? current <= config.target : current >= config.target);
    details = <>
      <div className="tracker-stats">
        <div><strong>{current === undefined ? "—" : valueLabel(current, config.unit)}</strong>
          <span>{config.kind === "target" ? "Valor actual" : `Promedio de ${config.window} días`}</span></div>
        <div><strong>{valueLabel(config.target, config.unit)}</strong>
          <span>{config.kind === "target" ? "Meta" : config.atMost ? "Como máximo" : "Al menos"}</span></div>
      </div>
      {config.kind === "target" ? <Progress value={targetProgress(config.baseline, config.target, current ?? config.baseline)}
        time={pace} label={`Valor al ritmo previsto: ${valueLabel(paceValue ?? config.baseline, config.unit)}`} />
        : <p className={averageMet ? "tracker-good" : "tracker-muted"}>
          {current === undefined ? "Aún sin registros en este período." : averageMet ? "Dentro del objetivo." : "Fuera del objetivo."}
          {rolling && rolling.count > 0 && ` ${rolling.count} ${rolling.count === 1 ? "registro" : "registros"}.`}
        </p>}
      <NumericHistory values={history.slice(-14)} unit={config.unit} onDay={onDay} />
      {day >= config.start ? <form className="tracker-log-actions" onSubmit={logNumber}>
        <label className="tracker-amount">Valor<input key={day + ":" + selectedValue} name="amount" type="number" step="any"
          defaultValue={selectedValue ?? ""} required /></label>
        <button className="secondary" type="submit" disabled={busy}>{entry ? "Actualizar" : "Registrar"}</button>
        {remove}
      </form> : <p className="tracker-muted">Aún no inicia.</p>}
    </>;
  }

  return <details className="tracker-card tracking-summary-card">
    <summary>
      <strong>{item.title}</strong>
      <small>{summary}</small>
    </summary>
    <div className="tracking-summary-content">
      <header>
        <p className="tracker-category">{trackerNames[config.kind]}{config.group && " · " + config.group}</p>
        <button className="tracker-link" onClick={onEdit} aria-label={"Editar " + item.title}>Editar</button>
      </header>
      {item.body && <p className="tracker-note">{item.body}</p>}
      {item.date && <p className="tracker-muted">Hasta el <time dateTime={item.date}>{printDate(item.date)}</time></p>}
      {details}
      {error && <p className="tracker-error" role="alert">{error}</p>}
    </div>
  </details>;
}

function Progress({ value, time, label }: { value: number; time?: number; label: string }) {
  return <div className="tracker-progress">
    <div className="tracker-progress-label"><span>{label}</span><strong>{percent(value)}%</strong></div>
    <div className="tracker-track" role="progressbar" aria-label="Avance" aria-valuenow={percent(value)}>
      <div className={time !== undefined && value < time ? "behind" : ""} style={{ width: percent(value) + "%" }} />
      {time !== undefined && <i style={{ left: `clamp(0px, ${percent(time)}%, calc(100% - 2px))` }} />}
    </div>
  </div>;
}

function NumericHistory({ values, unit, onDay }: {
  values: { day: string; value: number }[]; unit: string; onDay: (day: string) => void;
}) {
  if (!values.length) return null;
  const low = Math.min(...values.map((entry) => entry.value));
  const high = Math.max(...values.map((entry) => entry.value));
  return <div className="tracker-samples" aria-label="Valores recientes">
    {values.map(({ day, value }) => {
      const label = `${printDate(day)}: ${valueLabel(value, unit)}`;
      const height = high === low ? 45 : 15 + 85 * (value - low) / (high - low);
      return <button key={day} type="button" title={label} aria-label={label}
        onClick={() => onDay(day)}><i style={{ height: height + "%" }} /></button>;
    })}
  </div>;
}
