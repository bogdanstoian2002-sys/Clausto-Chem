/**
 * The colour of an energy on the map: one hue, light for the valley floor and darker as the energy climbs, so the
 * valleys read as open ground and the walls as dark. The steps are a validated single-hue sequential ramp.
 */
const STEPS = ['#cce3fd', '#b6d5f8', '#9dc8f7', '#84b9f3', '#6aabf1', '#519ced', '#338ced', '#257de0', '#2370cd', '#1b64be', '#1757ac', '#0f4a96', '#0e3d7e'];
const RGB = STEPS.map((h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)) as [number, number, number]);

/** The ramp's colour at t (0 = the lowest energy, 1 = the top of the scale), as [r, g, b] 0–255. */
export function rampRgb(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (RGB.length - 1);
  const i = Math.min(RGB.length - 2, Math.floor(x));
  const f = x - i;
  return [0, 1, 2].map((k) => Math.round(RGB[i][k] + (RGB[i + 1][k] - RGB[i][k]) * f)) as [number, number, number];
}

export const rampCss = (t: number) => `rgb(${rampRgb(t).join(',')})`;

/** A contour line drawn on the ramp: dark on the light floor, light on the dark walls. */
export const contourInk = (t: number) => (t < 0.45 ? 'rgba(14,61,126,0.55)' : 'rgba(255,255,255,0.6)');
