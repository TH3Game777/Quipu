
import { memo, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Extension, isNodeEmpty, type Editor } from "@tiptap/core";
import { Fragment, type Node as ProseNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { Highlight } from "@tiptap/extension-highlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { noteDocument, noteLink, type NoteRichText } from "./noteDocument";
import "./richNotes.css";

const NotePlaceholder = Extension.create({
  name: "notePlaceholder",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          attributes: (state) => ({ "data-empty": String(isNodeEmpty(state.doc)) }),
        },
      }),
    ];
  },
});

export const noteExtensions = [
  NotePlaceholder,
  StarterKit.configure({
    heading: { levels: [2, 3, 4] },
    link: {
      openOnClick: false,
      defaultProtocol: "https",
      isAllowedUri: (url, context) => context.defaultValidate(url) && Boolean(noteLink(url)),
    },
  }),
  Highlight.configure({ multicolor: true }),
  TaskList,
  TaskItem.configure({ nested: true, a11y: { checkboxLabel: () => "Marcar tarea de la nota" } }),
  TableKit.configure({ table: { resizable: false } }),
  Details.configure({
    renderToggleButton: ({ element, isOpen }) => {
      element.setAttribute("aria-label", isOpen ? "Contraer sección" : "Expandir sección");
      element.setAttribute("aria-expanded", String(isOpen));
    },
  }),
  DetailsSummary,
  DetailsContent,
];

const saveDelay = 800;

type Props = {
  body: string;
  rich?: NoteRichText;
  compact?: boolean;
  onChange: (content: NoteRichText) => void | Promise<void>;
  onCreateTask?: (text: string) => void;
  onRecord?: () => void;
  onNewNote?: () => void;
};

const phoneQuery = "(max-width: 760px)";
const isPhone = () => typeof window !== "undefined" && window.matchMedia(phoneQuery).matches;
const barHeight = 56;

// Room the editor keeps free under the cursor on the phone: the bar above the keyboard, or the Aa panel that replaces it.
// ProseMirror measures against visualViewport.height, so this reads live values on every scroll.
const bottomRoom = { sheet: 0 };
const scrollRoom = {
  top: 16, left: 0, right: 0,
  get bottom() {
    if (!isPhone()) return 16;
    const offsetTop = window.visualViewport?.offsetTop ?? 0;
    return Math.max(16, (bottomRoom.sheet || barHeight) + 16 - offsetTop);
  },
};

export const RichNoteEditor = memo(function RichNoteEditor({ body, rich, compact, onChange, onCreateTask, onRecord, onNewNote }: Props) {
  const pending = useRef(0);
  const [blurCount, setBlurCount] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const lastKeyboard = useRef(0);
  const [savingRevision, setSavingRevision] = useState(0);
  const lastChange = useRef(0);
  // Typing is saved after a short pause instead of on every key, which keeps long notes smooth on the iPhone.
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const flushRef = useRef<() => void>(() => {});

  const publish = (current: Editor) => {
    const revision = ++lastChange.current;
    const content = { document: current.getJSON(), text: current.getText({ blockSeparator: "\n" }) };
    pending.current++;
    void Promise.resolve().then(() => onChange(content)).then(() => {
      if (revision === lastChange.current) setSaveFailed(false);
    }, () => {
      if (revision === lastChange.current) setSaveFailed(true);
    }).finally(() => {
      pending.current--;
      if (!pending.current) setSavingRevision(revision);
    });
  };

  // Saves right away when leaving the note, switching apps or closing the page.
  // Declared before useEditor so it runs before the editor is destroyed.
  useEffect(() => {
    const flushWhenHidden = () => { if (document.visibilityState === "hidden") flushRef.current(); };
    const flush = () => flushRef.current();
    document.addEventListener("visibilitychange", flushWhenHidden);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flushWhenHidden);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  // On the iPhone the toolbar sits just above the keyboard. Safari shrinks window.innerHeight when the keyboard
  // opens, so the covered part is measured against the page's own height (documentElement.clientHeight), and
  // measured again on every frame while the keyboard slides in or out.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || compact) return;
    const root = document.documentElement;
    let frame = 0;
    let until = 0;
    const place = () => {
      const covered = Math.max(0, Math.round(root.clientHeight - viewport.offsetTop - viewport.height));
      root.style.setProperty("--keyboard-offset", covered + "px");
      if (covered > 120) lastKeyboard.current = covered;
      setKeyboardOpen(covered > 120);
    };
    const follow = () => {
      until = performance.now() + 900;
      cancelAnimationFrame(frame);
      const tick = () => { place(); if (performance.now() < until) frame = requestAnimationFrame(tick); };
      tick();
    };
    place();
    viewport.addEventListener("resize", place);
    viewport.addEventListener("scroll", place);
    window.addEventListener("focusin", follow);
    window.addEventListener("focusout", follow);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", place);
      viewport.removeEventListener("scroll", place);
      window.removeEventListener("focusin", follow);
      window.removeEventListener("focusout", follow);
      root.style.removeProperty("--keyboard-offset");
      root.style.removeProperty("--format-sheet-height");
      bottomRoom.sheet = 0;
    };
  }, [compact]);

  const editor = useEditor({
    extensions: noteExtensions,
    content: noteDocument(body, rich),
    immediatelyRender: false,
    editorProps: {
      attributes: { role: "textbox", "aria-multiline": "true", "aria-label": "Contenido de la nota" },
      scrollMargin: scrollRoom,
      scrollThreshold: scrollRoom,
    },
    onBlur: () => { flushRef.current(); setBlurCount((count) => count + 1); },
    onUpdate: () => {
      dirty.current = true;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => flushRef.current(), saveDelay);
    },
  });

  useLayoutEffect(() => {
    flushRef.current = () => {
      window.clearTimeout(timer.current);
      if (!editor || !dirty.current) return;
      dirty.current = false;
      publish(editor);
    };
  });


  useEffect(() => {
    if (!editor || editor.isFocused || pending.current || dirty.current || saveFailed) return;
    const document = noteDocument(body, rich);
    if (JSON.stringify(document) === JSON.stringify(editor.getJSON())) return;
    try {
      editor.chain().setMeta("addToHistory", false).setContent(document, { emitUpdate: false, errorOnInvalidContent: true }).run();
    } catch {
      editor.chain().setMeta("addToHistory", false).setContent(noteDocument(body), { emitUpdate: false }).run();
    }
  }, [editor, body, rich, blurCount, savingRevision, saveFailed]);

  return <div className={(compact ? "rich-note rich-note-compact" : "rich-note") + (formatOpen ? " rich-note-format-open" : "") + (keyboardOpen ? " rich-note-keyboard" : "")}>
    {editor && <NoteToolbar editor={editor} compact={compact} lastKeyboard={lastKeyboard} onCreateTask={onCreateTask}
      onRecord={onRecord} onNewNote={onNewNote} onSheet={setFormatOpen} />}
    <div className="rich-note-surface">
      <EditorContent editor={editor} />
    </div>
    {saveFailed && <div className="note-action-error" role="alert">
      No se pudo guardar la nota. {editor && <button type="button" onClick={() => publish(editor)}>Reintentar</button>}
    </div>}
  </div>;
});

function FormatButton({ label, active, disabled, action, children }: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  action: () => void;
  children: ReactNode;
}) {
  return <button type="button" aria-label={label} title={label} aria-pressed={active} disabled={disabled}
    onMouseDown={(event) => event.preventDefault()} onClick={action}>{children}</button>;
}

const highlightColors = [
  { name: "Amarillo", color: "#f3cf83" },
  { name: "Menta", color: "#7fe7c9" },
  { name: "Azul", color: "#8fd3ff" },
  { name: "Rosa", color: "#ff9fcf" },
  { name: "Morado", color: "#c9a7ff" },
  { name: "Naranja", color: "#ffc08a" },
];

const dateStamp = new Intl.DateTimeFormat("es", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });

// Moves ticked items to the end of each checklist, like "Ordenar marcados al final" in Apple Notes.
function sortCheckedToBottom(editor: Editor) {
  const { state } = editor;
  const lists: { pos: number; node: ProseNode }[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name !== "taskList") return true;
    lists.push({ pos, node });
    return false;
  });
  const tr = state.tr;
  for (const { pos, node } of lists.reverse()) {
    const items: ProseNode[] = [];
    node.forEach((child) => items.push(child));
    const sorted = [...items.filter((item) => !item.attrs.checked), ...items.filter((item) => item.attrs.checked)];
    if (sorted.every((item, index) => item === items[index])) continue;
    tr.replaceWith(pos + 1, pos + node.nodeSize - 1, Fragment.from(sorted));
  }
  if (tr.docChanged) editor.view.dispatch(tr);
}

function uncheckAll(editor: Editor) {
  const { state } = editor;
  const tr = state.tr;
  state.doc.descendants((node, pos) => {
    if (node.type.name === "taskItem" && node.attrs.checked) tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: false });
  });
  if (tr.docChanged) editor.view.dispatch(tr);
}

function hasChecklist(editor: Editor) {
  let found = false;
  editor.state.doc.descendants((node) => {
    if (found) return false;
    if (node.type.name === "taskList") found = true;
    return !found;
  });
  return found;
}

function NoteToolbar({ editor, compact, lastKeyboard, onCreateTask, onRecord, onNewNote, onSheet }: {
  editor: Editor;
  compact?: boolean;
  lastKeyboard: { current: number };
  onCreateTask?: (text: string) => void;
  onRecord?: () => void;
  onNewNote?: () => void;
  onSheet: (open: boolean) => void;
}) {
  const [showMore, setShowMoreState] = useState(false);
  // On the phone the Aa panel takes the keyboard's place, as in Apple Notes: the keyboard goes away, the panel gets
  // its height, and formats apply to the kept selection without bringing the keyboard back.
  const sheetMode = showMore && !compact && isPhone();
  const setShowMore = (open: boolean) => {
    const phone = !compact && isPhone();
    setShowMoreState(open);
    onSheet(open);
    if (!phone) {
      if (open) window.setTimeout(() => editor.commands.scrollIntoView(), 60);
      return;
    }
    const root = document.documentElement;
    if (open) {
      const height = Math.round(Math.min(Math.max(lastKeyboard.current || 0, 320), window.innerHeight * 0.62));
      root.style.setProperty("--format-sheet-height", height + "px");
      bottomRoom.sheet = height;
      editor.view.dom.blur();
      // Keeps the line being edited visible above the panel, once the keyboard has gone.
      window.setTimeout(() => editor.commands.scrollIntoView(), 60);
      window.setTimeout(() => editor.commands.scrollIntoView(), 450);
    } else {
      root.style.removeProperty("--format-sheet-height");
      bottomRoom.sheet = 0;
    }
  };
  const [link, setLink] = useState<{ value: string; from: number; to: number } | null>(null);
  const [invalidLink, setInvalidLink] = useState(false);
  const state = useEditorState({
    editor,
    selector: ({ editor: view }) => ({
      title: view.isActive("heading", { level: 2 }),
      heading: view.isActive("heading", { level: 3 }),
      subhead: view.isActive("heading", { level: 4 }),
      mono: view.isActive("codeBlock"),
      bold: view.isActive("bold"),
      italic: view.isActive("italic"),
      underline: view.isActive("underline"),
      strike: view.isActive("strike"),
      highlight: view.isActive("highlight") ? (view.getAttributes("highlight").color as string | undefined) ?? highlightColors[0].color : "",
      bullet: view.isActive("bulletList"),
      numbered: view.isActive("orderedList"),
      quote: view.isActive("blockquote"),
      checklist: view.isActive("taskList"),
      indent: view.can().sinkListItem("listItem") || view.can().sinkListItem("taskItem"),
      outdent: view.can().liftListItem("listItem") || view.can().liftListItem("taskItem"),
      table: view.isActive("table"),
      details: view.isActive("details"),
      hasLink: view.isActive("link"),
      hasChecklist: hasChecklist(view),
      undo: view.can().undo(),
      redo: view.can().redo(),
      focused: view.isFocused,
      line: currentLine(view),
    }),
  });

  // Tapping the note while the Aa panel is open brings the keyboard back, so the panel steps aside.
  useEffect(() => {
    if (state.focused && sheetMode) setShowMore(false);
  });

  function currentLine(view: Editor) {
    const { from, to, empty, $from } = view.state.selection;
    return (empty ? $from.parent.textContent : view.state.doc.textBetween(from, to, " ")).trim();
  }

  function openLink() {
    editor.commands.extendMarkRange("link");
    const { from, to } = editor.state.selection;
    setInvalidLink(false);
    setLink({ from, to, value: editor.getAttributes("link").href ?? "" });
  }

  function applyLink(event: FormEvent) {
    event.preventDefault();
    if (!link) return;
    const url = noteLink(link.value);
    if (!url && link.value.trim()) { setInvalidLink(true); return; }
    const chain = editor.chain().focus().setTextSelection({ from: link.from, to: link.to });
    if (!url) chain.unsetLink().run();
    else if (link.from === link.to) {
      chain.insertContent([{ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }]).run();
    } else chain.setLink({ href: url }).run();
    setLink(null);
  }

  const run = () => sheetMode ? editor.chain() : editor.chain().focus();
  const paragraphStyle = (level?: 2 | 3 | 4) => {
    if (!level) run().setParagraph().run();
    else run().setHeading({ level }).run();
  };
  const indent = () => { if (!run().sinkListItem("listItem").run()) run().sinkListItem("taskItem").run(); };
  const outdent = () => { if (!run().liftListItem("listItem").run()) run().liftListItem("taskItem").run(); };
  const close = () => setShowMore(false);
  // Closing the panel with ✕ brings the keyboard back on the same line, like Apple Notes.
  const closeToKeyboard = () => { const wasSheet = sheetMode; close(); if (wasSheet) editor.commands.focus(); };
  const body = !state.title && !state.heading && !state.subhead && !state.mono;

  return <>
    <div className={"note-toolbar" + (!state.focused && !showMore && !link ? " note-toolbar-idle" : "")} role="group" aria-label="Formato de la nota">
      <FormatButton label="Herramientas de texto" active={showMore} action={() => setShowMore(!showMore)}><span className="note-tool-aa">Aa</span></FormatButton>
      <span className="note-tool-desk"><FormatButton label="Negrita" active={state.bold} action={() => run().toggleBold().run()}><b>N</b></FormatButton></span>
      <span className="note-tool-desk"><FormatButton label="Cursiva" active={state.italic} action={() => run().toggleItalic().run()}><em>C</em></FormatButton></span>
      <span className="note-tool-desk"><FormatButton label="Subrayar" active={state.underline} action={() => run().toggleUnderline().run()}><u>S</u></FormatButton></span>
      <span className="note-tool-desk"><FormatButton label="Lista con viñetas" active={state.bullet} action={() => run().toggleBulletList().run()}>• Lista</FormatButton></span>
      <FormatButton label="Lista con casillas" active={state.checklist} action={() => run().toggleTaskList().run()}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></svg>
      </FormatButton>
      <FormatButton label="Insertar tabla" disabled={state.table} action={() => run().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 4v16" /></svg>
      </FormatButton>
      <FormatButton label="Enlace" active={state.hasLink} action={openLink}>
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
      </FormatButton>
      {onCreateTask && <FormatButton label="Convertir la línea en recordatorio, To Do o evento" disabled={!state.line} action={() => onCreateTask(currentLine(editor))}>＋ Recordar</FormatButton>}
      <span className="note-tool-phone"><FormatButton label="Ocultar teclado" disabled={!state.focused && !showMore} action={() => { close(); editor.commands.blur(); (document.activeElement as HTMLElement | null)?.blur(); }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="11" rx="2" /><path d="M7 8h1M11 8h2M16 8h1M8 11h8M9 18l3 3 3-3" /></svg>
      </FormatButton></span>
    </div>
    {!compact && !state.focused && !showMore && !link && <div className="note-float" role="group" aria-label="Herramientas de la nota">
      <div className="note-float-pill">
        <FormatButton label="Lista con casillas" active={state.checklist} action={() => editor.chain().focus().toggleTaskList().run()}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="6" cy="7" r="2.4" /><path d="m4.9 7 .9.9 1.5-1.7" /><circle cx="6" cy="17" r="2.4" /><path d="M11 7h9M11 17h9" /></svg>
        </FormatButton>
        <FormatButton label="Herramientas de texto" action={() => setShowMore(true)}><span className="note-tool-aa">Aa</span></FormatButton>
        {onRecord && <FormatButton label="Grabar audio" action={onRecord}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
        </FormatButton>}
      </div>
      {onNewNote && <FormatButton label="Nota nueva" action={onNewNote}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" /><path d="M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8l-3.6.8.8-3.6z" /></svg>
      </FormatButton>}
    </div>}
    {showMore && <section className="note-format-sheet" aria-label="Herramientas de texto">
      <div className="note-format-head"><strong>Formato</strong>
        <button type="button" aria-label="Cerrar formato" onMouseDown={(event) => event.preventDefault()} onClick={closeToKeyboard}>×</button></div>
      <div className="note-format-styles" role="group" aria-label="Estilo de párrafo">
        <FormatButton label="Título" active={state.title} action={() => paragraphStyle(2)}><span className="note-style-title">Título</span></FormatButton>
        <FormatButton label="Encabezado" active={state.heading} action={() => paragraphStyle(3)}><span className="note-style-head">Encabezado</span></FormatButton>
        <FormatButton label="Subtítulo" active={state.subhead} action={() => paragraphStyle(4)}><span className="note-style-sub">Subtítulo</span></FormatButton>
        <FormatButton label="Cuerpo" active={body} action={() => paragraphStyle()}>Cuerpo</FormatButton>
        <FormatButton label="Monoespaciado" active={state.mono} action={() => run().toggleCodeBlock().run()}><span className="note-style-mono">Monoespaciado</span></FormatButton>
      </div>
      <div className="note-format-line">
        <div className="note-segment" role="group" aria-label="Estilo de letra">
          <FormatButton label="Negrita" active={state.bold} action={() => run().toggleBold().run()}><b>N</b></FormatButton>
          <FormatButton label="Cursiva" active={state.italic} action={() => run().toggleItalic().run()}><em>C</em></FormatButton>
          <FormatButton label="Subrayar" active={state.underline} action={() => run().toggleUnderline().run()}><u>S</u></FormatButton>
          <FormatButton label="Tachar" active={state.strike} action={() => run().toggleStrike().run()}><s>T</s></FormatButton>
        </div>
        <div className="note-segment note-segment-small" role="group" aria-label="Deshacer">
          <FormatButton label="Deshacer" disabled={!state.undo} action={() => run().undo().run()}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg></FormatButton>
          <FormatButton label="Rehacer" disabled={!state.redo} action={() => run().redo().run()}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg></FormatButton>
        </div>
      </div>
      <div className="note-format-line">
        <div className="note-segment" role="group" aria-label="Listas">
          <FormatButton label="Lista con viñetas" active={state.bullet} action={() => run().toggleBulletList().run()}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="5" cy="7" r="1" /><circle cx="5" cy="12" r="1" /><circle cx="5" cy="17" r="1" /><path d="M9 7h11M9 12h11M9 17h11" /></svg></FormatButton>
          <FormatButton label="Lista numerada" active={state.numbered} action={() => run().toggleOrderedList().run()}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 5h1v4M4 9h2M4 14h2l-2 3h2M9 7h11M9 12h11M9 17h11" /></svg></FormatButton>
          <FormatButton label="Cita" active={state.quote} action={() => run().toggleBlockquote().run()}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 5v14M10 7h10M10 12h10M10 17h7" /></svg></FormatButton>
        </div>
        <div className="note-segment note-segment-small" role="group" aria-label="Sangría">
          <FormatButton label="Quitar sangría" disabled={!state.outdent} action={outdent}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 5h16M11 10h9M11 14h9M4 19h16M8 9l-3 3 3 3" /></svg></FormatButton>
          <FormatButton label="Aumentar sangría" disabled={!state.indent} action={indent}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 5h16M11 10h9M11 14h9M4 19h16M5 9l3 3-3 3" /></svg></FormatButton>
        </div>
      </div>
      <div className="note-colors" role="group" aria-label="Resaltar">
        <span>Resaltar</span>
        {highlightColors.map(({ name, color }) => <FormatButton key={color} label={"Resaltar en " + name.toLowerCase()} active={state.highlight === color}
          action={() => state.highlight === color ? run().unsetHighlight().run() : run().setHighlight({ color }).run()}>
          <span className="note-color-dot" style={{ background: color }} /></FormatButton>)}
        <FormatButton label="Quitar resaltado" disabled={!state.highlight} action={() => run().unsetHighlight().run()}><span className="note-color-dot note-color-none" /></FormatButton>
      </div>
      <div className="note-format-row note-format-grid" role="group" aria-label="Insertar">
        <FormatButton label="Línea divisoria" action={() => run().setHorizontalRule().run()}>Separador</FormatButton>
        <FormatButton label={state.details ? "Quitar sección plegable" : "Crear sección plegable"} active={state.details}
          action={() => state.details ? run().unsetDetails().run() : run().setDetails().run()}>
          {state.details ? "Quitar plegable" : "Plegable"}
        </FormatButton>
        <FormatButton label="Insertar fecha y hora" action={() => run().insertContent(dateStamp.format(new Date()) + " ").run()}>Fecha</FormatButton>
        <FormatButton label="Insertar tabla" disabled={state.table} action={() => run().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()}>Tabla</FormatButton>
      </div>
      {state.hasChecklist && <div className="note-format-row" role="group" aria-label="Casillas">
        <FormatButton label="Mover marcados al final" action={() => sortCheckedToBottom(editor)}>Marcados al final</FormatButton>
        <FormatButton label="Desmarcar todas las casillas" action={() => uncheckAll(editor)}>Desmarcar todo</FormatButton>
      </div>}
      {state.table && <div className="note-format-row note-format-grid" role="group" aria-label="Tabla">
        <FormatButton label="Añadir fila" action={() => run().addRowAfter().run()}>＋ Fila</FormatButton>
        <FormatButton label="Añadir columna" action={() => run().addColumnAfter().run()}>＋ Columna</FormatButton>
        <FormatButton label="Quitar fila" action={() => run().deleteRow().run()}>− Fila</FormatButton>
        <FormatButton label="Quitar columna" action={() => run().deleteColumn().run()}>− Columna</FormatButton>
        <FormatButton label="Quitar tabla" action={() => run().deleteTable().run()}>Quitar tabla</FormatButton>
      </div>}
    </section>}
    {link && <div className="note-link-form" role="group" aria-label="Editar enlace">
      <input aria-label="Dirección del enlace" inputMode="url" value={link.value} placeholder="https://ejemplo.com"
        onChange={(event) => { setInvalidLink(false); setLink({ ...link, value: event.target.value }); }}
        onKeyDown={(event) => { if (event.key === "Enter") applyLink(event); if (event.key === "Escape") setLink(null); }} />
      <button type="button" className="secondary" onClick={applyLink}>Aplicar</button>
      <button type="button" className="secondary" onClick={() => {
        editor.chain().focus().setTextSelection({ from: link.from, to: link.to }).unsetLink().run();
        setLink(null);
      }}>Quitar enlace</button>
      <button type="button" className="secondary" onClick={() => setLink(null)}>Cancelar</button>
      {noteLink(link.value) && <a href={noteLink(link.value)} target="_blank" rel="noopener noreferrer">Abrir enlace</a>}
      {invalidLink && <p className="note-action-error" role="alert">Escribe una dirección web o de correo válida.</p>}
    </div>}
  </>;
}
