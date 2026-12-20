import { useEffect, useRef, useState } from "react";
import type { PlannerItem } from "./storage";
import { shoppingPreview } from "./shoppingTypes";
import "./notesHome.css";

type Order = "edited" | "created" | "title";
type Preferences = { layout: "list" | "gallery"; order: Order; groupByDate: boolean };
type Props = {
  notes: PlannerItem[];
  total: number;
  folders: { name: string; count: number; label?: string; depth?: number }[];
  folder: string;
  tag: string;
  today: Date;
  openId?: string;
  onFolder: (name: string) => void;
  onClearTag: () => void;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onImport: () => void;
  onPin: (ids: string[], pinned: boolean) => Promise<void>;
  tags?: string[];
  onTag?: (tag: string) => void;
  onNewNote?: () => void;
  onVoice?: () => void;
};

// On a phone the notes open on the folder list, as in the iPhone's own notes app.
const phoneLayout = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(max-width: 760px)").matches);

const preferencesKey = "quipu-notes-view";
const defaults: Preferences = { layout: "list", order: "edited", groupByDate: true };
const alphabet = new Intl.Collator("es-CO", { sensitivity: "base", numeric: true });
const shortDate = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", year: "2-digit" });
const weekday = new Intl.DateTimeFormat("es-CO", { weekday: "long" });
const clock = new Intl.DateTimeFormat("es-CO", { hour: "numeric", minute: "2-digit" });
const orders: [Order, string][] = [["edited", "Última edición"], ["created", "Fecha de creación"], ["title", "Título (A–Z)"]];
const dateSections = ["Hoy", "Últimos 7 días", "Últimos 30 días", "Anteriores"] as const;

function readPreferences(): Preferences {
  try {
    const saved: Partial<Preferences> = JSON.parse(localStorage.getItem(preferencesKey) ?? "{}") ?? {};
    return {
      layout: saved.layout === "gallery" ? "gallery" : defaults.layout,
      order: saved.order === "created" || saved.order === "title" ? saved.order : defaults.order,
      groupByDate: saved.groupByDate !== false,
    };
  } catch {
    return defaults;
  }
}

function dayNumber(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

function groupNotes(notes: PlannerItem[], today: Date, { order, groupByDate }: Preferences) {
  const field = order === "created" ? "createdAt" : "updatedAt";
  const reference = dayNumber(today);
  const sections = new Map<string, { note: PlannerItem; stamp: string; dateLabel: string }[]>(
    ["Ancladas", ...(groupByDate ? dateSections : ["Todas"])].map((label) => [label, []]),
  );
  const sorted = [...notes].sort((a, b) => {
    const byTitle = order === "title" ? alphabet.compare(a.title || "Sin título", b.title || "Sin título") : 0;
    return byTitle || (b[field] || b.createdAt).localeCompare(a[field] || a.createdAt);
  });
  for (const note of sorted) {
    const stamp = note[field] || note.createdAt;
    const date = new Date(stamp);
    const age = Math.max(0, reference - dayNumber(date));
    const group = age === 0 ? 0 : age < 7 ? 1 : age < 30 ? 2 : 3;
    const dateLabel = Number.isNaN(age) ? "" : age === 0 ? clock.format(date) : age < 7 ? weekday.format(date) : shortDate.format(date);
    const label = note.pinned ? "Ancladas" : groupByDate ? dateSections[group] : "Todas";
    sections.get(label)?.push({ note, stamp, dateLabel });
  }
  return [...sections].filter(([, entries]) => entries.length);
}

export function NotesHome({ notes, total, folders, folder, tag, today, openId, onFolder, onClearTag, onOpen, onCreate, onImport, onPin, tags = [], onTag, onNewNote, onVoice }: Props) {
  const [preferences, setPreferences] = useState(readPreferences);
  const [showFolders, setShowFolders] = useState(() => phoneLayout() && !folder && !tag);
  const [panel, setPanel] = useState<"folders" | "view" | null>(null);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const controls = useRef<HTMLDivElement>(null);
  const folderToggle = useRef<HTMLButtonElement>(null);
  const viewToggle = useRef<HTMLButtonElement>(null);
  const selected = notes.filter((note) => selection?.has(note.id));
  const sections = groupNotes(notes, today, preferences);

  useEffect(() => {
    if (!panel) return;
    const dismiss = (event: PointerEvent) => {
      if (!controls.current?.contains(event.target as Node)) setPanel(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPanel(null);
        (panel === "folders" ? folderToggle : viewToggle).current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [panel]);

  function changePreferences(changes: Partial<Preferences>) {
    const next = { ...preferences, ...changes };
    setPreferences(next);
    try { localStorage.setItem(preferencesKey, JSON.stringify(next)); }
    catch { /* The current view still works without stored preferences. */ }
  }

  function endSelection() {
    setSelection(null);
    setError("");
  }

  // Subcarpetas: la pantalla de carpetas muestra solo el primer nivel; al abrir una carpeta se ven sus
  // subcarpetas arriba de sus notas, como en Notas del iPhone.
  const current = folders.find((entry) => entry.name === folder);
  const parentFolder = folder.includes(" / ") ? folder.slice(0, folder.lastIndexOf(" / ")) : "";
  const subfolders = folder ? folders.filter((entry) => entry.name.startsWith(folder + " / ") && (entry.depth ?? 0) === (current?.depth ?? 0) + 1) : [];
  function chooseFolder(name: string) {
    onFolder(name);
    setPanel(null);
    endSelection();
    folderToggle.current?.focus();
  }

  function chooseNote(id: string) {
    if (!selection) { onOpen(id); return; }
    const next = new Set(selection);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelection(next);
  }

  async function pinSelection(pinned: boolean) {
    setSaving(true);
    setError("");
    try {
      await onPin(selected.filter((note) => Boolean(note.pinned) !== pinned).map((note) => note.id), pinned);
      endSelection();
    } catch {
      setError("No se pudieron actualizar todas las notas seleccionadas.");
    } finally {
      setSaving(false);
    }
  }

  const bottomBar = (count: string) => <div className="notes-bottom-bar">
    <button type="button" aria-label="Grabar nota de voz" onClick={onVoice ?? onCreate}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
    </button>
    <span>{count}</span>
    <button type="button" aria-label="Nueva nota" onClick={onNewNote ?? onCreate}>
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
    </button>
  </div>;

  if (showFolders) return <div className="notes-home notes-folder-screen">
    <h1 className="notes-big-title">Carpetas</h1>
    <ul className="notes-folder-list" aria-label="Carpetas de notas">
      {[{ name: "", label: "Todas las notas", count: total }, ...folders.filter((entry) => !entry.depth).map((entry) => ({ ...entry, label: entry.label ?? entry.name }))].map(({ name, label, count }) =>
        <li key={label}><button type="button" onClick={() => { onFolder(name); setShowFolders(false); }}>
          <svg className="notes-folder-glyph" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
          <span>{label}</span><small>{count}</small><span aria-hidden="true" className="note-summary-arrow">›</span>
        </button></li>)}
    </ul>
    {tags.length > 0 && onTag && <>
      <h2 className="notes-folder-caption">Etiquetas</h2>
      <div className="notes-tag-chips">{tags.map((value) => <button type="button" key={value} onClick={() => { onTag(value); setShowFolders(false); }}>#{value}</button>)}</div>
    </>}
    {bottomBar(total + (total === 1 ? " nota" : " notas"))}
  </div>;

  return <div className="notes-home">
    <button type="button" className="notes-back-to-folders" onClick={() => { if (parentFolder) onFolder(parentFolder); else setShowFolders(true); endSelection(); }}>
      <span aria-hidden="true">‹</span> {parentFolder ? folders.find((entry) => entry.name === parentFolder)?.label ?? parentFolder : "Carpetas"}
    </button>
    <header className="notes-home-head">
      <div className="notes-heading">
        <h1>{(current?.label ?? folder) || (tag ? "#" + tag : "Todas las notas")}</h1>
        <p>{notes.length} {notes.length === 1 ? "nota" : "notas"}</p>
      </div>
      <div className="notes-controls" ref={controls}>
        <button type="button" className="notes-control notes-folder-control" ref={folderToggle} aria-expanded={panel === "folders"}
          aria-controls="note-folder-choices" onClick={() => setPanel(panel === "folders" ? null : "folders")}>
          <span aria-hidden="true" className="notes-folder-icon" /><span>{folder || "Carpetas"}</span><span aria-hidden="true" className="notes-chevron" />
        </button>
        <button type="button" className="notes-control" ref={viewToggle} aria-expanded={panel === "view"}
          aria-controls="note-view-options" onClick={() => setPanel(panel === "view" ? null : "view")}>Vista<span aria-hidden="true" className="notes-chevron" /></button>
        {panel === "folders" && <div className="notes-popover notes-folders" id="note-folder-choices" aria-label="Carpetas de notas">
          <button type="button" aria-pressed={!folder} onClick={() => chooseFolder("")}><span>Todas las notas</span><small>{total}</small></button>
          {folders.map(({ name, count, label, depth }) => <button type="button" key={name} aria-pressed={folder === name} onClick={() => chooseFolder(name)}
            style={depth ? { paddingInlineStart: 12 + depth * 16 } : undefined}>
            <span>{depth ? "↳ " : ""}{label ?? name}</span><small>{count}</small>
          </button>)}
        </div>}
        {panel === "view" && <div className="notes-popover notes-view" id="note-view-options" aria-label="Opciones de vista">
          <fieldset>
            <legend>Presentación</legend>
            <div className="notes-layout-options">
              <button type="button" aria-pressed={preferences.layout === "list"} onClick={() => changePreferences({ layout: "list" })}>Lista</button>
              <button type="button" aria-pressed={preferences.layout === "gallery"} onClick={() => changePreferences({ layout: "gallery" })}>Galería</button>
            </div>
          </fieldset>
          <label className="notes-order">Ordenar por<select value={preferences.order} onChange={(event) => changePreferences({ order: event.target.value as Order })}>
            {orders.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label className="notes-group-toggle"><input type="checkbox" checked={preferences.groupByDate}
            onChange={(event) => changePreferences({ groupByDate: event.target.checked })} />Agrupar por fecha</label>
          <div className="notes-view-actions">
            <button type="button" onClick={() => { setSelection(new Set()); setError(""); setPanel(null); }}>Seleccionar notas</button>
            <button type="button" onClick={() => { setPanel(null); onImport(); }}>Importar notas</button>
          </div>
        </div>}
      </div>
    </header>
    {tag && <button type="button" className="tag selected-tag notes-active-tag" aria-label={"Quitar filtro #" + tag}
      onClick={() => { onClearTag(); endSelection(); }}>#{tag} <span aria-hidden="true">×</span></button>}
    {selection && <div className="notes-selection">
      <span role="status">{selected.length} {selected.length === 1 ? "seleccionada" : "seleccionadas"}</span>
      {selected.some((note) => !note.pinned) && <button className="secondary" type="button" disabled={saving} onClick={() => void pinSelection(true)}>Anclar</button>}
      {selected.some((note) => note.pinned) && <button className="secondary" type="button" disabled={saving} onClick={() => void pinSelection(false)}>Desanclar</button>}
      <button className="notes-control" type="button" disabled={saving} onClick={endSelection}>Listo</button>
    </div>}
    {error && <p className="note-action-error" role="alert">{error}</p>}
    {subfolders.length > 0 && <ul className="notes-folder-list notes-subfolder-list" aria-label="Subcarpetas">
      {subfolders.map(({ name, label, count }) => <li key={name}><button type="button" onClick={() => chooseFolder(name)}>
        <svg className="notes-folder-glyph" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
        <span>{label ?? name}</span><small>{count}</small><span aria-hidden="true" className="note-summary-arrow">›</span>
      </button></li>)}
    </ul>}
    {!notes.length && !subfolders.length && <div className="notes-empty">
      <p>{folder || tag ? "No hay notas con este filtro." : "Todavía no tienes notas."}</p>
      {tag ? <button type="button" className="secondary" onClick={onClearTag}>Quitar filtro</button>
        : <button type="button" className="secondary" onClick={onCreate}>Crear nota</button>}
    </div>}
    <div className={"notes-sections" + (preferences.layout === "gallery" ? " notes-gallery" : "")}>
      {sections.map(([label, entries]) => <section key={label} className="notes-section">
        {(label !== "Todas" || sections.length > 1) && <h2>{label}</h2>}
        <ul className="notes-collection">
          {entries.map(({ note, stamp, dateLabel }) => <li key={note.id}><button type="button" className="note-summary"
            aria-current={!selection && note.id === openId ? "true" : undefined}
            aria-pressed={selection ? selection.has(note.id) : undefined}
            disabled={saving} onClick={() => chooseNote(note.id)}>
            {selection && <span className="note-select-mark" aria-hidden="true">{selection.has(note.id) ? "✓" : ""}</span>}
            <span className="note-summary-copy">
              <strong>{note.title || "Sin título"}</strong>
              <span className="note-summary-meta">
                {dateLabel && <time dateTime={stamp}>{dateLabel}</time>}
                <span className="note-summary-preview">{note.shoppingItems ? shoppingPreview(note.shoppingItems) : note.body.trim().replace(/\s+/g, " ") || "Nota vacía"}</span>
              </span>
              {!folder && note.folder && <span className="note-summary-folder">{note.folder}</span>}
            </span>
            {!selection && (note.noteTemplate ? <span className="note-summary-template">Plantilla</span>
              : <span aria-hidden="true" className="note-summary-arrow">›</span>)}
          </button></li>)}
        </ul>
      </section>)}
    </div>
    {!selection && bottomBar(notes.length + (notes.length === 1 ? " nota" : " notas"))}
  </div>;
}