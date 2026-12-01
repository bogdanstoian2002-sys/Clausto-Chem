import * as THREE from 'three';

/** GaussView's potential colours: red at −range (electron rich), through yellow and green, to blue at +range. */
export function rainbow(value: number, range: number, out: THREE.Color): THREE.Color {
  const x = Math.min(1, Math.max(0, (value + range) / (2 * range)));
  return out.setHSL((x * 240) / 360, 0.85, 0.5, THREE.SRGBColorSpace);
}

/**
 * The range to colour a second grid with. A negative one runs {@link rainbow} the other way, which is what an NCI
 * plot wants: blue where the interaction binds (sign(λ₂)ρ negative), green at van der Waals contact, red at a
 * clash. A potential keeps the usual direction, red where it is negative.
 */
export const rampRange = (g: { range: number; ramp?: 'potential' | 'nci' }) => (g.ramp === 'nci' ? -g.range : g.range);
