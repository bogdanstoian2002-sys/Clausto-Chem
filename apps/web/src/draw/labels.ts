/** Adding picks to the text over and under a reaction arrow (see Conditions.tsx). */

/** `text` added to a label: after a comma on its last line, or as the label when it is empty. */
export function addTo(label: string, text: string): string {
  const t = label.replace(/\s+$/, '');
  if (!t) return text;
  const last = t.split('\n').at(-1)!;
  return last.trim() ? `${t}, ${text}` : `${t}${text}`;
}

/** Number the lines of a label (1) … (2) …, for a step done in several operations; again takes the numbers off. */
export function toggleSteps(label: string): string {
  const lines = label.split('\n').filter((l) => l.trim());
  if (lines.every((l) => /^\(\d+\)\s/.test(l))) return lines.map((l) => l.replace(/^\(\d+\)\s/, '')).join('\n');
  return lines.map((l, i) => `(${i + 1}) ${l.replace(/^\(\d+\)\s/, '')}`).join('\n');
}

/** A label with a new pick: a yield goes on a line of its own. */
export function withPick(label: string, text: string): string {
  if (!text.startsWith('\n')) return addTo(label, text);
  const t = label.replace(/\s+$/, '');
  return t ? t + text : text.slice(1);
}

