import type { RenderStyle } from '@clausto/viewport';

export interface EmbedOptions {
  /** Compact viewer for iframes: no side panel, no editing tools. */
  embed: boolean;
  /** Sample molecule to show first (case-insensitive name). */
  sample?: string;
  style?: RenderStyle;
  /** Turn slowly (good for a website header). */
  spin: boolean;
  /** Background colour (#rgb / #rrggbb) for the 3D view. */
  background?: string;
}

const STYLES: RenderStyle[] = ['ballstick', 'spacefill', 'tube', 'wireframe'];

/** Read embed options from a URL query string, e.g. ?embed&sample=caffeine&style=tube&spin&bg=ffffff */
export function parseEmbedOptions(search: string): EmbedOptions {
  const q = new URLSearchParams(search);
  const flag = (k: string) => q.has(k) && !/^(0|false|no)$/i.test(q.get(k) ?? '');
  const style = (q.get('style') ?? '').toLowerCase().replace(/[^a-z]/g, '') as RenderStyle;
  const bg = (q.get('bg') ?? '').replace(/^#/, '');
  return {
    embed: flag('embed'),
    sample: q.get('sample')?.trim() || undefined,
    style: STYLES.includes(style) ? style : undefined,
    spin: flag('spin'),
    background: /^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(bg) ? `#${bg}` : undefined,
  };
}

/** The same page without the embed flags, for "Open in Clausto". */
export function fullAppUrl(href: string): string {
  const u = new URL(href);
  for (const k of ['embed', 'spin', 'bg']) u.searchParams.delete(k);
  return u.toString();
}
