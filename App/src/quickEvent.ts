// Turns a short Spanish phrase ("Fisioterapia mañana 7am en Clínica Norte") into a calendar entry.
export interface QuickEvent {
  type: "event" | "reminder";
  title: string;
  date: string;
  time: string;
  endTime: string;
  allDay: boolean;
  recurrence: string;
  repeatDays?: number[];
  location?: string;
  alerts: number[];
  /** False when the text named no day, hour or repeat (the date is then just today). */
  dated: boolean;
}

const months = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const shortMonths = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const dayWords: Record<string, number> = { lunes: 0, martes: 1, miercoles: 2, jueves: 3, viernes: 4, sabado: 5, domingo: 6 };
const keyOf = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
const plain = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const pad = (n: number) => String(n).padStart(2, "0");

/** Removes every match of a pattern (tested on the accent-free copy) from both copies of the text. */
function take(state: { text: string; low: string }, pattern: RegExp): RegExpExecArray | null {
  const match = pattern.exec(state.low);
  if (!match) return null;
  const cut = (value: string) => value.slice(0, match.index) + " " + value.slice(match.index + match[0].length);
  state.text = cut(state.text);
  state.low = cut(state.low);
  return match;
}

export function parseQuickEvent(input: string, now = new Date()): QuickEvent | null {
  const original = input.trim();
  if (!original) return null;
  // Accents are stripped only for matching; positions stay the same because NFD marks are removed per letter.
  const state = { text: original.normalize("NFC"), low: "" };
  state.low = plain(state.text);
  if (state.low.length !== state.text.length) state.text = state.low; // rare: fall back to the plain copy

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let date: Date | undefined;
  let recurrence = "none";
  let repeatDays: number[] | undefined;
  let type: QuickEvent["type"] = "event";
  let allDay = false;

  if (take(state, /^(recordar(me)?|recuerdame|recordatorio:?)\s+/)) type = "reminder";

  // Repeats: "cada lunes y miercoles", "todos los dias", "cada mes", "de cada mes", "cada ano".
  const everyDays = take(state, /\b(cada|todos los)\s+((?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)s?(?:\s*(?:,|y)\s*(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)s?)*)/);
  if (everyDays) {
    recurrence = "weekly";
    repeatDays = [...new Set(everyDays[2].split(/\s*(?:,|y)\s*/).map((word) => dayWords[word] ?? dayWords[word.replace(/s$/, "")]).filter((day) => day !== undefined))].sort();
  } else if (take(state, /\b(cada dia|todos los dias|diario|diariamente)\b/)) recurrence = "daily";
  else if (take(state, /\b(entre semana|dias laborables|de lunes a viernes)\b/)) recurrence = "weekdays";
  else if (take(state, /\b(cada semana|semanal(mente)?)\b/)) recurrence = "weekly";
  else if (take(state, /\b(de )?cada mes\b|\bmensual(mente)?\b/)) recurrence = "monthly";
  else if (take(state, /\b(cada ano|anual(mente)?)\b/)) recurrence = "yearly";

  if (take(state, /\btodo el dia\b/)) allDay = true;

  // "de la tarde" belongs to the time, and must go before "mañana" is read as tomorrow.
  const period = take(state, /\b(?:de|por|en) la (manana|tarde|noche)\b/)?.[1];

  // Dates.
  let match: RegExpExecArray | null;
  if (take(state, /\bpasado manana\b/)) date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2);
  else if (take(state, /\bmanana\b/)) date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  else if (take(state, /\bhoy\b/)) date = today;
  if (!date && (match = take(state, /\b(?:el\s+)?(\d{1,2})\s+(?:de\s+)?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)\b\.?/))) {
    const word = match[2] === "setiembre" ? "septiembre" : match[2] === "set" ? "sep" : match[2];
    const monthIndex = months.indexOf(word) >= 0 ? months.indexOf(word) : shortMonths.indexOf(word);
    date = new Date(today.getFullYear(), monthIndex, Number(match[1]));
    if (date < today && recurrence === "none") date.setFullYear(date.getFullYear() + 1);
  }
  if (!date && (match = take(state, /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
    const year = match[3] ? Number(match[3].length === 2 ? "20" + match[3] : match[3]) : today.getFullYear();
    date = new Date(year, Number(match[2]) - 1, Number(match[1]));
    if (!match[3] && date < today) date.setFullYear(date.getFullYear() + 1);
  }
  if (!date && (match = take(state, /\b(?:el\s+)?(?:(proximo|este)\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)(\s+que viene)?\b/))) {
    const target = dayWords[match[2]];
    const current = (today.getDay() + 6) % 7;
    let ahead = (target - current + 7) % 7;
    if (ahead === 0 || match[1] === "proximo" || match[3]) ahead = ahead || 7;
    date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + ahead);
    if (recurrence === "none" && /\b(cada|todos)\b/.test(state.low)) { recurrence = "weekly"; repeatDays = [target]; }
  }
  // Times: "7am", "7:30 pm", "a las 19", "13:00", "mediodia".
  let time = "";
  let endTime = "";
  const range = take(state, /\b(?:de\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.?|p\.m\.?)?\s*(?:a|-|hasta)\s*(?:las\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.?|p\.m\.?)\b/);
  const clock = (h: string, m: string | undefined, meridiem: string | undefined) => {
    let hour = Number(h);
    const pm = meridiem?.startsWith("p");
    if (pm && hour < 12) hour += 12;
    if (meridiem?.startsWith("a") && hour === 12) hour = 0;
    return hour > 23 ? "" : pad(hour) + ":" + (m ?? "00");
  };
  if (range) {
    time = clock(range[1], range[2], range[3] ?? range[6]);
    endTime = clock(range[4], range[5], range[6]);
  } else if (take(state, /\b(a(l)? )?mediodia\b/)) time = "12:00";
  else if ((match = take(state, /\b(?:a las?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.?|p\.m\.?)/))) time = clock(match[1], match[2], match[3]);
  else if ((match = take(state, /\b(?:a las?\s+)(\d{1,2})(?::(\d{2}))?\b/))) {
    const later = period === "tarde" || period === "noche" || (!period && Number(match[1]) >= 1 && Number(match[1]) <= 6);
    time = clock(match[1], match[2], later ? "pm" : undefined);
  } else if ((match = take(state, /\b(\d{1,2}):(\d{2})\b/))) time = clock(match[1], match[2], undefined);
  else if ((match = take(state, /\b(\d{1,2})\s*h(oras)?\b/))) time = clock(match[1], undefined, undefined);

  if (!date && (match = take(state, /\b(?:el\s+)?(?:dia\s+)?(\d{1,2})\b(?!\s*(?::|am|pm|a\.m|p\.m|h\b|horas))/))) {
    const day = Number(match[1]);
    if (day >= 1 && day <= 31) {
      date = new Date(today.getFullYear(), today.getMonth(), day);
      if (date < today) date = new Date(today.getFullYear(), today.getMonth() + 1, day);
    }
  }

  if (period && time && !range) {
    const hour = Number(time.slice(0, 2));
    if ((period === "tarde" || period === "noche") && hour < 12) time = pad(hour + 12) + time.slice(2);
  }

  // Place: "en la clinica norte" at the end of what is left.
  let location: string | undefined;
  const place = /\s(?:en|@)\s+(.+)$/.exec(state.low);
  if (place && place[1].trim().length > 1) {
    location = state.text.slice(place.index).replace(/^\s(?:en|@)\s+/i, "").trim();
    state.text = state.text.slice(0, place.index);
    state.low = state.low.slice(0, place.index);
  }

  let title = state.text.replace(/\s+/g, " ").replace(/\s+([,.])/g, "$1").replace(/^[\s,.-]+|[\s,.-]+$/g, "").replace(/\s+(el|la|a las?|de|para)$/i, "").trim();
  if (!title) title = type === "reminder" ? "Recordatorio" : "Evento";
  title = title.charAt(0).toUpperCase() + title.slice(1);
  // Restore the accents the person typed when the title kept its original letters.
  const typed = original.replace(/\s+/g, " ");
  const found = plain(typed).indexOf(plain(title));
  if (found >= 0) title = typed.slice(found, found + title.length).replace(/^./, (letter) => letter.toUpperCase());
  if (location) {
    const at = plain(typed).lastIndexOf(plain(location));
    if (at >= 0) location = typed.slice(at, at + location.length);
    location = location.charAt(0).toUpperCase() + location.slice(1);
  }

  const lowTitle = plain(title);
  if (/\bcumple(anos)?\b|\baniversario\b/.test(lowTitle)) {
    if (recurrence === "none") recurrence = "yearly";
    if (!time) allDay = true;
  }
  if (/^(pagar|comprar|llamar|enviar|tomar|recoger|renovar)\b/.test(lowTitle) && type === "event" && !endTime) type = "reminder";
  const dated = Boolean(date || time || allDay || recurrence !== "none");
  if (!date) date = recurrence === "weekly" && repeatDays?.length ? nextWeekday(today, repeatDays) : today;
  if (allDay) { time = ""; endTime = ""; }
  // A reminder with a day but no hour reminds at 9 in the morning.
  if (type === "reminder" && !time && !allDay) time = "09:00";
  if (time && !endTime && type === "event") {
    const [h, m] = time.split(":").map(Number);
    endTime = h >= 23 ? "23:59" : pad(h + 1) + ":" + pad(m);
  }
  const alerts = allDay ? [1440] : !time ? [] : type === "reminder" ? [0] : [15];
  return { type, title, date: keyOf(date), time, endTime, allDay, recurrence, repeatDays, location, alerts, dated };
}

function nextWeekday(from: Date, days: number[]) {
  for (let i = 0; i < 7; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
    if (days.includes((d.getDay() + 6) % 7)) return d;
  }
  return from;
}
