
import type { JSONContent } from "@tiptap/core";

export interface NoteRichText {
  document: JSONContent;
  text: string;
}

export function noteDocument(body: string, rich?: NoteRichText): JSONContent {
  if (rich?.text === body && rich.document?.type === "doc") return rich.document;
  return {
    type: "doc",
    content: body.split(/\r\n|\r|\n/).map((line) => ({
      type: "paragraph",
      ...(line ? { content: [{ type: "text", text: line }] } : {}),
    })),
  };
}

export function noteLink(value: string): string | undefined {
  const input = value.trim();
  if (!input) return undefined;
  try {
    const url = new URL(/^[\w+.-]+:/.test(input) ? input : "https://" + input);
    if (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:") return url.href;
  } catch {
    return undefined;
  }
}

