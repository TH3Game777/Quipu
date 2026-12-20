import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { availableParallelism, tmpdir } from "node:os";
import { createVoiceLearning } from "./voice-learning.mjs";
import { promisify } from "node:util";

const run = promisify(execFile);
const maxBytes = 16 * 1024 * 1024;
const maxDuration = 15 * 60 * 1000;
const formats = new Map([
  ["audio/mp4", "mov"], ["video/mp4", "mov"], ["audio/webm", "matroska"],
  ["video/webm", "matroska"], ["audio/ogg", "ogg"], ["audio/wav", "wav"],
]);
const segmentLimit = 2000;
const clipPath = /^\/api\/note-audio\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\/(audio|transcription|segments))?$/;

function clipMetadata(row) {
  const { segments, ...meta } = row;
  return { ...meta, segments: segments ? JSON.parse(segments) : [] };
}

async function readAudio(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error("El audio supera los 16 MB.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

export function createNoteAudio({ db, dataDir, json }) {
  const runtime = join(dataDir, "voice-runtime");
  const ffmpeg = join(runtime, "ffmpeg.exe");
  const whisper = join(runtime, "whisper", "whisper-cli.exe");
  // The largest model present wins: large-v3-turbo understands Spanish far better than base.
  const models = ["ggml-large-v3-turbo-q5_0.bin", "ggml-large-v3-turbo.bin", "ggml-small-q5_1.bin", "ggml-small.bin", "ggml-base-q5_1.bin"];
  const model = () => models.map((name) => join(runtime, name)).find((path) => existsSync(path)) || join(runtime, models.at(-1));
  const threads = String(Math.max(2, Math.min(8, availableParallelism() - 1)));
  const learning = createVoiceLearning(db);
  const available = () => existsSync(ffmpeg) && existsSync(whisper) && existsSync(model());
  db.exec('CREATE TABLE IF NOT EXISTS note_audio (id TEXT PRIMARY KEY, noteId TEXT NOT NULL, mime TEXT NOT NULL, createdAt TEXT NOT NULL, durationMs INTEGER NOT NULL, audio BLOB NOT NULL, status TEXT NOT NULL DEFAULT \'recorded\', segments TEXT)');
  const columns = "id,noteId,mime,createdAt,durationMs,status,segments";
  const list = db.prepare(`SELECT ${columns} FROM note_audio AS clip
    WHERE NOT EXISTS (
      SELECT 1 FROM planner_items AS item WHERE item.id = clip.noteId
        AND item.type = 'note' AND json_extract(item.payload, '$.deleted') = 1
    ) ORDER BY createdAt`);
  const metadata = db.prepare("SELECT " + columns + " FROM note_audio WHERE id=?");
  const audio = db.prepare("SELECT audio,mime FROM note_audio WHERE id=?");
  const hasQueued = db.prepare("SELECT 1 FROM note_audio WHERE status='queued' LIMIT 1");
  const next = db.prepare("SELECT id,mime,audio FROM note_audio WHERE status='queued' ORDER BY createdAt LIMIT 1");
  const insert = db.prepare("INSERT OR IGNORE INTO note_audio (id,noteId,mime,createdAt,durationMs,audio) VALUES (?,?,?,?,?,?)");
  const status = db.prepare("UPDATE note_audio SET status=?, segments=? WHERE id=?");
  const saveSegments = db.prepare("UPDATE note_audio SET segments=? WHERE id=?");
  try { db.exec("UPDATE note_audio SET status='queued' WHERE status='processing'"); }
  catch (error) { console.warn("No se pudo recuperar la cola de transcripción al arrancar:", error.message); }

  async function transcribe(clip) {
    const scratch = await mkdtemp(join(tmpdir(), "quipu-voz-"));
    try {
      const original = join(scratch, "grabacion");
      const wave = join(scratch, "voz.wav");
      const result = join(scratch, "transcripcion");
      await writeFile(original, clip.audio);
      const options = { windowsHide: true, timeout: 15 * 60_000, maxBuffer: 2 * 1024 * 1024 };
      await run(ffmpeg, ["-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file,pipe",
        "-f", formats.get(clip.mime), "-i", original, "-map", "0:a:0", "-t", String(maxDuration / 1000),
        "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wave], options);
      await run(whisper, ["-m", model(), "-l", "es", "-ng", "-t", threads, "--prompt", learning.prompt(), "-oj", "-of", result, "-f", wave], options);
      const data = JSON.parse(await readFile(result + ".json", "utf8"));
      if (!Array.isArray(data.transcription)) throw new Error("Formato de transcripción inesperado.");
      return data.transcription.flatMap(({ text, offsets }) => {
        if (typeof text !== "string" || !text.trim() || !Number.isFinite(offsets?.from) || !Number.isFinite(offsets?.to)) return [];
        return [{ startMs: offsets.from, endMs: offsets.to, text: learning.fix(text.trim()) }];
      });
    } finally {
      await rm(scratch, { force: true, recursive: true });
    }
  }

  let working = false;
  function work() {
    if (working || !available() || !hasQueued.get()) return;
    working = true;
    setImmediate(async () => {
      try {
        for (let clip = next.get(); clip; clip = next.get()) {
          status.run("processing", null, clip.id);
          try {
            const segments = await transcribe(clip);
            status.run("ready", JSON.stringify(segments), clip.id);
          } catch {
            status.run("error", null, clip.id);
          }
        }
      } finally {
        working = false;
      }
    });
  }
  work();

  return async function handleNoteAudio(req, res, pathname) {
    if (pathname === "/api/note-audio" && req.method === "GET") {
      work();
      return json(res, 200, { clips: list.all().map(clipMetadata), transcriptionAvailable: available(), model: basename(model()) });
    }
    if (pathname === "/api/note-audio/learning") {
      if (req.method === "GET") return json(res, 200, { ...learning.state(), model: basename(model()), modelPresent: existsSync(model()) });
      if (req.method === "PUT") {
        try {
          learning.replace(JSON.parse((await readAudio(req)).toString("utf8")));
          return json(res, 200, learning.state());
        } catch {
          return json(res, 400, { error: "No se pudo guardar el vocabulario." });
        }
      }
      return json(res, 405, { error: "Método no disponible." });
    }
    const match = clipPath.exec(pathname);
    if (!match) return json(res, 404, { error: "Ruta de audio no encontrada." });
    const [, id, resource] = match;
    if (!resource && req.method === "PUT") {
      if (metadata.get(id)) {
        req.resume();
        return json(res, 200, clipMetadata(metadata.get(id)));
      }
      const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      const durationMs = Number(req.headers["x-audio-duration"]);
      const createdAt = new Date(String(req.headers["x-audio-created"] || ""));
      try {
        const noteId = decodeURIComponent(String(req.headers["x-note-id"] || ""));
        if (!noteId || noteId.length > 200 || !formats.has(mime) || !Number.isInteger(durationMs) ||
          durationMs < 1 || durationMs > maxDuration || !Number.isFinite(createdAt.getTime())) {
          req.resume();
          return json(res, 400, { error: "Los datos de la grabación no son válidos." });
        }
        if (Number(req.headers["content-length"]) > maxBytes) {
          req.resume();
          return json(res, 413, { error: "El audio supera los 16 MB." });
        }
        const bytes = await readAudio(req);
        if (!bytes.length) return json(res, 400, { error: "La grabación está vacía." });
        insert.run(id, noteId, mime, createdAt.toISOString(), durationMs, bytes);
        return json(res, 201, clipMetadata(metadata.get(id)));
      } catch {
        return json(res, 400, { error: "No se pudo guardar la grabación." });
      }
    }
    const clip = metadata.get(id);
    if (!clip) return json(res, 404, { error: "Grabación no encontrada." });
    if (resource === "audio" && req.method === "GET") {
      const stored = audio.get(id);
      res.writeHead(200, { "Content-Type": stored.mime, "Content-Length": stored.audio.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      return res.end(stored.audio);
    }
    if (resource === "segments" && req.method === "PUT") {
      // The person corrected the transcript: keep their text and learn the words that changed.
      try {
        const body = JSON.parse((await readAudio(req)).toString("utf8"));
        const before = clipMetadata(clip).segments;
        if (!Array.isArray(body.segments) || body.segments.length !== before.length) throw new Error("bad");
        const segments = body.segments.map((segment, index) => ({ ...before[index], text: String(segment?.text ?? "").trim().slice(0, segmentLimit) }));
        const learned = learning.learn(before, segments);
        saveSegments.run(JSON.stringify(segments), id);
        return json(res, 200, { ...clipMetadata(metadata.get(id)), learned });
      } catch {
        return json(res, 400, { error: "No se pudo guardar la corrección." });
      }
    }
    if (resource === "transcription" && req.method === "POST") {
      if (clip.status === "recorded" || clip.status === "error") status.run("queued", null, id);
      work();
      return json(res, 202, clipMetadata(metadata.get(id)));
    }
    return json(res, 405, { error: "Método no disponible." });
  };
}
