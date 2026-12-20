// What the transcription learns from the user: a personal vocabulary that is given to whisper
// as a hint, and word fixes taken from the transcripts he corrects, applied to every new one.

const words = (text) => text.trim().split(/\s+/).filter(Boolean);
const bare = (word) => word.toLocaleLowerCase("es").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Finds the words that changed between what whisper wrote and what the person kept. */
export function learnFrom(original, corrected) {
  const a = words(original);
  const b = words(corrected);
  // Longest common subsequence on accent- and case-free words, so punctuation-only edits are ignored.
  const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    table[i][j] = bare(a[i]) === bare(b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const pairs = [];
  let i = 0, j = 0, from = [], to = [];
  const flush = () => {
    const wrong = from.map(bare).filter(Boolean).join(" ");
    const right = to.map((word) => word.replace(/^[¿¡"“(]+|[.,;:!?"”)]+$/g, "")).filter(Boolean).join(" ");
    // Only short, real substitutions: not deletions, not whole rewritten sentences, not tiny words.
    if (wrong && right && from.length <= 3 && to.length <= 4 && wrong.replace(/ /g, "").length >= 3 && bare(right) !== wrong) pairs.push({ wrong, right });
    from = []; to = [];
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && bare(a[i]) === bare(b[j])) { flush(); i++; j++; }
    else if (j < b.length && (i === a.length || table[i][j + 1] >= table[i + 1][j])) to.push(b[j++]);
    else from.push(a[i++]);
  }
  flush();
  return pairs;
}

/** Applies learned fixes to a transcript, matching whole words and ignoring case and accents. */
export function applyCorrections(text, corrections) {
  let result = text;
  for (const { wrong, right } of [...corrections].sort((x, y) => y.wrong.length - x.wrong.length)) {
    const parts = wrong.split(" ").map((word) => [...word].map((letter) => {
      const base = escape(letter);
      const accented = { a: "aáà", e: "eéè", i: "iíì", o: "oóò", u: "uúùü", n: "nñ" }[letter];
      return accented ? "[" + accented + "]" : base;
    }).join(""));
    const pattern = new RegExp("(?<![\\p{L}\\p{N}])" + parts.join("\\s+") + "(?![\\p{L}\\p{N}])", "giu");
    result = result.replace(pattern, (found) => found[0] === found[0].toLocaleUpperCase("es") && found[0] !== found[0].toLocaleLowerCase("es")
      ? right.charAt(0).toLocaleUpperCase("es") + right.slice(1) : right);
  }
  return result;
}

/** The hint whisper reads before transcribing: the person's own words, newest first, kept short. */
export function promptFor(vocabulary, corrections) {
  const terms = [];
  for (const term of [...vocabulary.split(/[\n,;]+/), ...corrections.map((item) => item.right)]) {
    const clean = term.trim();
    if (clean && !terms.some((known) => known.toLocaleLowerCase("es") === clean.toLocaleLowerCase("es"))) terms.push(clean);
  }
  let prompt = "";
  for (const term of terms) {
    const next = prompt ? prompt + ", " + term : term;
    if (next.length > 400) break;
    prompt = next;
  }
  return prompt ? "Nota personal en español de Colombia. Palabras frecuentes: " + prompt + "." : "Nota personal en español de Colombia.";
}

export function createVoiceLearning(db) {
  db.exec("CREATE TABLE IF NOT EXISTS voice_corrections (wrong TEXT PRIMARY KEY, right TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1, updatedAt TEXT NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS voice_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const listCorrections = db.prepare("SELECT wrong,right,count FROM voice_corrections ORDER BY updatedAt DESC");
  const upsert = db.prepare("INSERT INTO voice_corrections (wrong,right,count,updatedAt) VALUES (?,?,1,?) ON CONFLICT(wrong) DO UPDATE SET right=excluded.right, count=CASE WHEN right=excluded.right THEN count+1 ELSE 1 END, updatedAt=excluded.updatedAt");
  const clear = db.prepare("DELETE FROM voice_corrections");
  const insert = db.prepare("INSERT OR REPLACE INTO voice_corrections (wrong,right,count,updatedAt) VALUES (?,?,?,?)");
  const getSetting = db.prepare("SELECT value FROM voice_settings WHERE key=?");
  const setSetting = db.prepare("INSERT OR REPLACE INTO voice_settings (key,value) VALUES (?,?)");
  const vocabulary = () => getSetting.get("vocabulary")?.value ?? "";
  return {
    state: () => ({ vocabulary: vocabulary(), corrections: listCorrections.all() }),
    prompt: () => promptFor(vocabulary(), listCorrections.all()),
    fix: (text) => applyCorrections(text, listCorrections.all()),
    learn(originalSegments, correctedSegments) {
      const now = new Date().toISOString();
      const learned = learnFrom(originalSegments.map((s) => s.text).join(" "), correctedSegments.map((s) => s.text).join(" "));
      for (const { wrong, right } of learned) upsert.run(wrong, right, now);
      return learned;
    },
    replace({ vocabulary: list, corrections }) {
      const now = new Date().toISOString();
      db.exec("BEGIN");
      try {
        setSetting.run("vocabulary", String(list ?? "").slice(0, 4000));
        clear.run();
        for (const item of (Array.isArray(corrections) ? corrections : []).slice(0, 500)) {
          const wrong = words_(item?.wrong), right = String(item?.right ?? "").trim().slice(0, 80);
          if (wrong && right) insert.run(wrong, right, Math.max(1, Number(item.count) || 1), now);
        }
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    },
  };
}
const words_ = (value) => words(String(value ?? "")).map(bare).filter(Boolean).join(" ").slice(0, 80);
