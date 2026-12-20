import { useState } from "react";
import { parseMicrosoftTodo, prepareMicrosoftTodo, type MicrosoftList } from "./microsoftTodoImport";
import { listItems, saveMicrosoftTodo } from "./storage";

type ImportResult = ReturnType<typeof prepareMicrosoftTodo>;

export function MicrosoftTodoImportDialog({ onClose, onImport }: {
  onClose: () => void;
  onImport: (result: ImportResult) => void;
}) {
  const [lists, setLists] = useState<MicrosoftList[]>();
  const [preview, setPreview] = useState<ImportResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function readFile(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    setPreview(undefined);
    try {
      if (file.size > 40 * 1024 * 1024) throw new Error("El JSON supera los 40 MB.");
      const input = parseMicrosoftTodo(await file.text());
      const result = prepareMicrosoftTodo(input, await listItems());
      setLists(input);
      setPreview(result);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setError(/^(Selecciona|El archivo|El JSON)/.test(message) ? message : "No se pudo leer la exportación.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!lists || !preview?.records.length || busy) return;
    setBusy(true);
    setError("");
    try {
      onImport(await saveMicrosoftTodo(lists));
    } catch {
      setError("No se pudieron guardar las tareas. Vuelve a intentarlo.");
      setBusy(false);
    }
  }

  const taskCount = preview?.records.filter((item) => item.type === "task").length ?? 0;
  const listCount = preview ? preview.records.length - taskCount : 0;

  return (
    <div className="overlay" onMouseDown={(event) => {
      if (!busy && event.target === event.currentTarget) onClose();
    }}>
      <section className="modal settings-modal calendar-import" role="dialog" aria-modal="true"
        aria-labelledby="import-todo-title" onKeyDown={(event) => { if (event.key === "Escape" && !busy) onClose(); }}>
        <div className="modal-head">
          <h2 id="import-todo-title">Importar de Microsoft To Do</h2>
          <button type="button" className="x" onClick={onClose} disabled={busy} aria-label="Cerrar">×</button>
        </div>
        <p>Selecciona el JSON generado por la exportación de Microsoft To Do para Quipu.</p>
        <label>Archivo de tareas
          <input type="file" accept=".json,application/json" disabled={busy} autoFocus
            onChange={(event) => void readFile(event.target.files?.[0])} />
        </label>
        {busy && <p role="status">Procesando tareas…</p>}
        {error && <p className="import-error" role="alert">{error}</p>}
        {preview && (
          <div className="info-box">
            <strong>{taskCount} tareas nuevas · {listCount} listas nuevas</strong>
            <span>{preview.duplicates} tareas ya importadas.</span>
            {preview.customRepeats > 0 && <span>{preview.customRepeats} tareas con repetición por configurar.</span>}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>Cerrar</button>
          <button type="button" className="primary" disabled={busy || !preview?.records.length}
            onClick={() => void save()}>Importar</button>
        </div>
      </section>
    </div>
  );
}
