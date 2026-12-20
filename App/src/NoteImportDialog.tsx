import { useState } from "react";
import { newAppleNotes, readAppleNotes, type NoteImport } from "./noteImport";
import { listItems, saveAppleNotes, type PlannerItem } from "./storage";

interface Props {
  browserOnline: boolean;
  onClose: () => void;
  onImport: (added: PlannerItem[], duplicates: number, skipped: number) => void;
}

export function NoteImportDialog({ browserOnline, onClose, onImport }: Props) {
  const [preview, setPreview] = useState<NoteImport>();
  const [newCount, setNewCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function select(files: FileList | null) {
    if (!files?.length || busy) return;
    setPreview(undefined);
    setError("");
    setBusy(true);
    try {
      const parsed = await readAppleNotes(Array.from(files));
      setNewCount(newAppleNotes(parsed.notes, await listItems()).length);
      setPreview(parsed);
      if (!parsed.notes.length) setError("No encontré notas de texto que pueda importar en esta selección.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setError(message.startsWith("El ZIP") || message.startsWith("El lote")
        ? message : "No pude leer la selección. Prueba con otro ZIP o extrae los archivos en Windows.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!preview || !newCount || busy) return;
    setBusy(true);
    setError("");
    try {
      const added = await saveAppleNotes(preview.notes);
      onImport(added, preview.notes.length - added.length, preview.skipped);
    } catch {
      setError("No se pudieron guardar las notas. Puedes volver a intentarlo.");
      setBusy(false);
    }
  }

  return <div className="overlay" onMouseDown={(event) => {
    if (event.target === event.currentTarget && !busy) onClose();
  }}>
    <section className="modal settings-modal calendar-import" role="dialog" aria-modal="true"
      aria-labelledby="note-import-title" onKeyDown={(event) => { if (event.key === "Escape" && !busy) onClose(); }}>
      <div className="modal-head">
        <h2 id="note-import-title">Importar notas de Apple</h2>
        <button type="button" className="x" onClick={onClose} disabled={busy} aria-label="Cerrar">×</button>
      </div>
      <p>Selecciona la copia de Notas de iCloud o tus archivos .md, .txt o .html. Se importan el texto y las carpetas disponibles. Los adjuntos quedan en el archivo original.</p>
      {browserOnline ? <a href="https://privacy.apple.com/" target="_blank" rel="noreferrer">Solicitar una copia a Apple ↗</a>
        : <p>La solicitud a Apple requiere internet. Puedes importar archivos que ya tengas.</p>}
      <label>Seleccionar archivos
        <input type="file" multiple accept=".zip,.md,.markdown,.txt,.htm,.html" autoFocus disabled={busy}
          onChange={(event) => { void select(event.target.files); event.currentTarget.value = ""; }} />
      </label>
      <label>Seleccionar carpeta extraída
        <input type="file" multiple disabled={busy}
          ref={(node) => { node?.setAttribute("webkitdirectory", ""); }}
          onChange={(event) => { void select(event.target.files); event.currentTarget.value = ""; }} />
      </label>
      {busy && <p role="status">Procesando notas…</p>}
      {error && <p className="import-error" role="alert">{error}</p>}
      {preview && <div className="info-box">
        <strong>{newCount} {newCount === 1 ? "nota nueva" : "notas nuevas"}</strong>
        <span>{preview.notes.length - newCount} duplicados omitidos.</span>
        {preview.skipped > 0 && <span>{preview.skipped} notas demasiado grandes o ilegibles.</span>}
      </div>}
      <div className="modal-actions">
        <button type="button" className="secondary" onClick={onClose} disabled={busy}>Cerrar</button>
        <button type="button" className="primary" disabled={busy || !newCount || !preview} onClick={() => void save()}>Importar notas</button>
      </div>
    </section>
  </div>;
}
