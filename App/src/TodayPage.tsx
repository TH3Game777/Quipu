import type { PlannerItem } from "./storage";
import type { TodoItem } from "./calendarTodo";
import "./today.css";

interface RoutineLine { id: string; title: string; startTime?: string; endTime?: string; overdue: boolean; }

// One screen with what matters today: appointments, pending reminders and tasks, and routines.
export function TodayPage({ day, dateLabel, events, reminders, tasks, routines, onOpen, onToggleReminder, onToggleTask, onOpenRoutines }: {
  day: string; dateLabel: string; events: PlannerItem[]; reminders: PlannerItem[]; tasks: TodoItem[]; routines: RoutineLine[];
  onOpen: (item: PlannerItem) => void; onToggleReminder: (item: PlannerItem) => void; onToggleTask: (item: TodoItem) => void; onOpenRoutines: () => void;
}) {
  const late = (item: PlannerItem) => Boolean(item.date && item.date < day);
  const nothing = !events.length && !reminders.length && !tasks.length && !routines.length;
  return <section className="today-page" aria-label="Hoy">
    <header className="today-head"><p className="eyebrow">HOY</p><h1>{dateLabel}</h1></header>
    {nothing ? <p className="today-empty">No tienes nada pendiente para hoy.</p> : null}
    {events.length ? <div className="today-block"><h2>Agenda</h2><div className="task-list">{events.map((item) =>
      <button key={item.id} className="today-event" onClick={() => onOpen(item)}>
        <span className="today-time">{item.date === day && item.time ? item.time : "Todo el día"}</span>
        <strong>{item.title || "Sin título"}</strong>{item.location ? <small>{item.location}</small> : null}
      </button>)}</div></div> : null}
    {reminders.length || tasks.length ? <div className="today-block"><h2>Pendientes</h2><div className="task-list">
      {reminders.map((item) => <div className="task-row" key={item.id}>
        <button className="check" aria-label="Marcar como hecho" onClick={() => onToggleReminder(item)}></button>
        <button className="task-main" onClick={() => onOpen(item)}><strong>{item.title || "Sin título"}</strong>
          <small>Recordatorio{item.time ? " · " + item.time : ""}{late(item) ? " · vencido" : ""}</small></button>
      </div>)}
      {tasks.map((item) => <div className="task-row" key={item.id}>
        <button className="check" aria-label="Marcar como hecha" onClick={() => onToggleTask(item)}></button>
        <button className="task-main" onClick={() => onOpen(item)}><strong>{item.important ? "☆ " : ""}{item.title || "Sin título"}</strong>
          <small>{item.listName || "Tareas"}{item.reminderAt ? " · aviso " + item.reminderAt.slice(11, 16) : ""}{late(item) ? " · vencida" : ""}</small></button>
      </div>)}
    </div></div> : null}
    {routines.length ? <div className="today-block"><h2>Rutinas pendientes</h2><div className="task-list">{routines.map((routine) =>
      <button key={routine.id} className={"today-event" + (routine.overdue ? " today-overdue" : "")} onClick={onOpenRoutines}>
        <span className="today-time">{routine.startTime ? routine.startTime + "–" + routine.endTime : "Hoy"}</span>
        <strong>{routine.title}</strong>{routine.overdue ? <small>Venció a las {routine.endTime}</small> : null}
      </button>)}</div></div> : null}
  </section>;
}
