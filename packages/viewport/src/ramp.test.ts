import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { rainbow, rampRange } from './ramp';

/** The hue in degrees, which is what the ramp actually decides. */
const hue = (value: number, range: number) => {
  const hsl = { h: 0, s: 0, l: 0 };
  rainbow(value, range, new THREE.Color()).getHSL(hsl, THREE.SRGBColorSpace);
  return Math.round(hsl.h * 360);
};

describe('the colours of a mapped grid', () => {
  it('puts a potential red where it is negative and blue where it is positive, as GaussView does', () => {
    expect(hue(-0.05, 0.05)).toBe(0);
    expect(hue(0, 0.05)).toBe(120);
    expect(hue(0.05, 0.05)).toBe(240);
    expect(rampRange({ range: 0.05 })).toBe(0.05);
    expect(rampRange({ range: 0.05, ramp: 'potential' })).toBe(0.05);
  });

  it('runs an NCI plot the other way: blue binds, green is contact, red is a clash', () => {
    const r = rampRange({ range: 0.05, ramp: 'nci' });
    expect(r).toBe(-0.05);
    // a hydrogen bond has sign(λ₂)ρ well negative and comes out blue; a clash is positive and comes out red
    expect(hue(-0.04, r)).toBeGreaterThan(180);
    expect(hue(0, r)).toBe(120);
    expect(hue(0.04, r)).toBeLessThan(60);
    // the benzene ring centre, +0.02 a.u., is in the warm half rather than the cyan the potential ramp gives it
    expect(hue(0.02, r)).toBeLessThan(100);
    expect(hue(0.02, 0.05)).toBeGreaterThan(140);
  });
});
