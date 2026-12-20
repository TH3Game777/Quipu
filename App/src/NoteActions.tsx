
import { useMemo, useState } from "react";
import type { PlannerItem } from "./storage";

type Props = {
  note: PlannerItem;
  events: PlannerItem[];
  tasks: PlannerItem[];
  onOpenTask: (task: PlannerItem) => void;
  onLink: (eventId?: string) => Promise<void>;
  onOpenEvent: (event: PlannerItem) => void;
  onMarkTemplate: (marked: boolean) => Promise<void>;
  onUseTemplate: () => Promise<void>;
};

const dateLabel = new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeZone: "UTC" });
const showDate = (date?: string) => date && Number.isFinite(Date.parse(date)) ? dateLabel.format(Date.parse(date)) : "";

export function NoteActions({ note, events, tasks, onOpenTask, onLink, onOpenEvent, onMarkTemplate, onUseTemplate }: Props) {
  const [linking, setLinking] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const linked = events.find(({ id }) => id === note.noteEventId);
  const choices = useMemo(() => {
    const search = query.trim().toLocaleLowerCase("es");
    return events.filter((event) => !search || (event.title + " " + (event.date ?? "") + " " + showDate(event.date))
      .toLocaleLowerCase("es").includes(search)).slice(0, 16);
  }, [events, query]);

  async function act(callback: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await callback();
    } catch {
      setError("No se pudo guardar el cambio.");
    } finally {
      setBusy(false);
    }
  }
  return <div className="note-connections">
    <div className="note-connections-actions">
      {linked ? <button type="button" className="secondary" onClick={() => onOpenEvent(linked)}>
        Ver evento · {linked.title}
      </button> : null}
      <button type="button" className="secondary" aria-expanded={linking} onClick={() => setLinking(!linking)}>
        {linked ? "Cambiar evento" : "Vincular evento"}
      </button>
      <button type="button" className="secondary" aria-pressed={Boolean(note.noteTemplate)} disabled={busy}
        onClick={() => void act(() => onMarkTemplate(!note.noteTemplate))}>
        {note.noteTemplate ? "Quitar como plantilla" : "Marcar como plantilla"}
      </button>
      {note.noteTemplate && <button type="button" className="secondary" disabled={busy}
        onClick={() => void act(onUseTemplate)}>Crear nota desde plantilla</button>}
    </div>
    {tasks.length > 0 && <div className="note-connected-tasks" aria-label="To Do de la nota">
      {tasks.map((task) => <button key={task.id} type="button" className="secondary" onClick={() => onOpenTask(task)}>
        {task.completed ? "✓ " : ""}To Do · {task.title}
      </button>)}
    </div>}
    {linking && <div className="note-event-picker">
      <input aria-label="Buscar un evento" placeholder="Busca un evento por nombre o fecha" value={query}
        onChange={(event) => setQuery(event.target.value)} />
      {choices.length ? <ul aria-label="Eventos del calendario">{choices.map((event) => (
        <li key={event.id}><button type="button" disabled={busy} onClick={() => void act(async () => {
          await onLink(event.id);
          setLinking(false);
        })}><strong>{event.title}</strong><span>{showDate(event.date)}</span></button></li>
      ))}</ul> : <p>Sin eventos para mostrar.</p>}
      {note.noteEventId && <button type="button" className="secondary" disabled={busy} onClick={() => void act(async () => {
        await onLink(undefined);
        setLinking(false);
      })}>Quitar vínculo</button>}
    </div>}
    {error && <p className="note-action-error" role="alert">{error}</p>}
  </div>;
}

