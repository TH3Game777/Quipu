import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { unzipSync } from "fflate";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import type { PlannerItem } from "./storage";

const MiB = 1024 * 1024;
const ARCHIVE_LIMIT = 256 * MiB;
const NOTE_LIMIT = MiB;
const TEXT_LIMIT = 48 * MiB;
const NOTE_EXT = /\.(?:md|markdown|txt|html?)$/i;
const ZIP_EXT = /\.zip$/i;
const DEFAULT_FOLDER = "Notas de Apple";
const encoder = new TextEncoder();

export interface NoteImport {
  notes: PlannerItem[];
  skipped: number;
}

function normalize(value: string) {
  return value.replace(/\r\n?/g, "\n").normalize("NFC").trim();
}

function noteKey(note: PlannerItem) {
  return JSON.stringify([normalize(note.folder || "Personal"), normalize(note.title), normalize(note.body)]);
}

export function newAppleNotes(notes: PlannerItem[], existing: PlannerItem[]) {
  const ids = new Set(existing.map(({ id }) => id));
  const content = new Set(existing.filter((item) => item.type === "note" && !item.deleted).map(noteKey));
  return notes.filter((note) => {
    const key = noteKey(note);
    if (ids.has(note.id) || content.has(key)) return false;
    ids.add(note.id);
    content.add(key);
    return true;
  });
}

function decode(bytes: Uint8Array) {
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

const blockTags = new Set(["article", "blockquote", "div", "footer", "header", "main", "p", "section", "pre", "tr", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6"]);
const invisibleTags = new Set(["head", "script", "style", "template", "noscript", "iframe", "object"]);

function extractHtml(raw: string) {
  function text(node: DefaultTreeAdapterTypes.Node): string {
    if ("value" in node) return node.value.replaceAll("\u00a0", " ");
    const tag = "tagName" in node ? node.tagName : "";
    if (invisibleTags.has(tag)) return "";
    if (tag === "br") return "\n";
    if (tag === "hr") return "\n---\n";
    if (tag === "input" && "attrs" in node && node.attrs.some((attr) => attr.name === "type" && attr.value === "checkbox")) {
      return node.attrs.some((attr) => attr.name === "checked") ? "[x] " : "[ ] ";
    }
    const value = "childNodes" in node ? node.childNodes.map(text).join("") : "";
    if (tag === "li") return "\n- " + value.trim() + "\n";
    if (tag === "td" || tag === "th") return value.trim() + "\t";
    if (tag === "a" && "attrs" in node) {
      const href = node.attrs.find((attr) => attr.name === "href")?.value;
      if (href && /^https?:\/\//i.test(href) && value.trim() !== href) return value.trim() ? `${value} (${href})` : href;
    }
    return blockTags.has(tag) ? "\n" + value + "\n" : value;
  }
  return text(parse(raw)).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
}

function copyPath(path: string) {
  const parts = path.replaceAll("\\", "/").split("/").filter((part) => part && part !== "." && part !== "..");
  // Some ZIP exports delimit the hours, minutes and seconds in the note name with slashes.
  const n = parts.length;
  if (n >= 3 && /-\d{4}-\d{2}-\d{2}T\d{2}$/.test(parts[n - 3])
      && /^\d{2}$/.test(parts[n - 2]) && /^\d{2}(?:\.\d+)?Z\./i.test(parts[n - 1])) {
    parts.push(parts.splice(n - 3, 3).join("-"));
  }
  return parts;
}

function isIgnored(path: string) {
  return path.replaceAll("\\", "/").split("/").some((segment) =>
    /^(?:__MACOSX|attachments|adjuntos|archivos adjuntos|\.DS_Store|Thumbs\.db)$/i.test(segment) || segment.startsWith("._"));
}

function toNote(path: string, bytes: Uint8Array, now: string): PlannerItem {
  const folders = copyPath(path);
  const name = folders.pop() ?? "";
  const stem = name.replace(NOTE_EXT, "");
  const stamp = stem.match(/[-_ ](\d{4}-\d{2}-\d{2})T(\d{2})[-:_.]?(\d{2})[-:_.]?(\d{2})(?:\.\d+)?Z$/i);
  const cleanName = stamp ? stem.slice(0, stamp.index).trim() : stem;
  while (/^(?:icloud notes|notas de icloud)(?:[ _-]*\d+)?$/i.test(folders[0] ?? "")) folders.shift();
  if (stamp && normalize(folders.at(-1) ?? "") === normalize(cleanName)) folders.pop();
  const folder = [DEFAULT_FOLDER, ...folders].join(" / ");
  const raw = decode(bytes);
  let body = normalize(/\.html?$/i.test(name) ? extractHtml(raw) : raw);
  const firstLine = body.split("\n", 1)[0];
  const heading = /\.(?:md|markdown)$/i.test(name) && /^#\s+\S/.test(firstLine)
    ? firstLine.replace(/^#\s+/, "").trim() : "";
  const title = normalize(heading || cleanName || "Nota sin título");
  if (heading || normalize(firstLine) === title) body = body.slice(firstLine.length).trimStart();
  const sourceDate = stamp ? new Date(`${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4]}Z`) : null;
  const updatedAt = sourceDate && Number.isFinite(sourceDate.valueOf()) ? sourceDate.toISOString() : now;
  const record: PlannerItem = {
    id: "", type: "note", title, body, folder, createdAt: updatedAt, updatedAt, tags: [], serverVersion: 0,
  };
  record.id = "apple-note:" + bytesToHex(sha256(encoder.encode(noteKey(record))));
  return record;
}

export async function readAppleNotes(files: readonly File[]): Promise<NoteImport> {
  const result: NoteImport = { notes: [], skipped: 0 };
  let textBytes = 0;
  let archiveBytes = 0;
  const now = new Date().toISOString();

  function claimNote(size: number) {
    if (size > NOTE_LIMIT) { result.skipped++; return false; }
    textBytes += size;
    if (textBytes > TEXT_LIMIT) throw new Error("El lote supera los 48 MB de texto. Importa las carpetas por separado.");
    return true;
  }

  function addNote(path: string, bytes: Uint8Array) {
    try {
      result.notes.push(toNote(path, bytes, now));
    } catch {
      result.skipped++;
    }
  }

  function readArchive(bytes: Uint8Array, prefix: string, depth: number) {
    if (depth > 4 || bytes.length > ARCHIVE_LIMIT) {
      throw new Error("El ZIP es demasiado grande o tiene muchos niveles. Extráelo en Windows y selecciona la carpeta.");
    }
    const files = unzipSync(bytes, { filter: (entry) => {
      if (entry.name.endsWith("/") || isIgnored(entry.name)) return false;
      if (NOTE_EXT.test(entry.name)) return claimNote(entry.originalSize);
      if (!ZIP_EXT.test(entry.name)) return false;
      archiveBytes += entry.originalSize;
      if (archiveBytes > ARCHIVE_LIMIT) {
        throw new Error("El ZIP contiene archivos muy grandes. Extráelo en Windows e importa cada carpeta por separado.");
      }
      return true;
    } });
    for (const [name, data] of Object.entries(files)) {
      const path = prefix + name;
      if (ZIP_EXT.test(name)) readArchive(data, prefix, depth + 1);
      else addNote(path, data);
    }
  }

  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    if (isIgnored(path)) continue;
    if (ZIP_EXT.test(file.name)) {
      if (file.size > ARCHIVE_LIMIT) {
        throw new Error("El ZIP supera los 256 MB. Extráelo en Windows y usa Seleccionar carpeta.");
      }
      readArchive(new Uint8Array(await file.arrayBuffer()), path.slice(0, path.lastIndexOf("/") + 1), 0);
    } else if (NOTE_EXT.test(file.name) && claimNote(file.size)) {
      addNote(path, new Uint8Array(await file.arrayBuffer()));
    }
  }
  return result;
}
