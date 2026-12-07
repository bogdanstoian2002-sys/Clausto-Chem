import { describe, expect, it } from 'vitest';
import { energySpan, eyring, formatDuration, formatRate, highestBarrier } from './kinetics';

describe('kinetics from a free-energy profile', () => {
  it('turns a barrier into a rate (Eyring)', () => {
    // kT/h at room temperature is 6.21×10¹² s⁻¹; 1.364 kcal/mol is a factor of 10
    expect(eyring(0)).toBeCloseTo(6.2124e12, -9);
    expect(eyring(1.3642) / eyring(0)).toBeCloseTo(0.1, 3);
    // 23 kcal/mol is a half-life of a couple of hours at room temperature
    const k = eyring(23);
    expect(Math.log(2) / k).toBeGreaterThan(3600);
    expect(Math.log(2) / k).toBeLessThan(4 * 3600);
    expect(eyring(23, 350)).toBeGreaterThan(k);
  });

  it('formats times and rates', () => {
    expect(formatDuration(7.94)).toBe('7.9 s');
    expect(formatDuration(190)).toBe('3.2 min');
    expect(formatDuration(5 * 86400)).toBe('5 days');
    expect(formatDuration(0.0042)).toBe('4.2 ms');
    expect(formatDuration(3e4 * 365.25 * 86400)).toBe('3×10⁴ years');
    expect(formatRate(0.0876)).toBe('0.088 s⁻¹');
    expect(formatRate(1.2e-5)).toBe('1.2×10⁻⁵ s⁻¹');
  });

  it('finds the highest climb to a later transition state', () => {
    // R 0, TS1 15, I -5, TS2 12, P -10: from I to TS2 is 17, more than R to TS1
    expect(highestBarrier([0, 15, -5, 12, -10], [false, true, false, true, false])).toEqual({ barrier: 17, from: 2, ts: 3 });
    expect(highestBarrier([0, -3], [false, false])).toBeNull();
  });

  it('gives the energy span and turnover frequency of a cycle', () => {
    // Kozuch and Shaik's case: the TDTS comes before the TDI, so the next turn adds ΔGr
    // I0 0, TS1 20, I1 -25, TS2 -5, I0+P -15
    const s = energySpan([0, 20, -25, -5, -15], [false, true, false, true, false])!;
    expect(s.reaction).toBe(-15);
    expect([s.tdi, s.tdts]).toEqual([2, 1]);
    expect(s.span).toBe(30); // 20 - (-25) - 15
    expect(s.tof).toBeCloseTo(eyring(30), 20);
    // TDTS after TDI: plain difference
    const t = energySpan([0, 10, -8, 14, -5], [false, true, false, true, false])!;
    expect([t.tdi, t.tdts, t.span]).toEqual([2, 3, 22]);
    expect(energySpan([0, -1], [false, false])).toBeNull();
  });
});
