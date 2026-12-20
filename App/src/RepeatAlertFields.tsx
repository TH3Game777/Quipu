import type { PlannerItem } from "./storage";
import { alertChoices, alertsOf, repeatOptions, repeatSummary, weekdayLetters, weekdayNames, weekdayOf } from "./recurrence";

type Props = { draft: PlannerItem; onChange: (changes: Partial<PlannerItem>) => void };

// Repeat days, an end date and up to two alerts, for events and reminders.
export function RepeatAlertFields({ draft, onChange }: Props) {
  const recurrence = draft.recurrence ?? "none";
  const days = draft.repeatDays?.length ? draft.repeatDays : draft.date ? [weekdayOf(draft.date)] : [];
  const alerts = alertsOf(draft);
  const toggleDay = (day: number) => {
    const next = days.includes(day) ? days.filter((value) => value !== day) : [...days, day].sort();
    onChange({ repeatDays: next.length ? next : undefined });
  };
  const toggleAlert = (minutes: number) => {
    const next = alerts.includes(minutes) ? alerts.filter((value) => value !== minutes) : [...alerts, minutes].slice(-2);
    onChange({ alerts: next.sort((a, b) => a - b) });
  };
  return <div className="repeat-fields">
    <div className="form-grid">
      <label>Repetir<select value={recurrence} onChange={(event) => onChange({ recurrence: event.target.value, repeatDays: undefined, repeatUntil: event.target.value === "none" ? undefined : draft.repeatUntil })}>
        {repeatOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        {recurrence === "external" && <option value="external">Por configurar</option>}
      </select></label>
      {recurrence !== "none" && recurrence !== "external" && <label>Hasta<input type="date" min={draft.date || undefined} value={draft.repeatUntil ?? ""}
        onChange={(event) => onChange({ repeatUntil: event.target.value || undefined })} /></label>}
    </div>
    {recurrence === "weekly" && <div className="repeat-days" role="group" aria-label="Días de la semana">
      {weekdayLetters.map((letter, day) => <button type="button" key={letter} aria-label={weekdayNames[day]} aria-pressed={days.includes(day)} onClick={() => toggleDay(day)}>{letter}</button>)}
    </div>}
    {recurrence !== "none" && <p className="repeat-summary">{repeatSummary({ ...draft, repeatDays: recurrence === "weekly" ? days : undefined })}</p>}
    <fieldset className="alert-choices">
      <legend>Avisos <small>(hasta 2)</small></legend>
      {alertChoices.map(([minutes, label]) => <button type="button" key={minutes} aria-pressed={alerts.includes(minutes)} onClick={() => toggleAlert(minutes)}>{label}</button>)}
      <button type="button" aria-pressed={alerts.length === 0} onClick={() => onChange({ alerts: [] })}>Sin aviso</button>
    </fieldset>
  </div>;
}
