import { useEffect, useRef, useState } from "react";
import { maxVoiceBytes, maxVoiceDuration, requestTranscription, saveCorrectedSegments, supportedVoiceTypes, type Recording, type VoiceClip } from "./voiceStorage";
import { voiceSuggestions, type VoiceSuggestion } from "./voiceSuggestions";
import "./voiceNotes.css";

const formatDate = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function clock(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

type FolderProps = { folder?: string; folders?: string[]; onFolder?: (name: string) => void };

// Botón de carpeta junto a «Grabar audio» (nota App RegistrosYnotaS, 2026-11-24): lista sugerida
// (las carpetas más usadas primero) y al final «Nueva carpeta».
function FolderPicker({ folder, folders = [], onFolder }: Required<Pick<FolderProps, "onFolder">> & FolderProps) {
  const [open, setOpen] = useState(false);
  const current = folder || "Personal";
  const list = [current, ...folders.filter((name) => name !== current)];
  const create = () => {
    const name = window.prompt("Nombre de la nueva carpeta")?.trim();
    if (name) onFolder(name);
    setOpen(false);
  };
  return <div className="voice-folder">
    <button type="button" className="secondary" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}
      title="Carpeta donde se guarda la nota">📁 {current}</button>
    {open && <ul className="voice-folder-list" role="listbox" aria-label="Carpeta de la nota">
      {list.map((name) => <li key={name}><button type="button" role="option" aria-selected={name === current}
        onClick={() => { onFolder(name); setOpen(false); }}>{name === current ? "✓ " : ""}{name}</button></li>)}
      <li><button type="button" className="voice-folder-new" onClick={create}>＋ Nueva carpeta</button></li>
    </ul>}
  </div>;
}

export function VoiceRecorder({ onClose, onSave, folder, folders, onFolder }: { onClose: () => void; onSave: (recording: Recording) => Promise<void> } & FolderProps) {
  const [stage, setStage] = useState<"idle" | "permission" | "recording" | "preview" | "saving">("idle");
  const [audio, setAudio] = useState<Blob | null>(null);
  const [url, setUrl] = useState("");
  const [duration, setDuration] = useState(0);
  const [transcribe, setTranscribe] = useState(false);
  const [error, setError] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const started = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
    };
  }, []);

  useEffect(() => {
    if (!audio) { setUrl(""); return; }
    const nextUrl = URL.createObjectURL(audio);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [audio]);

  useEffect(() => {
    if (stage !== "recording") return;
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - started.current;
      setDuration(elapsed);
      if (elapsed >= maxVoiceDuration && recorder.current?.state === "recording") recorder.current.stop();
    }, 250);
    return () => window.clearInterval(timer);
  }, [stage]);

  // Keeps the iPhone screen on while recording: when the screen locks, the microphone stops.
  useEffect(() => {
    if (stage !== "recording") return;
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (!wakeLock) return;
    let lock: { release: () => Promise<void> } | undefined;
    let active = true;
    const hold = async () => {
      if (!active || document.visibilityState !== "visible") return;
      try {
        const next = await wakeLock.request("screen");
        if (active) lock = next; else void next.release();
      } catch { /* not allowed right now: the recording still works while the screen is on */ }
    };
    void hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release().catch(() => {});
    };
  }, [stage]);

  useEffect(() => {
    if (stage !== "recording" && stage !== "preview" && stage !== "saving") return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [stage]);

  async function start() {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Abre Quipu en su dirección HTTPS para usar el micrófono.");
      return;
    }
    setStage("permission");
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) { input.getTracks().forEach((track) => track.stop()); return; }
      stream.current = input;
      const mimeType = supportedVoiceTypes.find((type) => MediaRecorder.isTypeSupported(type));
      const active = new MediaRecorder(input, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
      const pieces: Blob[] = [];
      let bytes = 0;
      active.ondataavailable = (event) => {
        if (event.data.size > 0) { pieces.push(event.data); bytes += event.data.size; }
        if (bytes >= maxVoiceBytes - 128 * 1024 && active.state === "recording") active.stop();
      };
      active.onstop = () => {
        if (stream.current === input) {
          input.getTracks().forEach((track) => track.stop());
          stream.current = null;
        }
        if (!mounted.current) return;
        const recorded = new Blob(pieces, { type: pieces[0]?.type || active.mimeType || mimeType });
        if (recorded.size === 0 || recorded.size > maxVoiceBytes) {
          setError("No se pudo conservar esta grabación. Intenta grabar de nuevo.");
          setStage("idle");
          return;
        }
        setDuration(Math.max(1, Math.min(maxVoiceDuration, Date.now() - started.current)));
        setAudio(recorded);
        setStage("preview");
      };
      active.onerror = () => {
        if (mounted.current) setError("El navegador interrumpió la grabación.");
      };
      recorder.current = active;
      started.current = Date.now();
      active.start(1000);
      setStage("recording");
    } catch {
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
      if (mounted.current) {
        setStage("idle");
        setError("No se pudo abrir el micrófono. Revisa el permiso de Quipu.");
      }
    }
  }

  async function save() {
    if (!audio) return;
    setError("");
    setStage("saving");
    try {
      await onSave({ audio, durationMs: duration, transcribe });
      onClose();
    } catch {
      setStage("preview");
      setError("No se pudo guardar el audio. La grabación sigue aquí para que vuelvas a intentarlo.");
    }
  }

  return <div className="overlay">
    <section className="modal voice-modal" role="dialog" aria-modal="true" aria-labelledby="voice-title">
      <div className="modal-head"><h2 id="voice-title">Nota de voz</h2>
        {stage !== "recording" && stage !== "saving" && <button type="button" className="x" aria-label="Cerrar grabadora" onClick={() => {
          if (!audio || window.confirm("¿Descartar esta grabación?")) onClose();
        }}>×</button>}
      </div>
      <div className="voice-capture">
        {stage === "idle" && <div className="voice-start-row"><button type="button" className="primary" onClick={() => void start()}>Grabar audio</button>
          {onFolder && <FolderPicker folder={folder} folders={folders} onFolder={onFolder} />}</div>}
        {stage === "permission" && <p role="status">Esperando permiso del micrófono…</p>}
        {stage === "recording" && <>
          <p className="voice-recording" role="status"><i aria-hidden="true" /> Grabando <strong>{clock(duration)}</strong></p>
          <p className="voice-hint">La pantalla se queda encendida mientras grabas. Si bloqueas el iPhone o cambias de app, la grabación se detiene y te queda lo grabado hasta ese momento.</p>
          <button type="button" className="primary" onClick={() => {
            if (recorder.current?.state === "recording") recorder.current.stop();
          }}>Detener grabación</button>
        </>}
        {(stage === "preview" || stage === "saving") && <>
          {url && <audio src={url} controls preload="metadata" />}
          <label className="voice-transcribe-option"><input type="checkbox" checked={transcribe} disabled={stage === "saving"}
            onChange={(event) => setTranscribe(event.target.checked)} /> Transcribir al conectar con el PC</label>
          {onFolder && stage === "preview" && <FolderPicker folder={folder} folders={folders} onFolder={onFolder} />}
          <button type="button" className="primary" disabled={stage === "saving"} onClick={() => void save()}>
            {stage === "saving" ? "Guardando…" : "Guardar grabación"}
          </button>
        </>}
        {error && <p className="note-action-error" role="alert">{error}</p>}
      </div>
    </section>
  </div>;
}

type ClipProps = {
  clip: VoiceClip;
  included: boolean;
  createdSuggestions: Set<string>;
  onInclude: () => Promise<void>;
  onSuggestion: (suggestion: VoiceSuggestion) => void;
};

function ClipCard({ clip, included, createdSuggestions, onInclude, onSuggestion }: ClipProps) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string[] | null>(null);
  const [learned, setLearned] = useState("");
  const [showText, setShowText] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (!clip.audio) return;
    const address = URL.createObjectURL(clip.audio);
    setUrl(address);
    return () => URL.revokeObjectURL(address);
  }, [clip.audio]);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch { setError("No se pudo guardar el cambio. Vuelve a intentarlo."); }
    finally { setBusy(false); }
  }

  const pending = Boolean(clip.transcriptionRequest) || clip.status === "queued" || clip.status === "processing";
  const suggestions = voiceSuggestions(clip).filter((item) => !createdSuggestions.has(item.id));
  return <article className="voice-card">
    <div className="voice-card-head">
      <strong>{formatDate.format(new Date(clip.createdAt))}</strong><span>{clock(clip.durationMs)}</span>
    </div>
    {url && <audio ref={audio} src={url} controls preload="metadata" />}
    {pending && <p role="status">{
      clip.status === "processing" ? "Transcribiendo en el PC…" :
        clip.transcriptionRequest ? "Transcripción pendiente de enviar al PC." : "Transcripción en cola en el PC."
    }</p>}
    {!pending && clip.status !== "ready" && <button type="button" className="secondary" disabled={busy}
      onClick={() => void act(() => requestTranscription(clip))}>{clip.status === "error" ? "Reintentar transcripción" : "Transcribir"}</button>}
    {clip.status === "error" && !pending && <p className="note-action-error">El PC no pudo transcribir la grabación.</p>}
    {clip.status === "ready" && !clip.segments.length && <p>La grabación no contiene palabras reconocibles.</p>}
    {clip.segments.length > 0 && <details className="voice-transcript" open={showText || Boolean(editing)} onToggle={(event) => setShowText(event.currentTarget.open)}>
      <summary>Transcripción</summary>
      {editing ? <div className="voice-correct">
        <p>Corrige las palabras mal escritas. Quipu aprende de cada cambio y lo aplicará en las próximas grabaciones.</p>
        {editing.map((text, index) => <label key={index}><span>{clock(clip.segments[index].startMs)}</span>
          <textarea value={text} rows={Math.max(2, Math.ceil(text.length / 38))} onChange={(event) => setEditing(editing.map((value, i) => i === index ? event.target.value : value))} />
        </label>)}
        <div className="voice-correct-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => setEditing(null)}>Cancelar</button>
          <button type="button" className="primary" disabled={busy} onClick={() => void act(async () => {
            const pairs = await saveCorrectedSegments(clip, editing);
            setEditing(null);
            setLearned(pairs.length ? "Aprendido: " + pairs.map((pair) => "“" + pair.wrong + "” → “" + pair.right + "”").join(", ") : "Corrección guardada.");
          })}>Guardar corrección</button>
        </div>
      </div> : <><ul aria-label="Fragmentos de la grabación">{clip.segments.map((segment, index) => <li key={index}>
        <button type="button" className="voice-segment" disabled={!url} onClick={() => {
          const player = audio.current;
          if (!player) return;
          player.currentTime = Math.max(0, segment.startMs / 1000);
          void player.play().catch(() => {});
        }}><span>{clock(segment.startMs)}</span>{segment.text}</button>
      </li>)}</ul>
      <div className="voice-transcript-actions">
      <button type="button" className="secondary" disabled={busy} onClick={() => { setLearned(""); setEditing(clip.segments.map((segment) => segment.text)); }}>Corregir texto</button>
      <button type="button" className="secondary" disabled={busy || included} onClick={() => void act(onInclude)}>
        {included ? "Texto añadido a la nota" : "Añadir texto editable a la nota"}
      </button>
      </div>
      {learned && <p className="voice-learned" role="status">{learned}</p>}
      {suggestions.length > 0 && <div className="voice-suggestions">
        <strong>Sugerencias</strong>
        {suggestions.map((item) => <button type="button" className="secondary" key={item.id} onClick={() => onSuggestion(item)}>
          {item.type === "event" ? "Calendario" : "To Do"} · {item.title}
        </button>)}
      </div>}
      </>}
    </details>}
    {error && <p className="note-action-error" role="alert">{error}</p>}
  </article>;
}

export function VoiceNotes({ clips, included, createdSuggestions, onRecord, onInclude, onSuggestion }: {
  clips: VoiceClip[];
  included: string[];
  createdSuggestions: Set<string>;
  onRecord: () => void;
  onInclude: (clip: VoiceClip) => Promise<void>;
  onSuggestion: (clip: VoiceClip, suggestion: VoiceSuggestion) => void;
}) {
  return <section className="voice-notes" aria-label="Grabaciones de voz">
    <div className="voice-notes-head">{clips.length > 0 && <h2>Grabaciones</h2>}
      <button type="button" className="secondary" onClick={onRecord}>＋ Grabar audio</button>
    </div>
    {[...clips].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((clip) => <ClipCard key={clip.id}
      clip={clip} included={included.includes(clip.id)} createdSuggestions={createdSuggestions}
      onInclude={() => onInclude(clip)} onSuggestion={(suggestion) => onSuggestion(clip, suggestion)} />)}
  </section>;
}