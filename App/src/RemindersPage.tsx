import { useMemo, useState, type FormEvent } from "react";
import type { PlannerItem } from "./storage";
import { repeatSummary, repeats } from "./recurrence";
import { parseQuickEvent } from "./quickEvent";
import "./reminders.css";

// Reminders and To Do together, laid out like the iPhone Reminders app.
export type SmartView = "today" | "scheduled" | "all" | "flagged" | "notes" | "completed";
type View = { kind: "home" } | { kind: "smart"; id: SmartView } | { kind: "list"; name: string };

export const defaultLists = ["Personal", "Compras hogar", "Compras mercado", "Compras bienes"];

export type NewReminder = Partial<PlannerItem> & { title: string };

type Props = {
  items: PlannerItem[];
  today: string;
  nowTime: string;
  noteTitles: Map<string, string>;
  onToggle: (item: PlannerItem) => void;
  onOpen: (item: PlannerItem) => void;
  onAdd: (item: NewReminder) => Promise<unknown>;
  onUpdate: (item: PlannerItem, changes: Partial<PlannerItem>) => void;
  onCreateList: (name: string) => Promise<unknown>;
  onOpenNote: (id: string) => void;
  onSettings: () => void;
};

const fromKey = (key: string) => { const p = key.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const keyOf = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
const addDays = (key: string, days: number) => { const d = fromKey(key); d.setDate(d.getDate() + days); return keyOf(d); };
const listOf = (item: PlannerItem) => item.listName || (item.type === "task" ? "Tareas" : "Personal");
const byWhen = (a: PlannerItem, b: PlannerItem) => (a.date || "9999").localeCompare(b.date || "9999") || (a.time || "99").localeCompare(b.time || "99") || a.createdAt.localeCompare(b.createdAt);
const prioMark = (item: PlannerItem) => ["", "!", "!!", "!!!"][item.priority ?? 0] ?? "";

const smart: { id: SmartView; label: string; icon: string; tint: string }[] = [
  { id: "today", label: "Hoy", tint: "#72d5ff", icon: "M4 7h16v13H4zM4 11h16M9 3v4M15 3v4" },
  { id: "scheduled", label: "Programados", tint: "#ff7a6b", icon: "M8 6h12M8 12h12M8 18h12M4 6h.5M4 12h.5M4 18h.5" },
  { id: "all", label: "Todos", tint: "#c9dde5", icon: "M4 5h16v14H4zM4 10h16" },
  { id: "flagged", label: "Marcados", tint: "#ffcf83", icon: "M6 21V4h11l-2 4 2 4H6" },
  { id: "notes", label: "Desde notas", tint: "#56e3c1", icon: "M6 3h9l4 4v14H6zM9 12h7M9 16h5" },
  { id: "completed", label: "Completados", tint: "#87a3b1", icon: "m5 12 4 4 10-10" },
];
const listIcons: Record<string, string> = {
  "Personal": "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  "Compras hogar": "M3 11 12 4l9 7M5 10v10h14V10",
  "Compras mercado": "M3 5h2l2.5 11h11L21 8H7M9 20h.5M17 20h.5",
  "Compras bienes": "M4 8h16v12H4zM9 8V5h6v3",
};
const genericListIcon = "M8 6h12M8 12h12M8 18h12M4 6h.5M4 12h.5M4 18h.5";

export function RemindersPage(props: Props) {
  const { items, today } = props;
  const [view, setView] = useState<View>({ kind: "home" });
  const [showDone, setShowDone] = useState(false);
  const [query, setQuery] = useState("");
  const [newList, setNewList] = useState<string | null>(null);

  const all = useMemo(() => items.filter((item) => (item.type === "reminder" || item.type === "task") && !item.conflictOf), [items]);
  const open = all.filter((item) => !item.completed);
  const inSmart = (id: SmartView, item: PlannerItem) => {
    if (id === "completed") return Boolean(item.completed);
    if (item.completed) return false;
    if (id === "today") return Boolean(item.date && item.date <= today) || item.myDay === today;
    if (id === "scheduled") return Boolean(item.date);
    if (id === "flagged") return Boolean(item.important);
    if (id === "notes") return Boolean(item.sourceNoteId);
    return true;
  };
  const lists = useMemo(() => {
    const named = new Set([...defaultLists, ...items.filter((item) => item.type === "taskList").map((item) => item.title), ...all.map(listOf)]);
    return [...defaultLists, ...[...named].filter((name) => !defaultLists.includes(name)).sort((a, b) => a.localeCompare(b, "es"))];
  }, [items, all]);

  if (query.trim()) {
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const found = all.filter((item) => words.every((word) => (item.title + " " + item.body + " " + listOf(item)).toLocaleLowerCase().includes(word))).sort(byWhen);
    return <section className="rem" aria-label="Recordatorios">
      <SearchBox value={query} onChange={setQuery} />
      <Rows {...props} rows={found} showList empty="No hay recordatorios con esas palabras." />
    </section>;
  }

  if (view.kind === "home") {
    return <section className="rem" aria-label="Recordatorios">
      <SearchBox value={query} onChange={setQuery} />
      <div className="rem-cards">
        {smart.map((card) => <button type="button" key={card.id} className="rem-card" onClick={() => { setShowDone(false); setView({ kind: "smart", id: card.id }); }}>
          <span className="rem-card-top">
            <span className="rem-card-icon" style={{ background: card.tint }}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d={card.icon} /></svg></span>
            <strong>{all.filter((item) => inSmart(card.id, item)).length}</strong>
          </span>
          <span className="rem-card-label">{card.label}</span>
        </button>)}
      </div>
      <h2 className="rem-heading">Mis listas</h2>
      <div className="rem-group">
        {lists.map((name) => <button type="button" key={name} className="rem-list-row" onClick={() => { setShowDone(false); setView({ kind: "list", name }); }}>
          <span className="rem-list-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true"><path d={listIcons[name] ?? genericListIcon} /></svg></span>
          <span className="rem-list-name">{name}</span>
          <span className="rem-list-count">{open.filter((item) => listOf(item) === name).length}</span>
          <span className="rem-chevron" aria-hidden="true">›</span>
        </button>)}
      </div>
      {newList !== null && <form className="rem-new-list" onSubmit={(event) => {
        event.preventDefault();
        const name = newList.trim();
        if (!name) return;
        void props.onCreateList(name).then(() => { setNewList(null); setView({ kind: "list", name }); });
      }}>
        <input autoFocus aria-label="Nombre de la lista" value={newList} onChange={(event) => setNewList(event.target.value)} placeholder="Nombre de la lista" />
        <button type="submit" className="primary">Crear</button>
        <button type="button" className="secondary" onClick={() => setNewList(null)}>Cancelar</button>
      </form>}
      <AlertsTip onSettings={props.onSettings} />
      <div className="rem-bottom">
        <button type="button" className="rem-new" onClick={() => setView({ kind: "list", name: "Personal" })}>
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor" /><path d="M12 7v10M7 12h10" stroke="#07131d" strokeWidth="2.2" /></svg>
          Nuevo recordatorio
        </button>
        <button type="button" className="rem-link" onClick={() => setNewList("")}>Añadir lista</button>
      </div>
    </section>;
  }

  const title = view.kind === "list" ? view.name : smart.find((card) => card.id === view.id)!.label;
  const inView = (item: PlannerItem) => view.kind === "list" ? listOf(item) === view.name : inSmart(view.id, item);
  const pending = all.filter((item) => !item.completed && inView(item));
  const doneHere = view.kind === "list" ? all.filter((item) => item.completed && listOf(item) === view.name) : [];
  const completedView = view.kind === "smart" && view.id === "completed";
  const rows = completedView
    ? all.filter((item) => item.completed).sort((a, b) => (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt)).slice(0, 200)
    : [...pending.sort(byWhen), ...(showDone ? doneHere : [])];
  const defaults: Partial<PlannerItem> = view.kind === "list" ? { listName: view.name }
    : view.id === "flagged" ? { important: true } : view.id === "today" ? { date: today } : {};

  return <section className="rem" aria-label={title}>
    <div className="rem-top">
      <button type="button" className="rem-back" onClick={() => setView({ kind: "home" })}>
        <svg width="11" height="18" viewBox="0 0 11 18" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M9 1.5 1.8 9 9 16.5" /></svg> Listas
      </button>
      {view.kind === "list" && doneHere.length > 0 && <button type="button" className="rem-link" onClick={() => setShowDone(!showDone)}>{showDone ? "Ocultar completados" : "Mostrar completados"}</button>}
    </div>
    <h1 className={"rem-title" + (view.kind === "smart" && view.id === "scheduled" ? " rem-title-scheduled" : "")}>{title}</h1>
    {!completedView && <p className="rem-sub">{pending.length} pendientes{view.kind === "list" ? " · " + doneHere.length + " completados" : ""}</p>}

    {view.kind === "smart" && view.id === "scheduled"
      ? <Scheduled {...props} rows={pending} />
      : <Rows {...props} rows={rows} showList={view.kind === "smart"} empty={completedView ? "Aún no has completado nada." : "Nada pendiente aquí."} />}

    {!completedView && <QuickAdd today={today} defaults={defaults} onAdd={props.onAdd} />}
    {view.kind === "list" && doneHere.length > 0 && <div className="rem-bottom rem-bottom-inline">
      <span />
      <button type="button" className="rem-link" onClick={() => doneHere.filter((item) => !repeats(item)).forEach((item) => props.onUpdate(item, { completed: false, completedAt: undefined }))}>Desmarcar todo</button>
    </div>}
  </section>;
}

function SearchBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <label className="rem-search">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
    <input aria-label="Buscar recordatorios" value={value} onChange={(event) => onChange(event.target.value)} placeholder="Buscar" />
  </label>;
}

function whenText(item: PlannerItem, today: string) {
  if (!item.date) return "";
  const day = item.date === today ? "Hoy" : item.date === addDays(today, 1) ? "Mañana" : item.date === addDays(today, -1) ? "Ayer"
    : item.date > today && item.date < addDays(today, 7) ? new Intl.DateTimeFormat("es-CO", { weekday: "long" }).format(fromKey(item.date))
    : new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", ...(item.date.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) }).format(fromKey(item.date));
  return day.charAt(0).toUpperCase() + day.slice(1) + (item.time ? ", " + item.time : "");
}
function isLate(item: PlannerItem, today: string, nowTime: string) {
  return !item.completed && Boolean(item.date) && (item.date! < today || (item.date === today && Boolean(item.time) && item.time! < nowTime));
}

function Rows({ rows, today, nowTime, noteTitles, onToggle, onOpen, onOpenNote, showList, empty }: Props & { rows: PlannerItem[]; showList?: boolean; empty: string }) {
  if (!rows.length) return <p className="rem-empty">{empty}</p>;
  return <div className="rem-rows">
    {rows.map((item) => {
      const late = isLate(item, today, nowTime);
      const note = item.sourceNoteId ? noteTitles.get(item.sourceNoteId) : undefined;
      const meta = [whenText(item, today), repeats(item) ? repeatSummary(item) : "", showList ? item.listName || (item.type === "task" ? "Tareas" : "Personal") : "", item.type === "task" ? "To Do" : "",
        item.steps?.length ? item.steps.filter((step) => step.completed).length + "/" + item.steps.length + " subtareas" : ""].filter(Boolean);
      return <div key={item.id} className={"rem-row" + (item.completed ? " rem-done" : "")}>
        <button type="button" className="rem-check" aria-label={(item.completed ? "Desmarcar " : "Completar ") + (item.title || "recordatorio")} aria-pressed={Boolean(item.completed)} onClick={() => onToggle(item)}>
          {item.completed && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#07131d" strokeWidth="3.2" aria-hidden="true"><path d="m5 12 4 4 10-10" /></svg>}
        </button>
        <div className="rem-row-body">
          <button type="button" className="rem-row-main" onClick={() => onOpen(item)}>
            <span className="rem-row-title">
              {prioMark(item) && <span className="rem-prio" aria-label={"Prioridad " + prioMark(item).length}>{prioMark(item)}</span>}
              {item.title || "Sin título"}
              {item.important && <svg className="rem-flag" width="16" height="16" viewBox="0 0 24 24" aria-label="Marcado" role="img"><path d="M6 21V4h12l-2.5 4 2.5 4H6" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>}
            </span>
            {item.body && <span className="rem-row-notes">{item.body}</span>}
            {meta.length > 0 && <span className={"rem-row-meta" + (late ? " rem-late" : "")}>{meta.join(" · ")}</span>}
          </button>
          {note !== undefined && <button type="button" className="rem-row-note" onClick={() => onOpenNote(item.sourceNoteId!)}>De la nota: {note || "Sin título"}</button>}
        </div>
      </div>;
    })}
  </div>;
}

function Scheduled(props: Props & { rows: PlannerItem[] }) {
  const { rows, today, nowTime, onUpdate } = props;
  const weekEnd = addDays(today, 7);
  const groups: [string, PlannerItem[], boolean][] = [
    ["Atrasados", rows.filter((item) => isLate(item, today, nowTime)), true],
    ["Hoy", rows.filter((item) => item.date === today && !isLate(item, today, nowTime)), false],
    ["Mañana", rows.filter((item) => item.date === addDays(today, 1)), false],
    ["Esta semana", rows.filter((item) => item.date! > addDays(today, 1) && item.date! < weekEnd), false],
    ["Más adelante", rows.filter((item) => item.date! >= weekEnd), false],
  ];
  const postpone = (item: PlannerItem, tomorrow: boolean) => {
    if (tomorrow) { onUpdate(item, { date: addDays(today, 1), time: item.time || "09:00" }); return; }
    const later = new Date(Date.now() + 60 * 60_000);
    onUpdate(item, { date: keyOf(later), time: String(later.getHours()).padStart(2, "0") + ":" + String(later.getMinutes()).padStart(2, "0") });
  };
  if (!rows.length) return <p className="rem-empty">No hay nada programado.</p>;
  return <div className="rem-scheduled">
    {groups.filter(([, list]) => list.length).map(([label, list, late]) => <section key={label}>
      <h2 className={"rem-heading" + (late ? " rem-late" : "")}>{label}</h2>
      <Rows {...props} rows={list} showList empty="" />
      {late && <div className="rem-postpone">
        <span>Posponer todos:</span>
        <button type="button" onClick={() => list.forEach((item) => postpone(item, false))}>1 hora</button>
        <button type="button" onClick={() => list.forEach((item) => postpone(item, true))}>Mañana</button>
      </div>}
    </section>)}
  </div>;
}

function QuickAdd({ today, defaults, onAdd }: { today: string; defaults: Partial<PlannerItem>; onAdd: (item: NewReminder) => Promise<unknown> }) {
  const [text, setText] = useState("");
  const parsed = text.trim() ? parseQuickEvent(text) : null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    const item: NewReminder = parsed?.dated
      ? { ...defaults, title: parsed.title, date: parsed.date, time: parsed.allDay ? "" : parsed.time, recurrence: parsed.recurrence, repeatDays: parsed.repeatDays, alerts: parsed.time ? [0] : [] }
      : { ...defaults, title: value.charAt(0).toUpperCase() + value.slice(1), time: defaults.date ? "09:00" : "", alerts: defaults.date ? [0] : undefined };
    setText("");
    await onAdd(item);
  };
  return <form className="rem-quick" onSubmit={(event) => void submit(event)}>
    <span className="rem-check rem-check-new" aria-hidden="true" />
    <div className="rem-quick-body">
      <input aria-label="Nuevo recordatorio" value={text} onChange={(event) => setText(event.target.value)} enterKeyHint="next"
        placeholder="Nuevo recordatorio: café mañana 9am" autoComplete="off" />
      {parsed?.dated && <small>{parsed.title} · {parsed.date === today ? "hoy" : new Intl.DateTimeFormat("es-CO", { weekday: "short", day: "numeric", month: "short" }).format(fromKey(parsed.date))}{parsed.time && !parsed.allDay ? " " + parsed.time : ""}{parsed.recurrence !== "none" ? " · " + repeatSummary(parsed) : ""}</small>}
    </div>
  </form>;
}

function AlertsTip({ onSettings }: { onSettings: () => void }) {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem("quipu-alerts-tip") === "hidden"; } catch { return false; } });
  if (hidden) return null;
  return <aside className="rem-tip">
    <strong>Que los avisos suenen con Quipu cerrado</strong>
    <ol>
      <li>Abre Configuración en Quipu desde el iPhone y copia la dirección del calendario.</li>
      <li>En el iPhone: Ajustes › Apps › Calendario › Cuentas de calendario › Añadir cuenta › Otra › Añadir calendario suscrito.</li>
      <li>Pega la dirección y guarda. El iPhone avisará a la hora de cada recordatorio, aunque Quipu esté cerrado.</li>
    </ol>
    <div>
      <button type="button" className="secondary" onClick={onSettings}>Abrir Configuración</button>
      <button type="button" className="rem-link" onClick={() => { setHidden(true); try { localStorage.setItem("quipu-alerts-tip", "hidden"); } catch { /* ignore */ } }}>Ya lo hice</button>
    </div>
  </aside>;
}

// Turns one line of a note into a reminder, a To Do or a calendar event linked to that note.
export type LineKind = "reminder" | "task" | "event";
export function NoteLineSheet({ text, today, onClose, onCreate, onMore }: {
  text: string; today: string; onClose: () => void;
  onCreate: (kind: LineKind, date?: string, time?: string) => Promise<unknown>;
  onMore: (kind: LineKind) => void;
}) {
  const [kind, setKind] = useState<LineKind>("reminder");
  const [when, setWhen] = useState(1);
  const [busy, setBusy] = useState(false);
  const choices: [string, string | undefined, string | undefined][] = [
    ["Sin fecha", undefined, undefined], ["Hoy", today, ""], ["Mañana 9:00", addDays(today, 1), "09:00"], ["Este sábado", nextSaturday(today), "09:00"],
  ];
  const available = kind === "event" ? choices.slice(1) : choices;
  const picked = available[Math.min(when, available.length - 1)];
  const kinds: [LineKind, string][] = [["reminder", "Recordatorio"], ["task", "To Do"], ["event", "Evento"]];
  return <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal rem-line-sheet" aria-label="Convertir la línea">
      <div className="modal-head"><div><p className="eyebrow">DESDE LA NOTA</p><h2>Convertir en</h2></div><button type="button" className="x" aria-label="Cerrar" onClick={onClose}>×</button></div>
      <p className="rem-line-text">“{text}”</p>
      <div className="rem-line-kinds" role="group" aria-label="Tipo">
        {kinds.map(([value, label]) => <button type="button" key={value} aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>)}
      </div>
      <div className="rem-line-when" role="group" aria-label="Cuándo">
        {available.map(([label], index) => <button type="button" key={label} aria-pressed={picked === available[index]} onClick={() => setWhen(index)}>{label}</button>)}
      </div>
      <div className="modal-actions">
        <button type="button" className="secondary" onClick={() => onMore(kind)}>Más opciones</button>
        <button type="button" className="primary" disabled={busy} onClick={() => { setBusy(true); void onCreate(kind, picked[1], picked[2]).finally(() => setBusy(false)); }}>Crear</button>
      </div>
    </section>
  </div>;
}
function nextSaturday(today: string) {
  const d = fromKey(today);
  d.setDate(d.getDate() + (((6 - d.getDay()) + 7) % 7 || 7));
  return keyOf(d);
}
