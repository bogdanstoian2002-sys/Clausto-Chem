import { describe, expect, it } from 'vitest';
import { fmtIso, parseIso } from './isoValue';

describe('typed isovalues', () => {
  it('reads the usual ways of writing a small number', () => {
    expect(parseIso('0.02')).toBe(0.02);
    expect(parseIso('1e-4')).toBe(1e-4);
    expect(parseIso(' 10^-4 ')).toBe(1e-4);
    expect(parseIso('1×10^-4')).toBe(1e-4);
    expect(parseIso('4x10−4')).toBeCloseTo(4e-4, 15);
    expect(parseIso('±0,020')).toBe(0.02);
    expect(parseIso('-0.05')).toBe(0.05);
  });
  it('refuses what is not a number in range', () => {
    expect(parseIso('')).toBeNull();
    expect(parseIso('abc')).toBeNull();
    expect(parseIso('0')).toBeNull();
    expect(parseIso('2')).toBeNull();
    expect(parseIso('1e-7')).toBeNull();
  });
  it('shows what it reads back', () => {
    expect(parseIso(fmtIso(0.02))).toBe(0.02);
    expect(parseIso(fmtIso(4e-4))).toBe(4e-4);
  });
});
