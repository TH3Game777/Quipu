import { useState } from "react";
import { newCalendarEvents, parseCalendarImport, type CalendarImport } from "./calendarImport";
import { listItems, saveCalendarImport, type PlannerItem } from "./storage";

interface Props {
  browserOnline: boolean;
  onClose: () => void;
  onImport: (added: PlannerItem[], duplicates: number, skipped: number) => void;
}

export function CalendarImportDialog({ browserOnline, onClose, onImport }: Props) {
  const [preview, setPreview] = useState<CalendarImport>();
  const [name, setName] = useState("");
  const [newCount, setNewCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function selectFile(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    setPreview(undefined);
    setName(file.name);
    try {
      const parsed = parseCalendarImport(file.name, new Uint8Array(await file.arrayBuffer()));
      const existing = await listItems();
      setNewCount(newCalendarEvents(parsed.events, existing).length);
      setPreview(parsed);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "";
      setError(/^(?:El archivo|El ZIP|Selecciona)/.test(detail)
        ? detail : "No se pudo leer el calendario. Comprueba que sea un ZIP o ICS exportado desde tu calendario.");
    } finally {
      setBusy(false);
    }
  }

  async function importEvents() {
    if (!preview || busy) return;
    setBusy(true);
    setError("");
    try {
      const added = await saveCalendarImport(preview.events);
      onImport(added, preview.duplicates + preview.events.length - added.length, preview.skipped);
    } catch {
      setError("No se pudieron guardar los eventos. Puedes volver a intentarlo.");
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onMouseDown={(event) => {
      if (!busy && event.target === event.currentTarget) onClose();
    }}>
      <section className="modal settings-modal calendar-import" role="dialog" aria-modal="true" aria-labelledby="import-calendar-title"
        onKeyDown={(event) => { if (event.key === "Escape" && !busy) onClose(); }}>
        <div className="modal-head">
          <h2 id="import-calendar-title">Importar eventos</h2>
          <button type="button" className="x" onClick={onClose} disabled={busy} aria-label="Cerrar">×</button>
        </div>
        <p>Selecciona el ZIP que descargaste de Google Calendar o un archivo .ics. Los eventos se agregan como una copia.</p>
        {browserOnline ? <a href="https://support.google.com/calendar/answer/37111?hl=es" target="_blank" rel="noreferrer">Cómo exportar desde Google Calendar ↗</a>
          : <p>La guía de Google Calendar requiere internet. Puedes importar archivos que ya tengas.</p>}
        <label>Archivo de calendario
          <input type="file" accept=".zip,.ics,application/zip,text/calendar" disabled={busy} autoFocus
            onChange={(event) => void selectFile(event.target.files?.[0])} />
        </label>
        {busy && <p role="status">Procesando calendario…</p>}
        {error && <p className="import-error" role="alert">{error}</p>}
        {preview && (
          <div className="info-box">
            <strong>{newCount} {newCount === 1 ? "evento nuevo" : "eventos nuevos"}</strong>
            <span>{name}</span>
            <span>{preview.duplicates + preview.events.length - newCount} duplicados omitidos.</span>
            {preview.skipped > 0 && <span>{preview.skipped} registros ilegibles omitidos.</span>}
            {preview.recurrenceLimit && <span>Series sin fecha final incluidas hasta el {preview.recurrenceLimit}.</span>}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>Cerrar</button>
          <button type="button" className="primary" disabled={busy || newCount === 0 || !preview}
            onClick={() => void importEvents()}>Importar {preview && newCount ? newCount : ""}</button>
        </div>
      </section>
    </div>
  );
}
