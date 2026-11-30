import { describe, expect, it } from 'vitest';
import { niceStep, niceTicks, tickDigits } from './chartTicks';

describe('chart ticks', () => {
  it('picks round steps', () => {
    expect(niceStep(10)).toBe(2);
    expect(niceStep(37)).toBe(10);
    expect(niceStep(23)).toBe(5);
    expect(niceStep(0.8)).toBeCloseTo(0.2, 12);
    expect(niceStep(150, 6)).toBe(20);
  });
  it('lists round values inside the range', () => {
    expect(niceTicks(0, 10)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceTicks(-1.3, 7.9)).toEqual([0, 2, 4, 6]);
    expect(niceTicks(1, 150, 6)).toEqual([20, 40, 60, 80, 100, 120, 140]);
    expect(niceTicks(3, 3)).toEqual([3]);
    expect(tickDigits(5)).toBe(0);
    expect(tickDigits(0.5)).toBe(1);
    expect(tickDigits(0.05)).toBe(2);
  });
});
