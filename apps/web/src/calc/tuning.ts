/** How much slower (above 1) or faster this computer is than the guide's guesses, from a finished .log. Kept per browser. */
export interface Tuning {
  speed: number;
  /** The .log it came from. */
  from: string;
}

const KEY = 'clausto.calc.tuning.v1';

export function loadTuning(): Tuning | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Tuning | null;
    return v && v.speed > 0 && typeof v.from === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function saveTuning(t: Tuning | null) {
  try {
    if (t) localStorage.setItem(KEY, JSON.stringify(t));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the tuning lasts while the guide is open */
  }
}
