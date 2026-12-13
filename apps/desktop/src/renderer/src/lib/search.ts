export function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function searchScore(query: string, label: string, details: string) {
  const needle = normalizeSearch(query);
  if (!needle) return 1;
  const name = normalizeSearch(label);
  if (name === needle) return 5;
  if (name.startsWith(needle)) return 4;
  if (name.includes(needle)) return 3;
  const combined = name + " " + normalizeSearch(details);
  return needle.split(/\s+/).every((part) => combined.includes(part)) ? 2 : 0;
}
