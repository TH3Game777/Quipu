import { useEffect, useRef, useState } from "react";
import { getSyncToken } from "./storage";
import { notificationsSupported } from "./reminderAlerts";
import { downloadBackup, restoreBackup } from "./backup";
import { loadVoiceLearning, saveVoiceLearning, type VoiceLearning } from "./voiceStorage";

// Settings for alerts, the iPhone calendar subscription and backups.
export function SettingsExtras({ canSync, onRestored }: { canSync: boolean; onRestored: () => void }) {
  const [permission, setPermission] = useState(() => notificationsSupported() ? Notification.permission : "unsupported");
  const [feedUrl, setFeedUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [backupMessage, setBackupMessage] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!canSync || !getSyncToken()) return;
    const controller = new AbortController();
    void fetch("/api/calendar-link", { headers: { "X-Sync-Token": getSyncToken() }, cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() as Promise<{ path: string }> : undefined)
      // A localhost address would not work from the iPhone, so it is only shown on other addresses.
      .then((link) => { if (link?.path && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) setFeedUrl(location.origin + link.path); })
      .catch(() => {});
    return () => controller.abort();
  }, [canSync]);

  const enableAlerts = async () => {
    if (!notificationsSupported()) return;
    setPermission(await Notification.requestPermission());
  };
  const copyFeed = async () => {
    try { await navigator.clipboard.writeText(feedUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { setCopied(false); }
  };
  const restore = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { added, total } = await restoreBackup(file);
      setBackupMessage(added ? `Se recuperaron ${added} de ${total} elementos.` : "Todos los elementos del respaldo ya estaban aquí.");
      onRestored();
    } catch (error) {
      setBackupMessage(error instanceof Error ? error.message : "No se pudo leer el respaldo.");
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  return <>
    <div className="info-box"><strong>Avisos</strong>
      <span>{permission === "granted" ? "Este dispositivo avisará a la hora de tus recordatorios, tareas y eventos mientras Quipu esté abierto."
        : permission === "denied" ? "Los avisos están bloqueados. Actívalos en los ajustes del navegador para este sitio."
        : permission === "unsupported" ? "Este navegador no permite avisos. En el iPhone, agrega Quipu a la pantalla de inicio o usa el calendario de abajo."
        : "Activa los avisos para recibir una alerta a la hora de cada recordatorio mientras Quipu esté abierto."}</span>
      {permission === "default" ? <button type="button" className="secondary" onClick={() => void enableAlerts()}>Activar avisos</button> : null}
    </div>
    <div className="info-box"><strong>Avisos en el iPhone sin red</strong>
      <span>Suscríbete a este calendario en el iPhone: Ajustes → Calendario → Cuentas → Añadir cuenta → Otra → Añadir calendario suscrito. Se actualiza en casa y avisa aunque estés fuera.</span>
      {feedUrl ? <><code className="feed-url">{feedUrl}</code>
        <button type="button" className="secondary" onClick={() => void copyFeed()}>{copied ? "Copiado" : "Copiar dirección"}</button></>
        : <span>Abre esta sección desde el iPhone, conectado al PC, para ver la dirección del calendario.</span>}
    </div>
    <div className="info-box"><strong>Respaldo</strong>
      <span>Descarga o recupera tus notas, eventos, tareas y seguimientos. Este archivo no incluye grabaciones. El respaldo SQLite del PC incluye los audios que ya se sincronizaron.</span>
      <div className="backup-actions">
        <button type="button" className="secondary" onClick={() => void downloadBackup().then((count) => setBackupMessage(`Respaldo descargado con ${count} elementos.`))}>Descargar respaldo</button>
        <button type="button" className="secondary" onClick={() => fileInput.current?.click()}>Recuperar desde archivo</button>
        <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(event) => void restore(event.target.files?.[0])} />
      </div>
      {backupMessage ? <span role="status">{backupMessage}</span> : null}
    </div>
    {canSync && getSyncToken() ? <VoiceLearningBox /> : null}
  </>;
}

const modelNames: Record<string, string> = {
  "ggml-large-v3-turbo-q5_0.bin": "grande (large-v3-turbo)", "ggml-large-v3-turbo.bin": "grande (large-v3-turbo)",
  "ggml-small-q5_1.bin": "mediano (small)", "ggml-small.bin": "mediano (small)", "ggml-base-q5_1.bin": "básico (base)",
};

// What the voice transcription has learned: words to expect and fixes taken from corrected transcripts.
function VoiceLearningBox() {
  const [state, setState] = useState<VoiceLearning | null>(null);
  const [vocabulary, setVocabulary] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    void loadVoiceLearning().then((loaded) => { setState(loaded); setVocabulary(loaded.vocabulary); }).catch(() => setMessage("El PC no respondió; abre esta sección conectado a él."));
  }, []);
  const save = async (corrections = state?.corrections ?? []) => {
    try {
      const saved = await saveVoiceLearning({ vocabulary, corrections });
      setState({ ...state, ...saved });
      setMessage("Guardado. Se usará en la próxima transcripción.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "No se pudo guardar."); }
  };
  return <div className="info-box voice-learning"><strong>Transcripción de voz</strong>
    {state?.model ? <span>Modelo en el PC: {modelNames[state.model] ?? state.model}{state.modelPresent === false ? " (falta el archivo)" : ""}.</span> : null}
    <label>Palabras que usas (nombres, lugares, marcas), separadas por comas o líneas
      <textarea rows={3} value={vocabulary} onChange={(event) => setVocabulary(event.target.value)} placeholder="Quipu, Parque Azul, Bruma" />
    </label>
    <button type="button" className="secondary" disabled={!state} onClick={() => void save()}>Guardar palabras</button>
    {state?.corrections.length ? <>
      <span>Correcciones aprendidas ({state.corrections.length}). Se aplican solas a cada transcripción nueva:</span>
      <ul className="voice-fixes">{state.corrections.map((fix) => <li key={fix.wrong}>
        <span>“{fix.wrong}” → <b>{fix.right}</b>{fix.count > 1 ? " ×" + fix.count : ""}</span>
        <button type="button" aria-label={"Olvidar " + fix.wrong} onClick={() => void save(state.corrections.filter((item) => item.wrong !== fix.wrong))}>Olvidar</button>
      </li>)}</ul>
    </> : state ? <span>Cuando corrijas una transcripción (botón “Corregir texto”), Quipu aprenderá las palabras que cambies.</span> : null}
    {message ? <span role="status">{message}</span> : null}
  </div>;
}
