import { useEffect, useRef, useState } from "react";

// Note title that saves after a short pause instead of on every key.
export function NoteTitle({ value, onSave }: { value: string; onSave: (title: string) => void }) {
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef({ draft, value, onSave });
  useEffect(() => { latest.current = { draft, value, onSave }; });
  useEffect(() => { if (!editing.current) setDraft(value); }, [value]);
  const flush = () => {
    window.clearTimeout(timer.current);
    const { draft: current, value: saved, onSave: save } = latest.current;
    if (current !== saved) save(current);
  };
  useEffect(() => () => flush(), []);
  return <input className="note-title" aria-label="Título de la nota" value={draft} placeholder="Título"
    onFocus={() => { editing.current = true; }}
    onBlur={() => { editing.current = false; flush(); }}
    onChange={(event) => {
      setDraft(event.target.value);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 800);
    }} />;
}
