/** Shortens text to `max` characters on a word boundary (with an ellipsis). null/undefined stay null. */
export function truncate(value: unknown, max = 300): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value);
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(max * 0.6) ? slice.slice(0, lastSpace).replace(/[,;:\-–—]+$/, '') : slice;
  return `${cut.trimEnd()}…`;
}

export function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}
