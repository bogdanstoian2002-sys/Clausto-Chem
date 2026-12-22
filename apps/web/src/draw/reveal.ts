import { type Drawing, isCaptionLike, isCurved } from './model';
import { type Box, makeCtx } from './render';
import { boxOf, groupsOf } from './hit';

/**
 * The order a scheme builds itself up in (see animate.ts): structures, plus signs and arrows (with their reagents
 * and conditions) one by one as the scheme is read, row by row, left to right, mechanism arrows right after the
 * structure they push electrons on, then the caption and the legend. And the timeline that plays them.
 */

export type Effect = 'fade' | 'wipe' | 'appear';
export interface AnimOptions {
  effect: Effect;
  /** Seconds each new piece takes to come in. */
  enter: number;
  /** Seconds it then stays before the next one. */
  hold: number;
  /** Seconds the finished scheme stays at the end. */
  end: number;
}
export const DEFAULT_ANIM: AnimOptions = { effect: 'fade', enter: 0.45, hold: 0.55, end: 1.5 };

export interface RevealStep {
  ids: number[];
  /** Where it is (pt), for the wipe. */
  box: Box;
}

const cx = (b: Box) => (b.x0 + b.x1) / 2;
const cy = (b: Box) => (b.y0 + b.y1) / 2;
const within = (b: Box, x: number, y: number, pad: number) => x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad;

/** The pieces of the drawing in the order they come in. */
export function revealSteps(d: Drawing): RevealStep[] {
  const ctx = makeCtx(d);
  const L = ctx.L;
  const all = [...d.atoms, ...d.texts, ...d.arrows, ...d.shapes].map((o) => o.id);
  const texts = new Map(d.texts.map((t) => [t.id, t]));
  const arrows = new Map(d.arrows.map((a) => [a.id, a]));
  const shapes = new Map(d.shapes.map((s) => [s.id, s]));
  type U = { ids: number[]; box: Box; kind: 'structure' | 'plus' | 'curved' | 'bracket' | 'end' | 'other'; after?: U };
  const units: U[] = groupsOf(ctx, all).map((g) => {
    const id = g.ids[0];
    const box = boxOf(ctx, g.ids) ?? { x0: g.box.x0 * L, y0: g.box.y0 * L, x1: g.box.x1 * L, y1: g.box.y1 * L };
    const t = texts.get(id);
    const kind: U['kind'] = ctx.byId.has(id) ? 'structure' : shapes.get(id)?.kind === 'plus' ? 'plus' : shapes.has(id) ? 'bracket' : arrows.has(id) && isCurved(arrows.get(id)!.kind) ? 'curved' : t && isCaptionLike(t) ? 'end' : 'other';
    return { ids: [...g.ids], box, kind };
  });
  const structs = units.filter((u) => u.kind === 'structure');
  // brackets come in with what they hold; curved arrows just after the structure they start on
  for (const u of units) {
    if (u.kind === 'bracket') {
      const host = structs.find((s) => within(u.box, cx(s.box), cy(s.box), 0));
      if (host) {
        host.ids.push(...u.ids);
        u.ids = [];
      }
    } else if (u.kind === 'curved') {
      const a = arrows.get(u.ids[0])!;
      u.after = structs.find((s) => within(s.box, a.x1 * L, a.y1 * L, L * 0.6)) ?? structs.find((s) => within(s.box, a.x2 * L, a.y2 * L, L * 0.6));
    }
  }
  const flow = units.filter((u) => u.ids.length && u.kind !== 'end' && !(u.kind === 'curved' && u.after));
  // rows, top to bottom; left to right in each
  const rows: U[][] = [];
  for (const u of [...flow].sort((a, b) => cy(a.box) - cy(b.box))) {
    const row = rows.find((r) => {
      const y0 = Math.min(...r.map((x) => x.box.y0));
      const y1 = Math.max(...r.map((x) => x.box.y1));
      return u.box.y0 < y1 - 0.1 * L && u.box.y1 > y0 + 0.1 * L;
    });
    if (row) row.push(u);
    else rows.push([u]);
  }
  rows.sort((a, b) => Math.min(...a.map((x) => x.box.y0)) - Math.min(...b.map((x) => x.box.y0)));
  const out: RevealStep[] = [];
  for (const row of rows) {
    row.sort((a, b) => cx(a.box) - cx(b.box));
    let carry: U | null = null;
    for (const u of row) {
      // a plus sign comes in with the reactant after it
      if (u.kind === 'plus') {
        carry = u;
        continue;
      }
      const ids = [...(carry?.ids ?? []), ...u.ids];
      const box = carry ? { x0: Math.min(carry.box.x0, u.box.x0), y0: Math.min(carry.box.y0, u.box.y0), x1: Math.max(carry.box.x1, u.box.x1), y1: Math.max(carry.box.y1, u.box.y1) } : u.box;
      carry = null;
      out.push({ ids, box });
      // then its mechanism arrows, in the order they were drawn
      for (const c of units.filter((x) => x.kind === 'curved' && x.after === u)) out.push({ ids: c.ids, box: c.box });
    }
    if (carry) out.push({ ids: carry.ids, box: carry.box });
  }
  for (const u of units.filter((x) => x.kind === 'end').sort((a, b) => a.box.y0 - b.box.y0)) out.push({ ids: u.ids, box: u.box });
  return out;
}

/** The whole timeline in seconds. */
export const animLength = (n: number, o: AnimOptions) => n * (o.enter + o.hold) + o.end;

/** Which step is coming in at time t, and how far (0..1); step n means all are in. */
export function stepAt(t: number, n: number, o: AnimOptions): { k: number; p: number } {
  const per = o.enter + o.hold;
  const k = Math.min(n, Math.floor(t / per));
  if (k >= n) return { k: n, p: 1 };
  const p = o.effect === 'appear' ? 1 : Math.min(1, (t - k * per) / Math.max(0.01, o.enter));
  return { k, p };
}

