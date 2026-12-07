/** Small fuzzy matching helpers for the search bar. */

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/**
 * Score how well `query` matches `text` (higher is better), or null when the letters of the query
 * don't all appear in order. Rewards whole-word and word-start matches and contiguous runs.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = norm(query).trim();
  const t = norm(text);
  if (!q) return 0;
  const idx = t.indexOf(q);
  if (idx >= 0) return 100 - idx + (idx === 0 || /[^a-z0-9]/.test(t[idx - 1]) ? 50 : 0) - t.length * 0.1;
  // every query word must appear somewhere (in any order)
  const words = q.split(/\s+/);
  if (words.length > 1 && words.every((w) => t.includes(w))) return 60 - t.length * 0.1;
  // ordered subsequence, kept within a short window so scattered letters across a long label don't count
  const qs = q.replace(/\s+/g, '');
  const maxSpan = qs.length * 2 + 2;
  let best: number | null = null;
  for (let start = t.indexOf(qs[0]); start >= 0; start = t.indexOf(qs[0], start + 1)) {
    let score = 0;
    let ti = start;
    let run = 0;
    let ok = true;
    for (const ch of qs) {
      const found = t.indexOf(ch, ti);
      if (found < 0 || found - start >= maxSpan) {
        ok = false;
        break;
      }
      run = found === ti ? run + 1 : 0;
      score += 1 + run + (found === 0 || /[^a-z0-9]/.test(t[found - 1]) ? 3 : 0);
      ti = found + 1;
    }
    if (ok && (best === null || score > best)) best = score;
  }
  return best === null ? null : best - t.length * 0.1;
}

/** Levenshtein edit distance. */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Similarity in [0, 1] between a (possibly misspelled) query and a label: the best match against any word, or the whole label when it is short. */
export function similarity(query: string, text: string): number {
  const q = norm(query).trim();
  if (!q) return 0;
  const t = norm(text);
  const words = t.split(/[^a-z0-9+-]+/).filter((w) => w.length > 1);
  const pairs = words.slice(1).map((w, i) => `${words[i]} ${w}`);
  const candidates = [...words, ...pairs];
  if (t.length <= q.length * 1.5) candidates.push(t);
  let best = 0;
  for (const c of candidates) best = Math.max(best, 1 - editDistance(q, c) / Math.max(q.length, c.length));
  return best;
}

export interface Ranked<T> {
  item: T;
  score: number;
}

/**
 * Rank items by fuzzy match; if nothing matches, return close spellings as suggestions instead.
 * `title` (optional) is the visible name: a match there beats one found only in the extra keywords.
 */
export function search<T>(items: T[], query: string, label: (t: T) => string, limit = 12, title?: (t: T) => string): { matches: Ranked<T>[]; suggestions: Ranked<T>[] } {
  const scoreOf = (item: T) => {
    const all = fuzzyScore(query, label(item));
    if (all === null || !title) return all;
    const own = fuzzyScore(query, title(item));
    return own === null ? all : Math.max(all, own + 25);
  };
  const matches = items
    .map((item) => ({ item, score: scoreOf(item) }))
    .filter((r): r is Ranked<T> => r.score !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  const suggestions =
    matches.length || !query.trim()
      ? []
      : items
          .map((item) => ({ item, score: similarity(query, label(item)) }))
          .filter((r) => r.score >= 0.5)
          .sort((a, b) => b.score - a.score)
          .slice(0, 5);
  return { matches, suggestions };
}
