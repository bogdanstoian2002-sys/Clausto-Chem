import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// lessons.ts and steps.ts pull in the whole app, so they are checked as text: every step is in exactly one lesson,
// every lesson names steps that exist, and each lesson has a clip.
const dir = __dirname;
const steps = [...readFileSync(join(dir, 'steps.ts'), 'utf8').matchAll(/^ {4}id: '([^']+)',$/gm)].map((m) => m[1]);
const lessonsText = readFileSync(join(dir, 'lessons.ts'), 'utf8');
const lessons = [...lessonsText.matchAll(/id: '([^']+)',[\s\S]*?steps: \[([^\]]*)\]/g)].map((m) => ({ id: m[1], steps: [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]) }));
const clips = [...lessonsText.matchAll(/clip: \[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));

describe('tutorial lessons', () => {
  it('put every step in exactly one lesson', () => {
    expect(steps.length).toBeGreaterThan(60);
    const used = lessons.flatMap((l) => l.steps);
    expect(used.filter((s, i) => used.indexOf(s) !== i)).toEqual([]);
    expect(steps.filter((s) => !used.includes(s))).toEqual([]);
    expect(used.filter((s) => !steps.includes(s))).toEqual([]);
  });
  it('have unique ids, and a clip only shows steps of the lesson', () => {
    const ids = lessons.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(clips.filter((s) => !lessons.some((l) => l.steps.includes(s)))).toEqual([]);
  });
  it('each have their clip', () => {
    const missing = lessons.filter((l) => {
      try {
        return !readFileSync(join(dir, '..', '..', 'public', 'tutorials', `${l.id}.mp4`)).length;
      } catch {
        return true;
      }
    });
    expect(missing.map((l) => l.id)).toEqual([]);
  });
});
