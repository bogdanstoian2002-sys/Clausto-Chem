import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { logFromTrajectory, parseGaussianLog, readTrajectory } from '@clausto/io';
import { relative } from '@clausto/core';
import { surfaceOf } from './surface';

const fixture = (name: string) => readFileSync(join(__dirname, '..', '..', '..', '..', 'packages', 'io', 'fixtures', name), 'utf8');

describe('the energy surface of a Gaussian scan', () => {
  it('reads a 2D relaxed scan from its two ModRedundant lines, the converged step of each point only', () => {
    const log = parseGaussianLog(fixture('scan2d-h3-synthetic.log'));
    expect(log.scans.length).toBe(2);
    const s = surfaceOf(log)!;
    expect(s.dims).toBe(2);
    expect([s.xs.length, s.ys.length]).toEqual([9, 9]);
    expect(s.points.length).toBe(81);
    expect(s.points.every((p) => log.frames[p.frame].optimized)).toBe(true);
    const ts = s.stationary.filter((p) => p.kind === 'saddle');
    expect(ts.length).toBe(1);
    expect(ts[0].x).toBeCloseTo(1.2, 2);
    expect(ts[0].y).toBeCloseTo(1.2, 2);
    expect(s.stationary.filter((p) => p.kind === 'minimum').map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).sort()).toEqual(['1.0,1.4', '1.4,1.0']);
  });

  it('keeps a 1D relaxed scan a curve, and an optimization no surface at all', () => {
    const scan = surfaceOf(parseGaussianLog(fixture('scan-h2-synthetic.log')))!;
    expect(scan.dims).toBe(1);
    expect(scan.points.length).toBe(4);
    expect(surfaceOf(parseGaussianLog(fixture('water-opt-freq.log')))).toBeNull();
  });
});

describe('the energy surface of an .xyz scan', () => {
  const open = (text: string) => surfaceOf(logFromTrajectory(readTrajectory(text), 'scan'));

  it('reads an ORCA relaxed scan written as .allxyz, with the energy on each comment line', () => {
    const frames = Array.from({ length: 9 }, (_, k) => {
      const r = 0.6 + 0.05 * k;
      const e = -1.1 + 0.5 * (r - 0.75) ** 2;
      return `2\nCoordinates from ORCA-job scan E ${e.toFixed(10)}\n  H 0.0 0.0 0.0\n  H 0.0 0.0 ${r.toFixed(4)}\n`;
    });
    const s = open(frames.join('>\n'))!;
    expect(s.dims).toBe(1);
    expect(s.points.length).toBe(9);
    expect(s.stationary.find((p) => p.kind === 'minimum')!.x).toBeCloseTo(0.75, 2);
  });

  it('finds the two valleys and the pass of the built-in H + H₂ surface, about 10 kcal/mol up', () => {
    const s = open(readFileSync(join(__dirname, '..', 'sample-files', 'h-h2-surface.xyz'), 'utf8'))!;
    expect([s.xs.length, s.ys.length]).toEqual([37, 37]);
    const ts = s.stationary.filter((p) => p.kind === 'saddle');
    expect(ts.length).toBe(1);
    expect(ts[0].x).toBeCloseTo(0.93, 1);
    expect(ts[0].y).toBeCloseTo(0.93, 1);
    // the valley floors run out to the edge of the scan, H₂ with the third atom far away
    const minima = s.stationary.filter((p) => p.kind === 'minimum' || p.kind === 'edge');
    expect(minima.length).toBeGreaterThanOrEqual(2);
    const barrier = relative(s, ts[0].energy, 'kcal');
    expect(barrier).toBeGreaterThan(9);
    expect(barrier).toBeLessThan(10.5);
  });
});
