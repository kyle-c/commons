// Match a mention at a word boundary, including accented and non-Latin names.
export function mentionAt(text: string, caret: number) {
  const match = text.slice(0, caret).match(/(?:^|[\s(])@([\p{L}\p{M}\p{N}._'-]*)$/u);
  return match ? { query: match[1], start: caret - match[1].length - 1 } : null;
}

export function containsMention(text: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[\\s(])@${escaped}(?![\\p{L}\\p{N}\\p{M}_])`, "u").test(text);
}
