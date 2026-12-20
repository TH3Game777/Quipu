import { getSyncToken } from "./storage";

export const maxVoiceBytes = 16 * 1024 * 1024;
export const maxVoiceDuration = 15 * 60 * 1000;
export const supportedVoiceTypes = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg", "audio/wav"];
export type VoiceSegment = { startMs: number; endMs: number; text: string };
export type VoiceInfo = {
  id: string;
  noteId: string;
  createdAt: string;
  durationMs: number;
  mime: string;
  status: "recorded" | "queued" | "processing" | "ready" | "error";
  segments: VoiceSegment[];
};
export type VoiceClip = VoiceInfo & { audio?: Blob; uploaded: boolean; transcriptionRequest?: string };
export type Recording = { audio: Blob; durationMs: number; transcribe: boolean };

let dbPromise: Promise<IDBDatabase> | undefined;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("quipu-voice-notes", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("clips", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function writeClip(id: string, apply: (current: VoiceClip | undefined) => VoiceClip) {
  const transaction = (await db()).transaction("clips", "readwrite");
  const finish = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
  const store = transaction.objectStore("clips");
  const current = await result(store.get(id)) as VoiceClip | undefined;
  store.put(apply(current));
  await finish;
  window.dispatchEvent(new Event("quipu-voice-change"));
}

export async function listVoiceClips(): Promise<VoiceClip[]> {
  return result((await db()).transaction("clips").objectStore("clips").getAll());
}

export async function saveRecording(id: string, noteId: string, recording: Recording) {
  const mime = recording.audio.type.split(";")[0].trim().toLowerCase();
  const valid = [...supportedVoiceTypes, "video/mp4", "video/webm"].some((type) => type.split(";")[0] === mime);
  if (!valid || !recording.audio.size || recording.audio.size > maxVoiceBytes) throw new Error("La grabación está vacía o su formato no es compatible.");
  await writeClip(id, (current) => current ?? {
    id, noteId, durationMs: recording.durationMs, mime, createdAt: new Date().toISOString(),
    audio: recording.audio, segments: [], status: "recorded", uploaded: false,
    transcriptionRequest: recording.transcribe ? crypto.randomUUID() : undefined,
  });
  void syncVoiceClips().catch(() => {});
}

export async function requestTranscription(clip: VoiceClip) {
  await writeClip(clip.id, (current) => ({ ...(current ?? clip), transcriptionRequest: crypto.randomUUID() }));
  void syncVoiceClips().catch(() => {});
}

async function voiceApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getSyncToken();
  if (!token) throw new Error("Conecta Quipu con tu PC en Configuración.");
  const headers = new Headers(init.headers);
  headers.set("X-Sync-Token", token);
  if (init.body) headers.set("Content-Type", "application/json");
  const response = await fetch("/api/note-audio" + path, { ...init, headers, cache: "no-store" });
  if (!response.ok) throw new Error("El PC no respondió. Revisa que esté encendido y en la misma Wi‑Fi.");
  return await response.json() as T;
}

export type VoiceCorrection = { wrong: string; right: string; count: number };
export type VoiceLearning = { vocabulary: string; corrections: VoiceCorrection[]; model?: string; modelPresent?: boolean };

/** Saves the person's corrected transcript on the PC, which learns the words that changed. */
export async function saveCorrectedSegments(clip: VoiceClip, texts: string[]) {
  const result = await voiceApi<VoiceInfo & { learned: { wrong: string; right: string }[] }>("/" + clip.id + "/segments",
    { method: "PUT", body: JSON.stringify({ segments: texts.map((text) => ({ text })) }) });
  const { learned, ...info } = result;
  await writeClip(clip.id, (current) => ({ ...(current ?? clip), ...info, uploaded: true }));
  return learned;
}
export const loadVoiceLearning = () => voiceApi<VoiceLearning>("/learning");
export const saveVoiceLearning = (state: Pick<VoiceLearning, "vocabulary" | "corrections">) =>
  voiceApi<VoiceLearning>("/learning", { method: "PUT", body: JSON.stringify(state) });

let inFlight: Promise<void> | undefined;
export function syncVoiceClips(): Promise<void> {
  const token = getSyncToken();
  if (!token || !navigator.onLine) return Promise.resolve();
  if (!inFlight) inFlight = exchange(token).finally(() => { inFlight = undefined; });
  return inFlight;
}

async function exchange(token: string) {
  async function api(path = "", init: RequestInit = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    const headers = new Headers(init.headers);
    headers.set("X-Sync-Token", token);
    try {
      const response = await fetch("/api/note-audio" + path, {
        ...init, headers, cache: "no-store", signal: controller.signal,
      });
      if (!response.ok) throw new Error("No se pudo sincronizar el audio.");
      if (path.endsWith("/audio")) return await response.blob();
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  const local = new Map((await listVoiceClips()).map((clip) => [clip.id, clip]));
  for (const clip of local.values()) {
    if (!clip.uploaded && clip.audio) {
      const metadata = await api("/" + clip.id, { method: "PUT", body: clip.audio, headers: {
        "Content-Type": clip.mime,
        "X-Note-Id": encodeURIComponent(clip.noteId),
        "X-Audio-Duration": String(clip.durationMs),
        "X-Audio-Created": clip.createdAt,
      } }) as VoiceInfo;
      await writeClip(clip.id, (current) => ({ ...(current ?? clip), ...metadata, uploaded: true }));
    }
    if (clip.transcriptionRequest) {
      const metadata = await api("/" + clip.id + "/transcription", { method: "POST" }) as VoiceInfo;
      await writeClip(clip.id, (current) => ({
        ...(current ?? clip), ...metadata, uploaded: true,
        transcriptionRequest: current?.transcriptionRequest === clip.transcriptionRequest ? undefined : current?.transcriptionRequest,
      }));
    }
  }

  const { clips } = await api() as { clips: VoiceInfo[] };
  for (const remote of clips) {
    const current = local.get(remote.id);
    if (current?.audio && current.uploaded && !current.transcriptionRequest &&
      current.status === remote.status && JSON.stringify(current.segments) === JSON.stringify(remote.segments)) continue;
    const audio = current?.audio ?? await api("/" + remote.id + "/audio") as Blob;
    await writeClip(remote.id, (latest) => ({ ...latest, ...remote, audio, uploaded: true }));
  }
}