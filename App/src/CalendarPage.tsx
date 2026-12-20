import { useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent } from "react";
import type { ItemType, PlannerItem } from "./storage";
import { isTracker, trackerNames } from "./tracking";
import { occursOn, repeatSummary, repeats } from "./recurrence";
import { parseQuickEvent, type QuickEvent } from "./quickEvent";
import "./calendar.css";

export type CalendarMode = "month" | "day" | "list";

type Props = {
  items: PlannerItem[];
  selectedDate: string;
  mode: CalendarMode;
  today: string;
  nowTime: string;
  importMessage?: string;
  onSelectDate: (key: string) => void;
  onMode: (mode: CalendarMode) => void;
  onOpen: (item: PlannerItem) => void;
  onNew: (type: ItemType, date: string, time?: string) => void;
  onQuickAdd: (entry: QuickEvent) => Promise<unknown>;
  onQuickMore: (entry: QuickEvent) => void;
  onTodos: (date: string) => void;
  onImport: () => void;
};

const keyOf = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
const fromKey = (key: string) => { const p = key.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const addDays = (key: string, days: number) => { const d = fromKey(key); d.setDate(d.getDate() + days); return keyOf(d); };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const fmt = (key: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-CO", options).format(fromKey(key));
const minutes = (time?: string) => time && /^\d{2}:\d{2}$/.test(time) ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : undefined;
const weekLetters = ["L", "M", "X", "J", "V", "S", "D"];
const hourHeight = 52;

type Kind = "event" | "reminder" | "task" | "tracker";
const kindOf = (item: PlannerItem): Kind => isTracker(item) ? "tracker" : item.type === "event" ? "event" : item.type === "task" ? "task" : "reminder";
const kindName = (item: PlannerItem) => isTracker(item) ? trackerNames[item.tracker.kind] : item.type === "event" ? "Evento" : item.type === "task" ? "To Do" : "Recordatorio";

/** Everything that happens on a date: repeats, multi-day events and routines included. */
export function entriesFor(items: PlannerItem[], key: string) {
  return items.filter((item) => {
    if (isTracker(item)) return item.date === key;
    if (item.type !== "event" && item.type !== "reminder" && item.type !== "task") return false;
    if (occursOn(item, key)) return true;
    if (item.type !== "event" || !item.date || !item.endDate || key < item.date) return false;
    return key < item.endDate || (key === item.endDate && Boolean(item.endTime && item.endTime !== "00:00"));
  }).sort((a, b) => startOn(a, key).localeCompare(startOn(b, key)));
}
function startOn(item: PlannerItem, key: string) {
  return occursOn(item, key) ? item.time ?? "" : "";
}
function timeLabel(item: PlannerItem, key: string) {
  if (occursOn(item, key) && item.time) return item.time + (item.type === "event" && item.endTime && item.endTime !== item.time ? " – " + item.endTime : "");
  if (item.type === "event" && item.date && item.date < key) return item.endDate === key && item.endTime ? "Hasta " + item.endTime : "Continúa";
  return "Todo el día";
}
function metaOf(item: PlannerItem) {
  const bits = [kindName(item)];
  if (item.location) bits.push(item.location);
  if (repeats(item)) bits.push(repeatSummary(item));
  return bits.join(" · ");
}

export function CalendarPage(props: Props) {
  const { selectedDate, mode, today, onSelectDate } = props;
  const [quick, setQuick] = useState("");
  const [saving, setSaving] = useState(false);
  const parsed = useMemo(() => parseQuickEvent(quick), [quick]);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const step = (direction: number) => {
    if (mode === "month") {
      const d = fromKey(selectedDate);
      const first = new Date(d.getFullYear(), d.getMonth() + direction, 1);
      onSelectDate(first.getFullYear() === fromKey(today).getFullYear() && first.getMonth() === fromKey(today).getMonth() ? today : keyOf(first));
    } else onSelectDate(addDays(selectedDate, direction * (mode === "list" ? 7 : 1)));
  };
  const swipeStart = (event: TouchEvent) => { touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }; };
  const swipeEnd = (event: TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    if (!start) return;
    const dx = event.changedTouches[0].clientX - start.x;
    const dy = event.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  };

  const addQuick = async () => {
    if (!parsed || saving) return;
    setSaving(true);
    try { await props.onQuickAdd(parsed); setQuick(""); } finally { setSaving(false); }
  };

  const title = mode === "month" ? capital(fmt(selectedDate, { month: "long" })) + " " + selectedDate.slice(0, 4)
    : mode === "day" ? capital(fmt(selectedDate, { month: "long" })) + " " + selectedDate.slice(0, 4)
    : "Próximos días";

  return <section className="cal" aria-label="Calendario">
    {props.importMessage && <div className="import-result" role="status">{props.importMessage}</div>}
    <header className="cal-head">
      <h1>{title}</h1>
      <div className="cal-nav">
        <button type="button" aria-label="Anterior" onClick={() => step(-1)}><svg width="11" height="18" viewBox="0 0 11 18" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M9 1.5 1.8 9 9 16.5" /></svg></button>
        <button type="button" className="cal-today" onClick={() => onSelectDate(today)}>Hoy</button>
        <button type="button" aria-label="Siguiente" onClick={() => step(1)}><svg width="11" height="18" viewBox="0 0 11 18" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M2 1.5 9.2 9 2 16.5" /></svg></button>
      </div>
      <div className="cal-modes" role="group" aria-label="Vista">
        {(["month", "day", "list"] as CalendarMode[]).map((value) => <button type="button" key={value} aria-pressed={mode === value} onClick={() => props.onMode(value)}>
          {value === "month" ? "Mes" : value === "day" ? "Día" : "Lista"}</button>)}
      </div>
    </header>

    <form className="cal-quick" onSubmit={(event) => { event.preventDefault(); void addQuick(); }}>
      <label>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /></svg>
        <input aria-label="Crear escribiendo" value={quick} onChange={(event) => setQuick(event.target.value)} enterKeyHint="done"
          placeholder="Escribe: Fisioterapia mañana 7am" autoComplete="off" />
      </label>
      {quick.trim() && parsed && <div className="cal-quick-preview" role="status">
        <dl>
          <div><dt>Qué</dt><dd>{parsed.title}</dd></div>
          <div><dt>Tipo</dt><dd>{parsed.type === "event" ? "Evento" : "Recordatorio"}</dd></div>
          <div><dt>Cuándo</dt><dd>{capital(fmt(parsed.date, { weekday: "long", day: "numeric", month: "short" }))}{parsed.allDay || !parsed.time ? " · todo el día" : " · " + parsed.time + (parsed.endTime ? " a " + parsed.endTime : "")}</dd></div>
          {parsed.location && <div><dt>Dónde</dt><dd>{parsed.location}</dd></div>}
          {parsed.recurrence !== "none" && <div><dt>Repite</dt><dd>{repeatSummary({ ...parsed, date: parsed.date })}</dd></div>}
        </dl>
        <div className="cal-quick-actions">
          <button type="button" className="secondary" onClick={() => { props.onQuickMore(parsed); setQuick(""); }}>Más opciones</button>
          <button type="submit" className="primary" disabled={saving}>Agregar</button>
        </div>
      </div>}
    </form>

    <div onTouchStart={swipeStart} onTouchEnd={swipeEnd}>
      {mode === "month" && <MonthView {...props} />}
      {mode === "day" && <DayView {...props} />}
      {mode === "list" && <ListView {...props} />}
    </div>

    {mode !== "list" && <DayAgenda {...props} compact={mode === "day"} />}
    <div className="cal-footer">
      <button type="button" className="secondary" onClick={props.onImport}>Importar calendario (.ics)</button>
    </div>
  </section>;
}

function MonthView({ items, selectedDate, today, onSelectDate }: Props) {
  const d = fromKey(selectedDate);
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const total = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const cells = Math.ceil((offset + total) / 7) * 7;
  const days = Array.from({ length: cells }, (_, i) => new Date(d.getFullYear(), d.getMonth(), i - offset + 1));
  return <div className="cal-month">
    <div className="cal-weekdays" aria-hidden="true">{weekLetters.map((letter, i) => <span key={letter} className={i > 4 ? "cal-weekend" : ""}>{letter}</span>)}</div>
    <div className="cal-grid">
      {days.map((day) => {
        const key = keyOf(day);
        const inMonth = day.getMonth() === d.getMonth();
        const entries = entriesFor(items, key);
        const kinds = [...new Set(entries.map(kindOf))].slice(0, 3);
        const label = fmt(key, { weekday: "long", day: "numeric", month: "long" }) + (entries.length ? ", " + entries.length + (entries.length === 1 ? " elemento" : " elementos") : "");
        return <button type="button" key={key} aria-label={label} aria-pressed={key === selectedDate}
          className={"cal-day" + (inMonth ? "" : " cal-out") + (key === today ? " cal-is-today" : "") + (key === selectedDate ? " cal-selected" : "") + ((day.getDay() + 6) % 7 > 4 ? " cal-weekend" : "")}
          onClick={() => onSelectDate(key)}>
          <span className="cal-num">{day.getDate()}</span>
          <span className="cal-dots" aria-hidden="true">{kinds.map((kind) => <i key={kind} className={"cal-dot cal-" + kind} />)}</span>
          <span className="cal-pills" aria-hidden="true">
            {entries.slice(0, 3).map((item) => <span key={item.id} className={"cal-pill cal-" + kindOf(item)}>{startOn(item, key) ? startOn(item, key) + " " : ""}{item.title || "Sin título"}</span>)}
            {entries.length > 3 && <small>+{entries.length - 3}</small>}
          </span>
        </button>;
      })}
    </div>
  </div>;
}

function DayAgenda({ items, selectedDate, today, onOpen, onNew, onTodos, compact }: Props & { compact?: boolean }) {
  const entries = entriesFor(items, selectedDate);
  const heading = (selectedDate === today ? "Hoy, " : "") + fmt(selectedDate, { weekday: "long", day: "numeric", month: "long" });
  const shown = compact ? entries.filter((item) => item.type !== "event") : entries;
  if (compact && !shown.length) return null;
  return <section className="cal-agenda" aria-label="Agenda del día">
    <div className="cal-agenda-head">
      <h2>{compact ? "Recordatorios y To Do" : capital(heading)}</h2>
      <div className="cal-agenda-actions">
        <button type="button" onClick={() => onTodos(selectedDate)}>To Do del día</button>
        <button type="button" onClick={() => onNew("reminder", selectedDate)}>＋ Recordatorio</button>
        <button type="button" onClick={() => onNew("event", selectedDate)}>＋ Evento</button>
      </div>
    </div>
    {shown.length ? <div className="cal-list">
      {shown.map((item) => <button type="button" key={item.id} className={"cal-row" + (item.completed ? " cal-done" : "")} onClick={() => onOpen(item)}>
        <i className={"cal-bar cal-" + kindOf(item)} aria-hidden="true" />
        <span className="cal-row-main"><strong>{item.title || "Sin título"}</strong><small>{metaOf(item)}</small></span>
        <time>{timeLabel(item, selectedDate)}</time>
      </button>)}
    </div> : <p className="cal-empty">Día libre. Escribe arriba o toca ＋ Evento para agregar algo.</p>}
  </section>;
}

type Block = { item: PlannerItem; start: number; end: number; column: number; columns: number };
function layoutBlocks(items: PlannerItem[], key: string): Block[] {
  const timed = items.filter((item) => item.type === "event" && occursOn(item, key) && minutes(item.time) !== undefined)
    .map((item) => {
      const start = minutes(item.time)!;
      let end = minutes(item.endTime) ?? start + 60;
      if (item.endDate && item.endDate > (item.date ?? "")) end = 24 * 60;
      if (end <= start) end = Math.min(start + 30, 24 * 60);
      return { item, start, end, column: 0, columns: 1 };
    }).sort((a, b) => a.start - b.start || b.end - a.end);
  // Overlapping events share the width, like the iPhone calendar.
  let group: Block[] = [];
  let groupEnd = -1;
  const close = () => { const columns = Math.max(1, ...group.map((block) => block.column + 1)); group.forEach((block) => { block.columns = columns; }); };
  for (const block of timed) {
    if (block.start >= groupEnd) { close(); group = []; groupEnd = -1; }
    const used = new Set(group.filter((other) => other.end > block.start).map((other) => other.column));
    let column = 0;
    while (used.has(column)) column++;
    block.column = column;
    group.push(block);
    groupEnd = Math.max(groupEnd, block.end);
  }
  close();
  return timed;
}

function DayView({ items, selectedDate, today, nowTime, onSelectDate, onOpen, onNew }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const monday = addDays(selectedDate, -((fromKey(selectedDate).getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const blocks = useMemo(() => layoutBlocks(items, selectedDate), [items, selectedDate]);
  const allDay = entriesFor(items, selectedDate).filter((item) => item.type === "event" && !blocks.some((block) => block.item.id === item.id));
  const nowMinutes = minutes(nowTime) ?? 0;

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const first = blocks[0]?.start;
    const target = selectedDate === today ? nowMinutes - 90 : first !== undefined ? first - 30 : 7 * 60;
    box.scrollTop = Math.max(0, (target / 60) * hourHeight);
    // Only when the day changes, so the list does not jump while the person scrolls.
  }, [selectedDate]);

  return <div className="cal-dayview">
    <div className="cal-strip" role="group" aria-label="Semana">
      {week.map((key, i) => <button type="button" key={key} aria-pressed={key === selectedDate} aria-label={fmt(key, { weekday: "long", day: "numeric", month: "long" })}
        className={(key === today ? "cal-is-today " : "") + (key === selectedDate ? "cal-selected" : "")} onClick={() => onSelectDate(key)}>
        <span>{weekLetters[i]}</span><b>{fromKey(key).getDate()}</b>
        <i className={entriesFor(items, key).length ? "cal-has" : ""} aria-hidden="true" />
      </button>)}
    </div>
    <h2 className="cal-day-title">{capital((selectedDate === today ? "hoy, " : "") + fmt(selectedDate, { weekday: "long", day: "numeric", month: "long" }))}</h2>
    {allDay.length > 0 && <div className="cal-allday">
      {allDay.map((item) => <button type="button" key={item.id} onClick={() => onOpen(item)}><small>{timeLabel(item, selectedDate)}</small> {item.title || "Sin título"}</button>)}
    </div>}
    <div className="cal-hours" ref={scroller}>
      <div className="cal-hours-inner" style={{ height: 24 * hourHeight }}>
        {Array.from({ length: 24 }, (_, hour) => <button type="button" key={hour} className="cal-hour" style={{ top: hour * hourHeight }}
          aria-label={"Crear evento a las " + hour + ":00"} onClick={() => onNew("event", selectedDate, String(hour).padStart(2, "0") + ":00")}>
          <span>{hour === 0 ? "" : hour + ":00"}</span>
        </button>)}
        {blocks.map(({ item, start, end, column, columns }) => <button type="button" key={item.id} className="cal-block"
          style={{ top: (start / 60) * hourHeight + 1, height: Math.max(22, ((end - start) / 60) * hourHeight - 3), left: `calc(56px + (100% - 64px) * ${column / columns})`, width: `calc((100% - 64px) / ${columns} - 3px)` }}
          onClick={() => onOpen(item)}>
          <strong>{item.title || "Sin título"}</strong>
          {end - start >= 45 && <small>{item.time}{item.endTime ? " – " + item.endTime : ""}{item.location ? " · " + item.location : ""}</small>}
        </button>)}
        {selectedDate === today && <div className="cal-now" style={{ top: (nowMinutes / 60) * hourHeight }} aria-label={"Ahora, " + nowTime}>
          <span>{nowTime}</span><i />
        </div>}
      </div>
    </div>
  </div>;
}

function ListView({ items, selectedDate, today, onOpen }: Props) {
  const start = selectedDate < today ? selectedDate : today;
  const days = Array.from({ length: 60 }, (_, i) => addDays(start, i)).map((key) => ({ key, entries: entriesFor(items, key) })).filter((day) => day.entries.length);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [start]);
  if (!days.length) return <p className="cal-empty">No hay nada en los próximos 60 días.</p>;
  return <div className="cal-upcoming">
    {days.map(({ key, entries }) => <section key={key}>
      <h2>{capital((key === today ? "hoy, " : key === addDays(today, 1) ? "mañana, " : "") + fmt(key, { weekday: "long", day: "numeric", month: "long" }))}</h2>
      <div className="cal-list">
        {entries.map((item) => <button type="button" key={item.id} className={"cal-row" + (item.completed ? " cal-done" : "")} onClick={() => onOpen(item)}>
          <i className={"cal-bar cal-" + kindOf(item)} aria-hidden="true" />
          <span className="cal-row-main"><strong>{item.title || "Sin título"}</strong><small>{metaOf(item)}</small></span>
          <time>{timeLabel(item, key)}</time>
        </button>)}
      </div>
    </section>)}
  </div>;
}
