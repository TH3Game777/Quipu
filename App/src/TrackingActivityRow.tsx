import { useRef, useState, type PointerEvent } from "react";
import { activityOutcomes, activitySwipe, isActivityDone, type ActivityOutcome, type DailyActivity } from "./tracking";

const alternatives = [
  { outcome: "skipped", label: "Omitir" },
  { outcome: "late", label: "Fuera de tiempo" },
  { outcome: "missed", label: "No ejecutada" },
] as const;

type Props = {
  activity: DailyActivity;
  outcome?: ActivityOutcome;
  overdue: boolean;
  busy: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onChange: (outcome: ActivityOutcome | undefined) => void;
  onEdit: () => void;
};

export function TrackingActivityRow({ activity, outcome, overdue, busy, open, onOpen, onChange, onEdit }: Props) {
  const drag = useRef<{ pointer: number; x: number; y: number; horizontal: boolean } | null>(null);
  const [offset, setOffset] = useState(0);
  const completed = isActivityDone(outcome);
  const { title, tracker, window } = activity;
  const detail = activity.taskId ? tracker.title : tracker.tracker.group;
  const status = outcome ? activityOutcomes[outcome] : overdue ? "Pendiente · fuera de horario" : "";
  const actionId = "actions-" + activity.id;

  function clearDrag() {
    drag.current = null;
    setOffset(0);
  }

  function beginDrag(event: PointerEvent<HTMLDivElement>) {
    if (busy || !event.isPrimary || event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.horizontal) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { clearDrag(); return; }
      if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
      start.horizontal = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setOffset(Math.max(-74, Math.min(74, dx)));
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    const action = start.horizontal && activitySwipe(event.clientX - start.x, event.clientY - start.y);
    clearDrag();
    if (busy) return;
    if (action === "options") onOpen(true);
    if (action === "complete") {
      onOpen(false);
      if (!completed) onChange("completed");
    }
  }

  return <li className="activity-item" onKeyDown={(event) => {
    if (event.key === "Escape" && open) onOpen(false);
  }}>
    <div className="activity-slide">
      {offset !== 0 && <span className={"activity-swipe-hint " + (offset > 0 ? "activity-right" : "activity-left")} aria-hidden="true">
        {offset > 0 ? "✓" : "⋯"}
      </span>}
      <div className={"activity-row" + (offset ? " activity-dragging" : "")}
        style={offset ? { transform: "translateX(" + offset + "px)" } : undefined}
        onPointerDown={beginDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
        onPointerCancel={clearDrag} onLostPointerCapture={(event) => { if (event.target === event.currentTarget) clearDrag(); }}
        onPointerLeave={() => { if (!drag.current?.horizontal) clearDrag(); }}>
        <button type="button" className="activity-check" disabled={busy} aria-pressed={completed}
          aria-label={(completed ? "Volver a pendiente: " : "Completar: ") + title}
          onClick={() => onChange(completed ? undefined : "completed")}>
          <span aria-hidden="true">✓</span>
        </button>
        <div className="activity-copy">
          <strong>{title}</strong>
          {(window || detail) && <div className="activity-meta">
            {window && <span><time dateTime={window.startTime}>{window.startTime}</time>–<time dateTime={window.endTime}>{window.endTime}</time></span>}
            {detail && <span>{detail}</span>}
          </div>}
          {status && <span className={"activity-status activity-status-" + (outcome ?? "overdue")}>{status}</span>}
        </div>
        <button type="button" className="activity-more" aria-expanded={open} aria-controls={open ? actionId : undefined}
          aria-label={"Opciones de " + title} disabled={busy} onClick={() => onOpen(!open)}>⋯</button>
      </div>
    </div>
    {open && <div className="activity-options" id={actionId} role="group" aria-label={"Acciones de " + title}>
      {alternatives.map(({ outcome: value, label }) => (
        <button type="button" className={"activity-option activity-option-" + value} key={value}
          disabled={busy} aria-pressed={outcome === value} onClick={() => onChange(value)}>{label}</button>
      ))}
      <div className="activity-secondary-actions">
        {outcome && <button type="button" className="tracker-link" disabled={busy} onClick={() => onChange(undefined)}>Volver a pendiente</button>}
        <button type="button" className="tracker-link" disabled={busy} onClick={onEdit}>
          {tracker.tracker.kind === "routine" ? "Editar rutina" : "Editar hábito"}
        </button>
      </div>
    </div>}
  </li>;
}
