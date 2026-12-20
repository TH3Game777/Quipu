import type { VoiceClip } from "./voiceStorage";

export type VoiceSuggestion = {
  id: string;
  type: "event" | "task";
  title: string;
  date?: string;
  time?: string;
};

const days = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const hours = ["cero", "una", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce"];
const taskLead = /^(?:y\s+)?(?:tengo que|toca|hay que|debo|necesito|pendiente:|recuérdame)\s+/i;
const eventLead = /\b(cita|reunión|consulta|entrevista|cumpleaños|clase)\b/i;

const pad = (part: number) => String(part).padStart(2, "0");
const dateKey = (date: Date) => [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");

function spokenDate(phrase: string, recordedAt: string) {
  const date = new Date(recordedAt);
  if (!Number.isFinite(date.getTime())) return;
  if (/\bpasado mañana\b/i.test(phrase)) date.setDate(date.getDate() + 2);
  else if (/\bmañana\b/i.test(phrase.replace(/\b(?:de|en|por) la mañana\b/gi, ""))) date.setDate(date.getDate() + 1);
  else if (!/\bhoy\b/i.test(phrase)) {
    const weekday = days.findIndex((day) => new RegExp("\\b" + day + "\\b", "i").test(phrase));
    if (weekday === -1) return;
    date.setDate(date.getDate() + ((weekday - date.getDay() + 7) % 7 || 7));
  }
  return dateKey(date);
}

function spokenTime(phrase: string) {
  const match = /\ba la(?:s)?\s+(\d{1,2}|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)(?::(\d{2}))?(?:\s+(a\.?\s*m\.?|p\.?\s*m\.?|de la (?:mañana|tarde|noche)))?/i.exec(phrase);
  if (!match) return;
  const [, hour, minutes, period] = match;
  const number = /^\d/.test(hour) ? Number(hour) : hours.indexOf(hour.toLowerCase());
  const minute = Number(minutes ?? 0);
  if (number < 0 || number > 23 || minute > 59 || (!period && !minutes && number <= 12)) return;
  if (period && (number < 1 || number > 12)) return;
  const morning = period && /^(?:a|de la mañana)/i.test(period);
  return pad(period ? number % 12 + (morning ? 0 : 12) : number) + ":" + pad(minute);
}

function titleCase(text: string) {
  const clean = text.trim().replace(/[.!?;]+$/, "").slice(0, 140);
  return clean.charAt(0).toLocaleUpperCase("es") + clean.slice(1);
}

export function voiceSuggestions(clip: VoiceClip): VoiceSuggestion[] {
  const phrases = clip.segments.map((segment) => segment.text).join(" ").split(/(?<=[.!?;])\s+(?=[A-ZÁÉÍÓÚÜÑ¿¡])/u);
  return phrases.flatMap((phrase, index): VoiceSuggestion[] => {
    const event = eventLead.exec(phrase);
    const date = spokenDate(phrase, clip.createdAt);
    const time = spokenTime(phrase);
    if (taskLead.test(phrase)) {
      const title = titleCase(phrase.replace(taskLead, ""));
      if (title) return [{ id: clip.id + ":task:" + index, type: "task", title, date, time }];
    }
    if (event && (date || time || /^(?:agendar|programar|tengo una)\b/i.test(phrase))) {
      return [{ id: clip.id + ":event:" + index, type: "event", title: titleCase(phrase.slice(event.index)), date, time }];
    }
    return [];
  }).slice(0, 8);
}