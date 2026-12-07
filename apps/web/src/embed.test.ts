import { describe, expect, it } from 'vitest';
import { fullAppUrl, parseEmbedOptions } from './embed';

describe('embed options', () => {
  it('reads flags and values', () => {
    expect(parseEmbedOptions('?embed&sample=Caffeine&style=Space-Fill&spin&bg=fff')).toEqual({ embed: true, sample: 'Caffeine', style: 'spacefill', spin: true, background: '#fff', bare: false });
  });
  it('ignores bad values and false flags', () => {
    expect(parseEmbedOptions('?embed=0&style=glitter&bg=red;}')).toEqual({ embed: false, sample: undefined, style: undefined, spin: false, background: undefined, bare: false });
  });
  it('reads the bare flag for a page-driven viewer', () => {
    expect(parseEmbedOptions('?embed&bare').bare).toBe(true);
  });
  it('builds the full-app link', () => {
    expect(fullAppUrl('https://x.app/?embed&bare&sample=water&spin')).toBe('https://x.app/?sample=water');
  });
});
