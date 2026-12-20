import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { completeRecurringItem, getPendingCount, getSyncToken, listItems, saveEventTodoFlags, saveItem, setSyncToken, updateNote, type ItemType, type NoteChanges, type PlannerItem } from "./storage";
import { isInMyDay, makeTodoItems, type TodoFlags, type TodoItem } from "./calendarTodo";
import { cancelSync, syncOnce, type SyncState } from "./sync";
import type { prepareMicrosoftTodo } from "./microsoftTodoImport";
import { TrackerEditor } from "./TrackerEditor";
import { isTracker, overdueRoutineTasks, pendingRoutineActivities, trackerNames, type Tracker } from "./tracking";
import { TodayPage } from "./TodayPage";
import { NoteTitle } from "./NoteTitle";
import { CalendarPage, entriesFor, type CalendarMode } from "./CalendarPage";
import { RepeatAlertFields } from "./RepeatAlertFields";
import { repeats } from "./recurrence";
import { NoteLineSheet, RemindersPage, defaultLists, type LineKind, type NewReminder } from "./RemindersPage";
import type { QuickEvent } from "./quickEvent";
import { CalendarImportDialog, MicrosoftTodoImportDialog, NoteImportDialog, RichNoteEditor, TrackingPage, WeatherPage } from "./lazyViews";
import "./tracking.css";
import { SettingsExtras } from "./SettingsExtras";
import { useReminderAlerts } from "./reminderAlerts";
import { NoteActions } from "./NoteActions";
import { NotesHome } from "./NotesHome";
import { ShoppingNote } from "./ShoppingNote";
import { shoppingPreview } from "./shoppingTypes";
import { VoiceNotes, VoiceRecorder } from "./VoiceNotes";
import { listVoiceClips, saveRecording, syncVoiceClips, type Recording, type VoiceClip } from "./voiceStorage";
import type { VoiceSuggestion } from "./voiceSuggestions";
import { noteDocument } from "./noteDocument";
import "./App.css";

type Tab = "today" | "agenda" | "notes" | "reminders" | "tasks" | "tracking" | "weather";
type TaskView = "today" | "important" | "planned" | "all" | "completed" | "list" | "calendar";
const keyOf = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
const fromKey = (key: string) => { const p = key.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const today = () => keyOf(new Date());
const noteStamp = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
const uid = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
const niceDate = (key: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }) => key ? new Intl.DateTimeFormat("es-CO", options).format(fromKey(key)) : "";
function blank(type: ItemType, date: string): PlannerItem {
  const now = new Date().toISOString();
  return { id: uid(), type, title: "", body: "", createdAt: now, updatedAt: now, serverVersion: 0, date: type === "note" || type === "taskList" ? undefined : date, time: "", endTime: "", folder: type === "note" ? "Personal" : undefined, listName: type === "reminder" ? "Personal" : type === "task" ? "Tareas" : undefined, tags: [], priority: 0, completed: false, pinned: false, important: false, steps: [], recurrence: "none" };
}
function statusText(state: SyncState, browserOnline: boolean) {
  if (state === "offline") return browserOnline ? "PC no disponible" : "Trabajando sin conexión";
  return ({ setup: "Conecta el servidor de tu PC", syncing: "Sincronizando…", synced: "Al día", pending: "Cambios pendientes", error: "No se pudo sincronizar" } as const)[state];
}
const dateItems = entriesFor;

function App() {
  const [items, setItems] = useState<PlannerItem[]>([]);
  const [tab, setTab] = useState<Tab>("today");
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { setMenuOpen(false); }, [tab]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", close);
    return () => { document.body.style.overflow = previous; window.removeEventListener("keydown", close); };
  }, [menuOpen]);
  const [selectedDate, setSelectedDate] = useState(today());
  const [mode, setMode] = useState<CalendarMode>("month");
  const [taskView, setTaskView] = useState<TaskView>("today");
  const [selectedTaskList, setSelectedTaskList] = useState("Tareas");
  const [taskCalendarDate, setTaskCalendarDate] = useState("");
  const [newTaskListName, setNewTaskListName] = useState("");
  const [folder, setFolder] = useState("");
  const [tag, setTag] = useState("");
  const [selectedNoteId, setSelectedNoteId] = useState("");
  const noteListScroll = useRef<number | null>(null);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<PlannerItem | null>(null);
  const [lineSheet, setLineSheet] = useState<{ text: string; noteId: string } | null>(null);
  const [noteCreateOpen, setNoteCreateOpen] = useState(false);
  const [creatingShopping, setCreatingShopping] = useState(false);
  const [noteCreateError, setNoteCreateError] = useState("");
  const [recordingDraft, setRecordingDraft] = useState<{ clipId: string; noteId: string; newNote?: PlannerItem } | null>(null);
  const [voiceClips, setVoiceClips] = useState<VoiceClip[]>([]);
  const [trackerDraft, setTrackerDraft] = useState<Tracker | "new" | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [noteImportOpen, setNoteImportOpen] = useState(false);
  const [noteImportMessage, setNoteImportMessage] = useState("");
  const [todoImportOpen, setTodoImportOpen] = useState(false);
  const [todoImportMessage, setTodoImportMessage] = useState("");
  const [settings, setSettings] = useState(false);
  const [tokenDraft, setTokenDraft] = useState(getSyncToken());
  const [syncState, setSyncState] = useState<SyncState>(getSyncToken() ? "syncing" : "setup");
  const [pending, setPending] = useState(0);
  const [syncMessage, setSyncMessage] = useState("");
  const [currentMinute, setCurrentMinute] = useState(() => Math.floor(Date.now() / 60_000));
  const currentDate = new Date(currentMinute * 60_000);
  const currentDay = keyOf(currentDate);
  const currentTime = currentDate.toTimeString().slice(0, 5);
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine);
  const [pcAvailable, setPcAvailable] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [storageKept, setStorageKept] = useState<boolean | undefined>(undefined);
  const installedApp = window.matchMedia?.("(display-mode: standalone)").matches || ("standalone" in navigator && navigator.standalone === true);
  const [offlineFailed, setOfflineFailed] = useState(false);
  const canSync = browserOnline && pcAvailable;
  const offlineMode = !browserOnline || syncState === "offline";

  const reload = useCallback(async () => {
    const [records, count] = await Promise.all([listItems(), getPendingCount()]);
    setItems(records.filter((item) => !item.deleted));
    setPending(count);
  }, []);
  const doSync = useCallback(async () => {
    try {
      const result = await syncOnce();
      const online = navigator.onLine;
      setPcAvailable(online && result.pcAvailable);
      setSyncState(online ? result.state : "offline");
      setSyncMessage(online ? result.message ?? "" : "");
      await reload();
      if (online && result.pcAvailable) void syncVoiceClips().catch(() => {});
    } catch {
      setSyncState("error");
      setSyncMessage("No se pudo abrir el almacenamiento del dispositivo.");
    }
  }, [reload]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    let active = true;
    const refresh = () => void listVoiceClips().then((clips) => {
      if (active) setVoiceClips((current) => {
        const audio = new Map(current.map((clip) => [clip.id, clip.audio]));
        return clips.map((clip) => ({ ...clip, audio: audio.get(clip.id) ?? clip.audio }));
      });
    }).catch(() => {});
    refresh();
    window.addEventListener("quipu-voice-change", refresh);
    return () => { active = false; window.removeEventListener("quipu-voice-change", refresh); };
  }, []);
  useEffect(() => {
    const wake = () => {
      setCurrentMinute(Math.floor(Date.now() / 60_000));
      setBrowserOnline(navigator.onLine);
      if (!navigator.onLine) {
        cancelSync();
        setPcAvailable(false);
        setSyncState("offline");
        setSyncMessage("");
        return;
      }
      void doSync();
    };
    wake();
    const timer = window.setInterval(wake, 15000);
    window.addEventListener("online", wake); window.addEventListener("focus", wake);
    window.addEventListener("offline", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", wake);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [doSync]);
  useEffect(() => {
    let active = true;
    void navigator.storage?.persisted?.().then((kept) => { if (active) setStorageKept(kept); }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!window.isSecureContext || !("serviceWorker" in navigator)) return;
    const serviceWorker = navigator.serviceWorker;
    const updates = () => setOfflineReady(Boolean(serviceWorker.controller));
    const failure = () => setOfflineFailed(true);
    updates();
    serviceWorker.addEventListener("controllerchange", updates);
    window.addEventListener("offline-setup-failed", failure);
    return () => {
      serviceWorker.removeEventListener("controllerchange", updates);
      window.removeEventListener("offline-setup-failed", failure);
    };
  }, []);

  // Several saves in a row (for example while writing) are sent to the PC together.
  const syncTimer = useRef<number | undefined>(undefined);
  const scheduleSync = useCallback(() => {
    window.clearTimeout(syncTimer.current);
    syncTimer.current = window.setTimeout(() => void doSync(), 2000);
  }, [doSync]);
  useEffect(() => () => window.clearTimeout(syncTimer.current), []);
  const save = useCallback(async (item: PlannerItem) => {
    const stored = await saveItem(item);
    setItems((all) => [stored, ...all.filter((entry) => entry.id !== stored.id)]);
    setPending(await getPendingCount());
    if (canSync && getSyncToken()) scheduleSync();
    return stored;
  }, [canSync, scheduleSync]);

  const saveNoteChanges = useCallback(async (id: string, changes: NoteChanges | ((item: PlannerItem) => NoteChanges)) => {
    const stored = await updateNote(id, changes);
    setItems((all) => [stored, ...all.filter((item) => item.id !== id)]);
    setPending(await getPendingCount());
    if (canSync && getSyncToken()) scheduleSync();
    return stored;
  }, [canSync, scheduleSync]);

  const active = useMemo(() => items.filter((item) => !item.deleted), [items]);
  const allNotes = useMemo(() => active.filter((item) => item.type === "note"), [active]);
  const folders = useMemo(() => {
    // Subcarpetas: "Proyectos / SNES Manager" vive dentro de "Proyectos". Cada carpeta cuenta sus notas
    // y las de sus subcarpetas; las carpetas padre aparecen aunque no tengan notas propias.
    const counts = new Map<string, number>();
    for (const note of allNotes) {
      const parts = folderParts(note.folder || "Personal");
      for (let depth = 1; depth <= parts.length; depth++) {
        const name = parts.slice(0, depth).join(" / ");
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    return [...counts].sort(([a], [b]) => compareFolders(a, b))
      .map(([name, count]) => { const parts = folderParts(name); return { name, count, label: parts[parts.length - 1], depth: parts.length - 1 }; });
  }, [allNotes]);
  const notes = allNotes.filter((item) => (!folder || folderParts(item.folder || "Personal").join(" / ") === folder) && (!tag || item.tags.includes(tag)));
  const selectedNote = allNotes.find((item) => item.id === selectedNoteId);
  const openNoteId = selectedNote?.id;
  useLayoutEffect(() => {
    if (tab !== "notes" || search.trim() || !window.matchMedia?.("(max-width: 900px)").matches) return;
    if (openNoteId) window.scrollTo(0, 0);
    else if (noteListScroll.current !== null) {
      window.scrollTo(0, noteListScroll.current);
      noteListScroll.current = null;
    }
  }, [openNoteId, tab, search]);
  const noteTasks = selectedNote ? active.filter((item) => item.type === "task" && item.sourceNoteId === selectedNote.id) : [];
  const noteVoiceEvents = selectedNote ? active.filter((item) => item.type === "event" && item.sourceNoteId === selectedNote.id && item.id !== selectedNote.noteEventId) : [];
  const savedVoiceSuggestions = useMemo(() => new Set(active.flatMap((item) => item.sourceVoiceSuggestionId ? [item.sourceVoiceSuggestionId] : [])), [active]);
  const voiceSearch = useMemo(() => {
    const transcripts = new Map<string, string>();
    for (const clip of voiceClips) {
      if (!clip.segments.length) continue;
      const text = clip.segments.map((segment) => segment.text).join(" ");
      transcripts.set(clip.noteId, [transcripts.get(clip.noteId), text].filter(Boolean).join(" "));
    }
    return transcripts;
  }, [voiceClips]);
  const existingNoteDetails = draft?.type === "note" && active.some((item) => item.type === "note" && item.id === draft.id);
  const eventsForNotes = useMemo(() => active.filter((item) => item.type === "event").sort((first, second) => {
    const left = first.date ?? "";
    const right = second.date ?? "";
    const firstUpcoming = left >= currentDay;
    const secondUpcoming = right >= currentDay;
    if (firstUpcoming !== secondUpcoming) return Number(secondUpcoming) - Number(firstUpcoming);
    return firstUpcoming ? left.localeCompare(right) : right.localeCompare(left);
  }), [active, currentDay]);
  const linkedNotes = draft?.type === "event" ? active.filter((item) => item.type === "note" && (item.noteEventId === draft.id || item.id === draft.sourceNoteId)) : [];
  const sourceNote = (draft?.type === "task" || draft?.type === "reminder") && draft.sourceNoteId
    ? active.find((item) => item.type === "note" && item.id === draft.sourceNoteId) : undefined;
  const suggestionEvents = draft?.type === "task" && draft.sourceVoiceClipId
    ? active.filter((item) => item.type === "event" && item.sourceVoiceClipId === draft.sourceVoiceClipId) : [];
  const voiceRelatedEvent = suggestionEvents.length === 1 ? suggestionEvents[0] : undefined;
  const allTags = [...new Set(active.flatMap((item) => item.tags ?? []))].sort();
  const reminders = active.filter((item) => item.type === "reminder");
  const tasks = useMemo(() => makeTodoItems(active), [active]);
  const trackers = useMemo(() => active.filter(isTracker).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [active]);
  const overdue = useMemo(() => overdueRoutineTasks(trackers, active, currentDay, currentTime), [trackers, active, currentDay, currentTime]);
  const overdueIds = useMemo(() => new Set(overdue.map(({ logId }) => logId)), [overdue]);
  const firstOverdue = overdue[0];
  const todayEvents = useMemo(() => dateItems(active, currentDay).filter((item) => item.type === "event"), [active, currentDay]);
  const todayReminders = useMemo(() => active.filter((item) => item.type === "reminder" && !item.completed && !item.conflictOf
    && item.date && item.date <= currentDay).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || (a.time ?? "").localeCompare(b.time ?? "")), [active, currentDay]);
  const todayTasks = useMemo(() => tasks.filter((item) => !item.calendarEvent && !item.completed && !item.conflictOf
    && (isInMyDay(item, currentDay) || Boolean(item.date && item.date <= currentDay) || item.reminderAt?.slice(0, 10) === currentDay))
    .sort((a, b) => Number(Boolean(b.important)) - Number(Boolean(a.important)) || (a.reminderAt ?? "").localeCompare(b.reminderAt ?? "")), [tasks, currentDay]);
  const todayRoutines = useMemo(() => pendingRoutineActivities(trackers, active, currentDay, currentTime), [trackers, active, currentDay, currentTime]);
  const { alerts, dismiss: dismissAlert } = useReminderAlerts(active);
  const taskLists = [...new Set(["Tareas", ...active.filter((item) => item.type === "taskList").map((item) => item.title), ...tasks.filter((item) => !item.calendarEvent).map((item) => item.listName || "Tareas")])].sort();
  const results = search.trim() ? active.filter((item) => item.type !== "taskList" && item.type !== "trackerLog" && item.type !== "eventTodoState"
    && [item.title, item.body, voiceSearch.get(item.id), ...(item.shoppingItems ?? []).map((product) => product.name), item.folder, item.listName, item.location, item.tracker?.group, ...(item.steps ?? []).map((step) => step.text),
      ...item.tags].join(" ").toLowerCase().includes(search.trim().toLowerCase())) : [];

  const persist = async (item: PlannerItem) => { await save(item); };
  const onNotesImported = (added: PlannerItem[], duplicates: number, skipped: number) => {
    setNoteImportOpen(false);
    setNoteImportMessage(`${added.length} ${added.length === 1 ? "nota importada" : "notas importadas"} · ${duplicates} duplicados omitidos`
      + (skipped ? ` · ${skipped} notas ilegibles o demasiado grandes` : ""));
    if (added[0]) {
      setFolder(added[0].folder ?? "");
      setTag("");
      setSelectedNoteId(added[0].id);
    }
    void reload();
    void doSync();
  };
  const onCalendarImport = (added: PlannerItem[], duplicates: number, skipped: number) => {
    setImportOpen(false);
    setImportMessage(`${added.length} eventos importados · ${duplicates} duplicados omitidos`
      + (skipped ? ` · ${skipped} registros ilegibles` : ""));
    const date = (added.find((item) => item.date && item.date >= today()) ?? added.at(-1))?.date;
    if (date) {
      setSelectedDate(date);
    }
    void reload();
    void doSync();
  };
  const updateTodoFlags = async (item: TodoItem, flags: Partial<TodoFlags>) => {
    if (!item.calendarEvent) {
      await persist({ ...item, ...flags });
      return;
    }
    const stored = await saveEventTodoFlags(item.calendarEvent.id, flags);
    if (!stored) return;
    setItems((all) => [stored, ...all.filter((entry) => entry.id !== stored.id)]);
    setPending(await getPendingCount());
    if (canSync && getSyncToken()) void doSync();
  };
  const completeItem = async (item: PlannerItem) => {
    if (item.completed) { await persist({ ...item, completed: false, completedAt: undefined }); return; }
    if (!repeats(item)) { await persist({ ...item, completed: true, completedAt: new Date().toISOString() }); return; }
    const updated = await completeRecurringItem(item.id);
    if (!updated.length) return;
    const ids = new Set(updated.map((record) => record.id));
    setItems((all) => [...updated, ...all.filter((entry) => !ids.has(entry.id))]);
    setPending(await getPendingCount());
    if (canSync && getSyncToken()) void doSync();
  };
  const toggleTask = async (item: TodoItem) => {
    if (item.calendarEvent) await updateTodoFlags(item, { completed: !item.completed });
    else await completeItem(item);
  };
  const onMicrosoftTodoImport = (result: ReturnType<typeof prepareMicrosoftTodo>) => {
    setTodoImportOpen(false);
    setTaskView("all");
    setTodoImportMessage(`${result.records.filter((item) => item.type === "task").length} tareas importadas · ${result.duplicates} duplicados omitidos`
      + (result.customRepeats ? ` · ${result.customRepeats} repeticiones por configurar` : ""));
    void reload();
    void doSync();
  };
  const createTaskList = async () => {
    const name = newTaskListName.trim();
    if (!name) return;
    const existing = taskLists.find((list) => list.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (!existing) await save({ ...blank("taskList", ""), title: name, listName: name });
    setSelectedTaskList(existing ?? name); setTaskView("list"); setNewTaskListName("");
  };
  const addReminder = (item: NewReminder) => save({ ...blank(item.type ?? "reminder", ""), date: undefined, ...item });
  const lineItem = (kind: LineKind, line: { text: string; noteId: string }, date?: string, time?: string): PlannerItem => {
    const title = line.text.trim().replace(/^[-•*]\s*/, "");
    const base = { ...blank(kind, date ?? ""), title, sourceNoteId: line.noteId, date: date || undefined, time: time ?? "" };
    if (kind === "event") return { ...base, date: date ?? currentDay, time: time || "09:00", endTime: time ? String(Number(time.slice(0, 2)) + 1).padStart(2, "0") + time.slice(2) : "10:00", alerts: [15] };
    return { ...base, listName: "Personal", alerts: time ? [0] : undefined };
  };
  const openNew = (type: ItemType) => {
    const item = blank(type, type === "task" && tab === "tasks" ? today() : selectedDate);
    if (type === "task") { item.listName = taskView === "list" ? selectedTaskList : "Tareas"; item.myDay = taskView === "today" ? today() : undefined; }
    if (type === "note" && tab === "notes" && folder) item.folder = folder;
    setDraft(item);
  };
  // New notes from the notes list open straight away, ready to type, in the folder being viewed.
  // Every new note opens in the full note editor (never the small form), with the same text tools everywhere.
  const createAndOpenNote = async (title = "", noteFolder = folder) => {
    const stored = await save({ ...blank("note", currentDay), title, folder: noteFolder || "Personal" });
    if (tab !== "notes") { noteListScroll.current = null; setTab("notes"); setSearch(""); setFolder(""); setTag(""); setSelectedNoteId(stored.id); }
    else selectNote(stored.id);
  };
  const selectNote = (id: string) => {
    if (!openNoteId) noteListScroll.current = window.scrollY;
    setSelectedNoteId(id);
  };
  const pinNotes = async (ids: string[], pinned: boolean) => {
    const results = await Promise.allSettled(ids.map((id) => saveNoteChanges(id, { pinned })));
    if (results.some((result) => result.status === "rejected")) throw new Error("No se pudieron actualizar todas las notas.");
  };
  const openNote = (id: string) => {
    if (tab !== "notes" || search.trim()) noteListScroll.current = null;
    setTab("notes");
    setSearch("");
    setFolder("");
    setTag("");
    setSelectedNoteId(id);
  };

  const createFromTemplate = async (note: PlannerItem) => {
    const copy = await save({
      ...blank("note", currentDay), title: note.title + " (copia)", body: note.body,
      noteRich: note.noteRich, folder: note.folder || "Personal", tags: [...note.tags],
      shoppingItems: note.shoppingItems?.map((item) => ({ ...item, checked: false })),
    });
    openNote(copy.id);
  };

  const createShoppingNote = async () => {
    setCreatingShopping(true);
    setNoteCreateError("");
    try {
      const note = await save({ ...blank("note", currentDay), title: "Lista de supermercado", folder: folder || "Personal", shoppingItems: [] });
      setNoteCreateOpen(false);
      openNote(note.id);
    } catch {
      setNoteCreateError("No se pudo crear la lista de supermercado.");
    } finally {
      setCreatingShopping(false);
    }
  };

  const openRecorder = (note?: PlannerItem) => {
    const newNote = note ? undefined : {
      ...blank("note", currentDay),
      title: "Nota de voz · " + new Intl.DateTimeFormat("es-CO", {
        day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
      }).format(new Date()),
      folder: folder || "Personal",
    };
    setRecordingDraft({ clipId: uid(), noteId: note?.id ?? newNote!.id, newNote });
  };

  const storeVoice = async (recording: Recording) => {
    if (!recordingDraft) return;
    if (recordingDraft.newNote && !active.some((item) => item.id === recordingDraft.noteId)) await save(recordingDraft.newNote);
    await saveRecording(recordingDraft.clipId, recordingDraft.noteId, recording);
    if (recordingDraft.newNote) openNote(recordingDraft.noteId);
  };

  const appendVoiceText = async (clip: VoiceClip) => {
    await saveNoteChanges(clip.noteId, (note) => {
      if (note.voiceTextIds?.includes(clip.id)) return {};
      const lines = clip.segments.flatMap((segment) => segment.text.split(/\r?\n/)).filter(Boolean);
      if (!lines.length) return {};
      const document = noteDocument(note.body, note.noteRich);
      const paragraphs = lines.map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] }));
      const content = note.body || document.content?.some((node) => node.type !== "paragraph" || node.content?.length)
        ? [...(document.content ?? []), ...paragraphs] : paragraphs;
      const body = [note.body, ...lines].filter(Boolean).join("\n");
      return { body, noteRich: { text: body, document: { ...document, content } }, voiceTextIds: [...(note.voiceTextIds ?? []), clip.id] };
    });
  };

  const reviewVoiceSuggestion = (clip: VoiceClip, suggestion: VoiceSuggestion) => {
    setDraft({ ...blank(suggestion.type, currentDay), title: suggestion.title, date: suggestion.date,
      time: suggestion.time, sourceNoteId: clip.noteId, sourceVoiceClipId: clip.id, sourceVoiceSuggestionId: suggestion.id });
  };

  const openEdit = (item: PlannerItem) => {
    if (isTracker(item)) { setTrackerDraft(item); return; }
    setDraft({ ...item, tags: [...item.tags], steps: [...(item.steps ?? [])] });
  };
  const openCalendarEventFromNote = (event: PlannerItem) => {
    setTab("agenda");
    setSearch("");
    if (event.date) { setSelectedDate(event.date); }
    openEdit(event);
  };

  const createInTab = () => {
    if (tab === "tracking") { setTrackerDraft("new"); return; }
    if (tab === "notes") { setNoteCreateOpen(true); return; }
    openNew(tab === "reminders" ? "reminder" : tab === "tasks" ? "task" : "event");
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft?.title.trim()) return;
    const title = draft.title.trim();
    const tags = draft.tags ?? [];
    const previous = draft.repeatAnchor ? items.find((item) => item.id === draft.id) : undefined;
    const repeatAnchor = previous && previous.date !== draft.date ? undefined : draft.repeatAnchor;
    const saved = existingNoteDetails
      ? await saveNoteChanges(draft.id, { title, tags, folder: draft.folder })
      : await save({
        ...draft, title, tags, repeatAnchor,
        noteRich: draft.type === "note" ? draft.noteRich : undefined,
        noteTemplate: draft.type === "note" ? draft.noteTemplate : undefined,
        noteEventId: draft.type === "note" ? draft.noteEventId : undefined,
        sourceNoteId: draft.type === "task" || draft.type === "event" ? draft.sourceNoteId : undefined,
        sourceVoiceClipId: draft.type === "task" || draft.type === "event" ? draft.sourceVoiceClipId : undefined,
        sourceVoiceSuggestionId: draft.type === "task" || draft.type === "event" ? draft.sourceVoiceSuggestionId : undefined,
      });
    if (saved.type === "note") openNote(saved.id);
    if (saved.date) {
      setSelectedDate(saved.date);
    }
    setDraft(null);
  };
  const saveSettings = () => {
    if (!canSync) return;
    setSyncToken(tokenDraft);
    setSettings(false);
    setSyncState(tokenDraft.trim() ? "syncing" : "setup");
    void doSync();
  };
  // Entries typed in the calendar ("Fisioterapia mañana 7am") become real events or reminders.
  const quickItem = (entry: QuickEvent): PlannerItem => ({
    ...blank(entry.type, entry.date), title: entry.title, time: entry.time, endTime: entry.endTime,
    location: entry.location, recurrence: entry.recurrence, repeatDays: entry.repeatDays, alerts: entry.alerts,
    listName: entry.type === "reminder" ? "Personal" : undefined,
  });
  const addQuickEntry = async (entry: QuickEvent) => {
    const stored = await save(quickItem(entry));
    setSelectedDate(entry.date);
    return stored;
  };
  const newAt = (type: ItemType, date: string, time?: string) => {
    const item = blank(type, date);
    if (time) { item.time = time; if (type === "event") item.endTime = String(Math.min(23, Number(time.slice(0, 2)) + 1)).padStart(2, "0") + time.slice(2); }
    setDraft(item);
  };
  const openCalendarTodos = (date = "") => {
    setTaskCalendarDate(date);
    setTaskView("calendar");
    setTab("tasks");
    setSearch("");
  };
  const taskListItems = tasks.filter((item) => {
    if (taskView === "today") return isInMyDay(item, currentDay) && !item.completed;
    if (taskView === "important") return Boolean(item.important) && !item.completed;
    if (taskView === "planned") return Boolean(item.date) && !item.completed;
    if (taskView === "completed") return Boolean(item.completed);
    if (taskView === "calendar") return Boolean(item.calendarEvent && (!taskCalendarDate || item.date === taskCalendarDate));
    if (taskView === "list") return !item.calendarEvent && (item.listName || "Tareas") === selectedTaskList;
    return true;
  }).sort((a, b) => Number(Boolean(b.important)) - Number(Boolean(a.important)) || Number(Boolean(a.completed)) - Number(Boolean(b.completed)) || (a.date || "9999").localeCompare(b.date || "9999") || (a.time ?? "").localeCompare(b.time ?? ""));
  const importAction = tab === "agenda" ? { label: "Importar eventos", open: () => setImportOpen(true) }
    : tab === "notes" ? { label: "Importar notas", open: () => setNoteImportOpen(true) }
    : tab === "tasks" ? { label: "Importar de Microsoft To Do", open: () => setTodoImportOpen(true) }
    : null;
  const myDayCount = tasks.filter((item) => isInMyDay(item, currentDay) && !item.completed).length;
  const linkedTaskCount = tasks.filter((item) => item.calendarEvent && !item.completed).length;
  const suggestedTasks = tasks.filter((item) => !item.calendarEvent && !item.completed && !isInMyDay(item, currentDay)
    && Boolean((item.myDay && item.myDay < currentDay) || (item.date && item.date <= currentDay)));

  return <div className="app-shell">
    {menuOpen ? <button className="nav-backdrop" aria-label="Cerrar menú" onClick={() => setMenuOpen(false)} /> : null}
    <aside id="main-navigation" className={"sidebar" + (menuOpen ? " is-open" : "")} aria-label="Navegación principal" onClick={(event) => { if ((event.target as HTMLElement).closest(".nav-list button, .tag-list button, .settings-link, .create-button")) setMenuOpen(false); }}>
      <button className="sidebar-close" aria-label="Cerrar menú" onClick={() => setMenuOpen(false)}>×</button>
      <div className="brand"><img className="brand-icon" src="/quipu-192.png" alt="" width={40} height={40} /><div><strong>Quipu</strong><span>tu espacio personal</span></div></div>
      <button className="create-button" onClick={createInTab}>＋ <span>Crear nuevo</span></button>
      <p className="nav-caption">ORGANIZA</p>
      <nav className="nav-list">
        <button className={tab === "today" && !search ? "nav-active" : ""} onClick={() => { setTab("today"); setSearch(""); }}><span>☼</span> Hoy <small>{todayReminders.length + todayTasks.length || ""}</small></button>
        <button className={tab === "agenda" && !search ? "nav-active" : ""} onClick={() => { setTab("agenda"); setSearch(""); }}><span>▦</span> Calendario</button>
        <button className={tab === "notes" && !search ? "nav-active" : ""} onClick={() => { setSelectedNoteId(""); setTab("notes"); setSearch(""); }}><span>▤</span> Notas</button>
        <button className={tab === "reminders" && !search ? "nav-active" : ""} onClick={() => { setTab("reminders"); setSearch(""); }}><span>☷</span> Recordatorios <small>{reminders.filter((item) => item.date === today() && !item.completed).length || ""}</small></button>
        <button className={tab === "tasks" && !search ? "nav-active" : ""} onClick={() => { setTab("tasks"); setTaskView("today"); setSearch(""); }}><span>✓</span> To Do <small>{myDayCount || ""}</small></button>
        <button className={tab === "tracking" && !search ? "nav-active" : ""} onClick={() => { setTab("tracking"); setSearch(""); }}><span>◉</span> Seguimiento</button>
        <button className={tab === "weather" && !search ? "nav-active" : ""} aria-current={tab === "weather" && !search ? "page" : undefined} onClick={() => { setTab("weather"); setSearch(""); }}><span aria-hidden="true">☀</span> Tiempo</button>
        {importAction && !search.trim() && (
          <button onClick={importAction.open}><span aria-hidden="true">⇩</span> {importAction.label}</button>
        )}
      </nav>
      <p className="nav-caption tag-caption">ETIQUETAS</p>
      <div className="tag-list">{allTags.length ? allTags.map((value) => <button key={value} className={tag === value ? "tag selected-tag" : "tag"} onClick={() => { setTag(tag === value ? "" : value); setSelectedNoteId(""); setTab("notes"); setSearch(""); }}>{value}</button>) : <span className="empty-tags">Aún no tienes etiquetas</span>}</div>
      <div className="sidebar-foot">
        <div className="sync-card"><div className="sync-title"><i className={offlineMode ? "dot grey" : syncState === "synced" ? "dot green" : "dot"}></i>{statusText(syncState, browserOnline)}</div><p>{pending ? pending + " cambios pendientes" : "Guardado en este dispositivo"}{syncMessage ? <><br />{syncMessage}</> : null}</p></div>
        <button className="settings-link" onClick={() => { setTokenDraft(getSyncToken()); setSettings(true); }}>⚙　Configuración</button>
        <div className="profile"><div>M</div><span><strong>Mi espacio</strong><small>Solo tú</small></span><em>LOCAL</em></div>
      </div>
    </aside>

    <main className="main">
      <header className="topbar"><button className="menu-toggle" aria-label="Abrir menú" aria-expanded={menuOpen} aria-controls="main-navigation" onClick={() => setMenuOpen(true)}><svg className="line-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg></button><div className="crumb">Mi espacio <span>/</span> <strong>{search ? "Búsqueda" : tab === "today" ? "Hoy" : tab === "agenda" ? "Calendario" : tab === "notes" ? "Notas" : tab === "tasks" ? "To Do" : tab === "tracking" ? "Seguimiento" : tab === "weather" ? "Tiempo" : "Recordatorios"}</strong></div><div className="top-controls"><label className="search"><span>⌕</span><input aria-label="Buscar en todo" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar en todo" /></label><button className="top-create" aria-label="Crear nuevo" onClick={createInTab}>＋ <span>Nuevo</span></button></div></header>
      {offlineMode && <div className="offline-notice" role="status">
        {browserOnline ? "PC no disponible. " : "Sin conexión. "}Los cambios se guardan en este dispositivo.
      </div>}
      {firstOverdue && <div className="routine-alert">
        <div role="status">
          <strong>{firstOverdue.title}</strong> sigue pendiente · venció a las {firstOverdue.endTime}
          {overdue.length > 1 && <span> · {overdue.length - 1} más</span>}
        </div>
        {(tab !== "tracking" || search.trim()) && <button className="secondary"
          onClick={() => { setTab("tracking"); setSearch(""); }}>Ver rutinas</button>}
      </div>}
      {alerts.map((alert) => <div className="routine-alert" key={alert.key}>
        <div role="alert"><strong>{alert.title}</strong> · {alert.body}</div>
        <button className="secondary" onClick={() => dismissAlert(alert.key)}>Entendido</button>
      </div>)}
      <div className="content">
        {search.trim() ? <section aria-label="Resultados de búsqueda">{results.length ? <div className="results">{results.map((item) => <button key={item.id} onClick={() => item.type === "note" ? openNote(item.id) : openEdit(item)}><small>{item.type === "note" ? "NOTA" : item.type === "event" ? "EVENTO" : item.type === "task" ? "TO DO" : isTracker(item) ? trackerNames[item.tracker.kind].toUpperCase() : "RECORDATORIO"}</small><strong>{item.title}</strong><span>{item.shoppingItems ? shoppingPreview(item.shoppingItems) : item.body || voiceSearch.get(item.id) || (item.date ? niceDate(item.date) : "Sin descripción")}</span></button>)}</div> : <Empty title="No encontramos resultados" body="Prueba con otra palabra." />}</section> : null}

        {!search.trim() && tab === "today" ? <TodayPage day={currentDay} dateLabel={niceDate(currentDay, { weekday: "long", day: "numeric", month: "long" })}
          events={todayEvents} reminders={todayReminders} tasks={todayTasks} routines={todayRoutines}
          onOpen={openEdit} onToggleReminder={(item) => void completeItem(item)} onToggleTask={(item) => void toggleTask(item)}
          onOpenRoutines={() => { setTab("tracking"); setSearch(""); }} /> : null}
        {!search.trim() && tab === "agenda" ? <CalendarPage items={active} selectedDate={selectedDate} mode={mode} today={currentDay} nowTime={currentTime}
          importMessage={importMessage} onSelectDate={setSelectedDate} onMode={setMode} onOpen={openEdit} onNew={newAt}
          onQuickAdd={addQuickEntry} onQuickMore={(entry) => setDraft(quickItem(entry))} onTodos={openCalendarTodos} onImport={() => setImportOpen(true)} /> : null}

        {!search.trim() && tab === "notes" ? <section aria-label="Notas">
          {noteImportMessage && <p className="import-result" role="status">{noteImportMessage}</p>}
          <div className={"notes-workspace" + (selectedNote ? " has-open-note" : "")}>
            <NotesHome notes={notes} total={allNotes.length} folders={folders} folder={folder} tag={tag} today={currentDate}
              openId={openNoteId} onOpen={selectNote} onCreate={() => setNoteCreateOpen(true)} onImport={() => setNoteImportOpen(true)}
              onFolder={(name) => { setFolder(name); setSelectedNoteId(""); }} onClearTag={() => { setTag(""); setSelectedNoteId(""); }}
              onPin={pinNotes} tags={allTags} onTag={(value) => { setTag(value); setFolder(""); setSelectedNoteId(""); }}
              onNewNote={() => void createAndOpenNote()} onVoice={() => openRecorder()} />
            {selectedNote && <article className="editor notes-editor" key={selectedNote.id} aria-label="Editor de notas">
              <button type="button" className="notes-control notes-editor-back" onClick={() => setSelectedNoteId("")}><span aria-hidden="true">‹ </span>{folder || "Todas las notas"}</button>
              <div className="editor-top"><span>{selectedNote.folder || "Personal"}</span><div>
                <button onClick={() => void saveNoteChanges(selectedNote.id, { pinned: !selectedNote.pinned })}>{selectedNote.pinned ? "Desanclar" : "Anclar"}</button>
                <button onClick={() => openEdit(selectedNote)}>Detalles</button>
                <button className="delete-link" onClick={() => void saveNoteChanges(selectedNote.id, { deleted: true })}>Eliminar</button>
              </div></div>
              <p className="note-stamp">{noteStamp.format(new Date(selectedNote.updatedAt || selectedNote.createdAt))}</p>
              <NoteTitle value={selectedNote.title} onSave={(title) => void saveNoteChanges(selectedNote.id, { title })} />
              {selectedNote.shoppingItems ? <ShoppingNote items={selectedNote.shoppingItems} canSync={canSync && Boolean(getSyncToken())}
                onChange={async (update) => {
                  await saveNoteChanges(selectedNote.id, (note) => ({ shoppingItems: update(note.shoppingItems ?? []) }));
                }} /> : <>
              <VoiceNotes clips={voiceClips.filter((clip) => clip.noteId === selectedNote.id)} included={selectedNote.voiceTextIds ?? []}
                createdSuggestions={savedVoiceSuggestions} onRecord={() => openRecorder(selectedNote)}
                onInclude={appendVoiceText} onSuggestion={reviewVoiceSuggestion} />
              <RichNoteEditor body={selectedNote.body} rich={selectedNote.noteRich}
                onChange={async (noteRich) => { await saveNoteChanges(selectedNote.id, { noteRich, body: noteRich.text }); }}
                onCreateTask={(text) => setLineSheet({ text, noteId: selectedNote.id })}
                onRecord={() => openRecorder(selectedNote)} onNewNote={() => void createAndOpenNote()} />
              </>}
              <NoteActions note={selectedNote} events={eventsForNotes} tasks={noteTasks}
                onOpenTask={(task) => { setTab("tasks"); setTaskView("all"); setSearch(""); openEdit(task); }}
                onLink={async (noteEventId) => { await saveNoteChanges(selectedNote.id, { noteEventId }); }} onOpenEvent={openCalendarEventFromNote}
                onMarkTemplate={async (noteTemplate) => { await saveNoteChanges(selectedNote.id, { noteTemplate }); }}
                onUseTemplate={() => createFromTemplate(selectedNote)} />
              {noteVoiceEvents.length > 0 && <div className="note-links-in-event" aria-label="Eventos de la nota">
                {noteVoiceEvents.map((event) => <button key={event.id} type="button" className="secondary"
                  onClick={() => openCalendarEventFromNote(event)}>Evento · {event.title}</button>)}
              </div>}
              <div className="editor-foot"><div>{selectedNote.tags.map((value) => <span className="tag" key={value}>#{value}</span>)}</div><small>Guardado localmente</small></div>
            </article>}
          </div>
        </section> : null}

        {!search.trim() && tab === "tracking" && <TrackingPage trackers={trackers} items={active} today={currentDay} overdueIds={overdueIds}
          onNew={() => setTrackerDraft("new")} onEdit={setTrackerDraft} onSave={save} />}

        {!search.trim() && tab === "weather" && <WeatherPage />}

        {!search.trim() && tab === "tasks" ? <section className="todo-page" aria-label="To Do">
          {todoImportMessage && <p className="import-result" role="status">{todoImportMessage}</p>}
          <div className="todo-smart">{([ ["today", "☼ Mi día", myDayCount], ["important", "☆ Importante", tasks.filter((item) => item.important && !item.completed).length], ["planned", "◷ Planeado", tasks.filter((item) => item.date && !item.completed).length], ["all", "☷ Todas", tasks.length], ["completed", "✓ Completado", tasks.filter((item) => item.completed).length] ] as [TaskView, string, number][]).map(([value, label, count]) => <button key={value} className={taskView === value ? "todo-view-active" : ""} onClick={() => setTaskView(value)}>{label}<span>{count}</span></button>)}</div>
          <div className="todo-layout">
            <aside className="todo-sidebar"><strong>MIS LISTAS</strong><button className={taskView === "calendar" ? "todo-list-active" : ""} onClick={() => openCalendarTodos()}>Del calendario<small>{linkedTaskCount}</small></button>{taskLists.map((list) => <button key={list} className={taskView === "list" && selectedTaskList === list ? "todo-list-active" : ""} onClick={() => { setSelectedTaskList(list); setTaskView("list"); }}>{list}<small>{tasks.filter((item) => !item.calendarEvent && (item.listName || "Tareas") === list && !item.completed).length}</small></button>)}<form className="new-list-form" onSubmit={(event) => { event.preventDefault(); void createTaskList(); }}><input aria-label="Nombre de la nueva lista" value={newTaskListName} onChange={(event) => setNewTaskListName(event.target.value)} placeholder="Nueva lista…" /><button aria-label="Crear lista" title="Crear lista">＋</button></form></aside>
            <div className="todo-main">
              {taskView === "calendar" && <div className="todo-calendar-filter">
                <label>Fecha del evento<input type="date" value={taskCalendarDate} onChange={(event) => setTaskCalendarDate(event.target.value)} /></label>
                {taskCalendarDate && <button className="secondary" onClick={() => setTaskCalendarDate("")}>Todas las fechas</button>}
              </div>}
              {taskView === "today" && suggestedTasks.length > 0 && <div className="suggestions">
                <strong>Sugerencias</strong><span>Tareas vencidas o pendientes que puedes añadir a Mi día.</span>
                {suggestedTasks.slice(0, 4).map((item) => <div key={item.id}><span>{item.title}</span>
                  <button onClick={() => void updateTodoFlags(item, { myDay: currentDay })}>＋ Mi día</button>
                </div>)}
              </div>}
              <div className="task-list">
                {taskListItems.map((item) => <div className="todo-task-wrap" key={item.id}>
                  <div className={item.completed ? "task-row task-complete" : "task-row"}>
                    <button className="check" aria-label={item.completed ? "Marcar pendiente" : "Completar tarea"}
                      onClick={() => void toggleTask(item)}>{item.completed ? "✓" : ""}</button>
                    <button className={item.important ? "important-toggle important-on" : "important-toggle"}
                      aria-label={item.important ? "Quitar de importantes" : "Marcar como importante"}
                      onClick={() => void updateTodoFlags(item, { important: !item.important })}>★</button>
                    <button className="task-main" onClick={() => openEdit(item.calendarEvent ?? item)}>
                      <strong>{item.title || "Sin título"}</strong>
                      {item.body && <span>{item.body}</span>}
                      <small>
                        {item.date ? niceDate(item.date, { day: "numeric", month: "short" }) : "Sin fecha"}
                        {item.time && " · " + item.time}
                        {item.calendarEvent && item.location && " · " + item.location}
                        {item.steps?.length ? ` · ${item.steps.filter((step) => step.completed).length}/${item.steps.length} pasos` : ""}
                        {item.recurrence === "external" ? " · Repetición por configurar" : item.recurrence && item.recurrence !== "none" ? " · Repite" : ""}
                      </small>
                    </button>
                    {!item.completed && !isInMyDay(item, currentDay) && <button className="add-myday"
                      onClick={() => void updateTodoFlags(item, { myDay: currentDay })}>＋ Mi día</button>}
                    <span className="list-name">{item.listName || "Tareas"}</span>
                    <button className="more" aria-label={item.calendarEvent ? "Editar evento vinculado" : "Editar tarea"}
                      onClick={() => openEdit(item.calendarEvent ?? item)}>···</button>
                  </div>
                  {item.steps?.length ? <div className="todo-steps">{item.steps.map((step) => <label key={step.id}>
                    <input type="checkbox" checked={step.completed} onChange={() => void persist({
                      ...item, steps: item.steps?.map((entry) => entry.id === step.id ? { ...entry, completed: !entry.completed } : entry),
                    })} />
                    <span className={step.completed ? "step-done" : ""}>{step.text}</span>
                  </label>)}</div> : null}
                </div>)}
                {!taskListItems.length && <Empty title={taskView === "today" ? "Tu día está despejado" : "No hay tareas en esta vista"}
                  body={taskView === "today" ? "Añade una tarea o rescata una sugerencia."
                    : taskView === "calendar" ? "Los eventos con la opción Incluir en To Do aparecerán aquí." : "Crea una tarea para empezar."} />}
              </div>
            </div>
          </div>
        </section> : null}

        {!search.trim() && tab === "reminders" ? <RemindersPage items={active} today={currentDay} nowTime={currentTime}
          noteTitles={new Map(allNotes.map((note) => [note.id, note.title]))}
          onToggle={(item) => void completeItem(item)} onOpen={openEdit} onAdd={addReminder}
          onUpdate={(item, changes) => void persist({ ...item, ...changes })}
          onCreateList={(name) => taskLists.some((list) => list.toLocaleLowerCase() === name.toLocaleLowerCase()) ? Promise.resolve() : save({ ...blank("taskList", ""), title: name, listName: name })}
          onOpenNote={openNote} onSettings={() => { setTokenDraft(getSyncToken()); setSettings(true); }} /> : null}
      </div>
    </main>

    {importOpen && <CalendarImportDialog browserOnline={browserOnline} onClose={() => setImportOpen(false)} onImport={onCalendarImport} />}
    {noteImportOpen && <NoteImportDialog browserOnline={browserOnline} onClose={() => setNoteImportOpen(false)} onImport={onNotesImported} />}
    {todoImportOpen && <MicrosoftTodoImportDialog onClose={() => setTodoImportOpen(false)} onImport={onMicrosoftTodoImport} />}
    {trackerDraft && <TrackerEditor current={trackerDraft} today={today()}
      groups={[...new Set(trackers.map((item) => item.tracker.group).filter(Boolean))]}
      onClose={() => setTrackerDraft(null)} onSave={save} />}

    {noteCreateOpen && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setNoteCreateOpen(false); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="note-create-title">
        <div className="modal-head"><h2 id="note-create-title">Crear nota</h2><button type="button" className="x"
          aria-label="Cerrar" onClick={() => setNoteCreateOpen(false)}>×</button></div>
        <div className="voice-create-options">
          <button type="button" className="secondary" onClick={() => { setNoteCreateOpen(false); void createAndOpenNote(); }}>Nota de texto</button>
          <button type="button" className="secondary" disabled={creatingShopping} onClick={() => { setNoteCreateOpen(false); openRecorder(); }}>Nota de voz</button>
          <button type="button" className="primary" disabled={creatingShopping} onClick={() => void createShoppingNote()}>
            {creatingShopping ? "Creando lista…" : "Lista de supermercado"}
          </button>
          {noteCreateError && <p className="note-action-error" role="alert">{noteCreateError}</p>}
        </div>
      </section>
    </div>}
    {lineSheet && <NoteLineSheet text={lineSheet.text} today={currentDay} onClose={() => setLineSheet(null)}
      onCreate={async (kind, date, time) => { await save(lineItem(kind, lineSheet, date, time)); setLineSheet(null); }}
      onMore={(kind) => { setDraft(lineItem(kind, lineSheet, currentDay, kind === "event" ? "09:00" : "")); setLineSheet(null); }} />}
    {recordingDraft && <VoiceRecorder key={recordingDraft.clipId} onClose={() => setRecordingDraft(null)} onSave={storeVoice}
      folder={recordingDraft.newNote?.folder}
      folders={[...folders].sort((x, y) => y.count - x.count).map((entry) => entry.name)}
      onFolder={recordingDraft.newNote ? (name) => setRecordingDraft((d) => d && d.newNote ? { ...d, newNote: { ...d.newNote, folder: name } } : d) : undefined} />}

    {draft ? <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setDraft(null); }}>
      <form className="modal" onSubmit={(event) => void submit(event)}>
        <div className="modal-head"><div><p className="eyebrow">QUIPU</p><h2>{draft.type === "note" ? "Nota" : draft.type === "event" ? "Evento" : draft.type === "task" ? "Tarea" : draft.type === "taskList" ? "Lista" : "Recordatorio"}</h2></div><button type="button" onClick={() => setDraft(null)} className="x">×</button></div>
        {draft.type !== "taskList" ? <div className="type-tabs">{(["note", "task", "reminder", "event"] as ItemType[]).map((type) => <button type="button" key={type} className={draft.type === type ? "type-active" : ""} onClick={() => {
          if (type === "note" && draft.type !== "note" && !active.some((item) => item.id === draft.id)) { setDraft(null); void createAndOpenNote(draft.title.trim(), draft.folder); return; }
          setDraft({ ...draft, type });
        }}>{type === "note" ? "Nota" : type === "task" ? "To Do" : type === "reminder" ? "Recordatorio" : "Evento"}</button>)}</div> : null}
        {draft.sourceVoiceSuggestionId && !active.some((item) => item.id === draft.id) &&
          <p className="form-note">Sugerencia de la grabación. Revisa el título, la fecha y la hora antes de guardar.</p>}
        <label>Título<input autoFocus value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} required placeholder="Escribe un título" /></label>
        {draft.type === "note" ? !existingNoteDetails && <RichNoteEditor key={draft.id} compact body={draft.body} rich={draft.noteRich}
          onChange={(noteRich) => setDraft((current) => current?.id === draft.id ? { ...current, body: noteRich.text, noteRich } : current)} />
        : <label>Detalles<textarea rows={3} value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} placeholder="Añade notas o contexto…" /></label>}
        {draft.type === "note" ? <label>Carpeta<input value={draft.folder ?? "Personal"} onChange={(event) => setDraft({ ...draft, folder: event.target.value })} /></label> : draft.type === "taskList" ? null : <div className="form-grid"><label>{draft.type === "task" ? "Vence el" : "Fecha"}<input type="date" value={draft.date ?? ""} required={draft.type === "event" && !draft.eventTodoDisabled} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label><label>{draft.type === "task" ? "Hora límite" : "Hora"}<input type="time" value={draft.time ?? ""} onChange={(event) => setDraft({ ...draft, time: event.target.value })} /></label></div>}
        {draft.type === "event" ? <>
          {linkedNotes.length > 0 && <div className="note-links-in-event" aria-label="Notas vinculadas">
            {linkedNotes.map((note) => <button className="secondary" type="button" key={note.id}
              onClick={() => { setDraft(null); openNote(note.id); }}>Ver nota · {note.title || "Sin título"}</button>)}
          </div>}
          <div className="form-grid">
            <label>Fecha de fin<input type="date" min={draft.date || undefined} value={draft.endDate ?? ""} onChange={(event) => setDraft({ ...draft, endDate: event.target.value || undefined })} /></label>
            <label>Hora de fin<input type="time" value={draft.endTime ?? ""} onChange={(event) => setDraft({ ...draft, endTime: event.target.value })} /></label>
          </div>
          <label>Lugar<input value={draft.location ?? ""} onChange={(event) => setDraft({ ...draft, location: event.target.value })} /></label>
          <RepeatAlertFields draft={draft} onChange={(changes) => setDraft({ ...draft, ...changes })} />
          <div className="event-todo-setting">
            <label className="modal-check"><input type="checkbox" checked={!draft.eventTodoDisabled}
              onChange={(event) => setDraft({ ...draft, eventTodoDisabled: !event.target.checked })} /> Incluir en To Do</label>
            <p className="form-note">Aparece como tarea en la fecha de inicio del evento.</p>
          </div>
        </> : null}
        {draft.type === "reminder" ? <>{sourceNote && <button type="button" className="secondary" onClick={() => { setDraft(null); openNote(sourceNote.id); }}>De la nota · {sourceNote.title || "Sin título"}</button>}<div className="form-grid"><label>Lista<input list="reminder-lists" value={draft.listName ?? "Personal"} onChange={(event) => setDraft({ ...draft, listName: event.target.value })} /><datalist id="reminder-lists">{[...new Set([...defaultLists, ...taskLists])].map((list) => <option key={list} value={list} />)}</datalist></label><label>Prioridad<select value={draft.priority ?? 0} onChange={(event) => setDraft({ ...draft, priority: Number(event.target.value) })}><option value={0}>Normal</option><option value={1}>Baja</option><option value={2}>Media</option><option value={3}>Alta</option></select></label></div><RepeatAlertFields draft={draft} onChange={(changes) => setDraft({ ...draft, ...changes })} /><div className="task-options"><label className="modal-check"><input type="checkbox" checked={Boolean(draft.important)} onChange={(event) => setDraft({ ...draft, important: event.target.checked })} /> Marcado</label></div><label>Subtareas<textarea rows={3} value={(draft.steps ?? []).map((step) => step.text).join("\n")} onChange={(event) => { const prior = draft.steps ?? []; const steps = event.target.value.split("\n").map((text) => text.trim()).filter(Boolean).map((text, index) => prior[index]?.text === text ? prior[index] : { id: uid(), text, completed: false }); setDraft({ ...draft, steps }); }} placeholder="Una por línea" /></label></> : null}
        {draft.type === "task" ? <>
          {sourceNote && <button type="button" className="secondary" onClick={() => { setDraft(null); openNote(sourceNote.id); }}>
            Ver nota de origen · {sourceNote.title || "Sin título"}
          </button>}
          {voiceRelatedEvent && <button type="button" className="secondary" onClick={() => openCalendarEventFromNote(voiceRelatedEvent)}>
            Ver evento · {voiceRelatedEvent.title}
          </button>}
          <label>Lista<input value={draft.listName ?? "Tareas"} onChange={(event) => setDraft({ ...draft, listName: event.target.value })} /></label>
          <div className="form-grid"><label>Repetir<select value={draft.recurrence ?? "none"} onChange={(event) => setDraft({ ...draft, recurrence: event.target.value })}><option value="none">Nunca</option><option value="daily">Cada día</option><option value="weekdays">Días laborables</option><option value="weekly">Cada semana</option><option value="monthly">Cada mes</option><option value="yearly">Cada año</option>{draft.recurrence === "external" && <option value="external">Por configurar</option>}</select></label><label>Avisarme<input type="datetime-local" value={draft.reminderAt ?? ""} onChange={(event) => setDraft({ ...draft, reminderAt: event.target.value })} /></label></div>
          <div className="task-options"><label className="modal-check"><input type="checkbox" checked={Boolean(draft.important)} onChange={(event) => setDraft({ ...draft, important: event.target.checked })} /> Importante</label><label className="modal-check"><input type="checkbox" checked={draft.myDay === today()} onChange={(event) => setDraft({ ...draft, myDay: event.target.checked ? today() : undefined })} /> Añadir a Mi día</label></div>
          <label>Pasos / subtareas<textarea rows={4} value={(draft.steps ?? []).map((step) => step.text).join("\n")} onChange={(event) => { const prior = draft.steps ?? []; const steps = event.target.value.split("\n").map((text) => text.trim()).filter(Boolean).map((text, index) => prior[index]?.text === text ? prior[index] : { id: uid(), text, completed: false }); setDraft({ ...draft, steps }); }} placeholder="Un paso por línea" /></label>
          <p className="form-note">El aviso queda guardado. Las alarmas fiables con la app cerrada y sin internet en iPhone requieren la futura versión nativa.</p>
        </> : null}
        {draft.type !== "taskList" ? <label>Etiquetas<input value={draft.tags.join(", ")} onChange={(event) => setDraft({ ...draft, tags: event.target.value.split(",").map((value) => value.trim().replace(/^#/, "")).filter(Boolean) })} placeholder="casa, trabajo, ideas" /></label> : null}
        <div className="modal-actions">{active.some((item) => item.id === draft.id) ? <button type="button" className="delete-button" onClick={() => { void persist({ ...draft, deleted: true }); setDraft(null); }}>Mover a papelera</button> : <span>Se guarda primero en este dispositivo</span>}<button type="button" className="secondary" onClick={() => setDraft(null)}>Cancelar</button><button type="submit" className="primary">Guardar</button></div>
      </form>
    </div> : null}
    {settings ? <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettings(false); }}><section className="modal settings-modal"><div className="modal-head"><div><p className="eyebrow">SINCRONIZACIÓN LOCAL</p><h2>Conecta con tu PC</h2></div><button className="x" onClick={() => setSettings(false)}>×</button></div><p>Inicia el servidor en tu PC y pega aquí el código que aparece en la consola. La sincronización funciona en la misma Wi‑Fi.</p><label>Código del servidor<input value={tokenDraft} onChange={(event) => setTokenDraft(event.target.value)} placeholder="Pega el código de sincronización" autoComplete="off" /></label><div className="info-box"><strong>Uso sin conexión</strong><span>{offlineReady
      ? "La app está lista para volver a abrirse sin red en este dispositivo."
      : !window.isSecureContext
        ? "Abre Quipu por HTTPS para poder instalarlo y volver a abrirlo sin red."
        : offlineFailed ? "La descarga para uso sin red falló. Vuelve a abrir la app con conexión."
          : "Preparando la app para abrirla sin red…"}</span><span>Los cambios se guardan aquí y se envían al PC cuando vuelvan a conectarse.</span>{storageKept === false && !installedApp && /iPhone|iPad/.test(navigator.userAgent)
        ? <span>Agrega Quipu a la pantalla de inicio (Compartir → Agregar a inicio) para que el iPhone no borre los datos guardados si pasas días sin abrirla.</span> : null}</div><SettingsExtras canSync={canSync} onRestored={() => { void reload(); if (canSync && getSyncToken()) void doSync(); }} /><div className="modal-actions"><button className="secondary" onClick={() => setSettings(false)}>Cerrar</button><button className="primary" disabled={!canSync} onClick={saveSettings}>Guardar código</button></div></section></div> : null}
  </div>;
}
function Empty({ title, body }: { title: string; body: string }) { return <div className="empty"><span>◷</span><strong>{title}</strong><p>{body}</p></div>; }
export default App;

// Una ruta de carpeta como "Proyectos / SNES Manager" se parte en sus niveles (sin espacios sobrantes).
function folderParts(path: string) {
  const parts = path.split("/").map((part) => part.trim()).filter(Boolean);
  return parts.length ? parts : ["Personal"];
}
function compareFolders(a: string, b: string) {
  const x = folderParts(a), y = folderParts(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const order = x[i].localeCompare(y[i], "es-CO");
    if (order) return order;
  }
  return x.length - y.length;
}
