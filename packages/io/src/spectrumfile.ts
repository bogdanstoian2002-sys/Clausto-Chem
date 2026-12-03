/**
 * Measured spectra, so a calculated one can be laid over the real thing. Two formats cover almost everything a
 * spectrometer or a database hands out:
 *
 * - **JCAMP-DX** (`.jdx`, `.dx`), the IUPAC exchange format every FT-IR, UV-Vis and NMR instrument writes and what
 *   NIST, SDBS and Wiley hand out. Its compressions (PAC, SQZ, DIF, DUP) pack the y values into letters, which is
 *   why a .jdx file looks like line noise, and are read here.
 * - **Two columns of numbers** (`.csv`, `.tsv`, `.txt`, `.dpt`): x and y, with or without a header line.
 *
 * Only what is needed to draw the curve and know what its axes mean is read; the instrument's own metadata is left.
 */

export type SpectrumKind = 'ir' | 'uv' | 'nmr' | 'raman' | 'unknown';

export interface MeasuredSpectrum {
  /** The points, x ascending. */
  points: [number, number][];
  /** 'ir' (cm⁻¹), 'uv' (nm), 'nmr' (ppm), 'raman' (cm⁻¹ shift), or unknown. */
  kind: SpectrumKind;
  /** As the file writes them: '1/CM', 'NANOMETERS', 'PPM'… */
  xUnits: string;
  yUnits: string;
  /** True when a smaller y means a stronger band (transmittance, reflectance), so the curve has to be turned over. */
  transmittance: boolean;
  title: string;
  source: 'jcamp' | 'table';
}

const XUNIT_KIND: [RegExp, SpectrumKind][] = [
  [/1\/CM|CM-1|WAVENUM/i, 'ir'],
  [/NANOMET|^NM$|WAVELENGTH/i, 'uv'],
  [/PPM|^HZ$|SHIFT/i, 'nmr'],
  [/MICROMET|^UM$/i, 'ir'],
];

/** What the file says it is; the x units decide when the data type does not. */
function kindOf(dataType: string, xUnits: string, yUnits: string): SpectrumKind {
  if (/RAMAN/i.test(dataType)) return 'raman';
  if (/INFRARED|\bIR\b/i.test(dataType)) return 'ir';
  if (/UV|VISIBLE/i.test(dataType)) return 'uv';
  if (/NMR/i.test(dataType)) return 'nmr';
  for (const [re, kind] of XUNIT_KIND) if (re.test(xUnits)) return kind;
  if (/ABSORB|TRANSMIT/i.test(yUnits) && /1\/CM/i.test(xUnits)) return 'ir';
  return 'unknown';
}

/* ---------- JCAMP-DX ---------- */

/**
 * One line of a compressed JCAMP-DX table into numbers. The first value is x; the rest are y, in one of:
 * - AFFN: plain numbers, separated by spaces or commas.
 * - PAC: numbers run together, a sign starting each.
 * - SQZ: the first digit becomes a letter, @ A-I for +0-9 and a-i for −1-−9 (@ is +0).
 * - DIF: like SQZ but the value is the difference from the one before: % J-R for +0-9, j-r for −1-−9.
 * - DUP: S-Z and s repeat the value before, 1 to 9 times and more.
 *
 * `dif` says whether any value on the line was a difference, which decides whether its first y is the check copy of
 * the line before's last one (DIF) or a real point that happens to have the same value (a flat baseline in AFFN).
 */
export function decodeJcampLine(line: string): { x: number; y: number[]; dif: boolean } {
  const out: number[] = [];
  let dif = false; // the last value read was a difference, so it adds to the one before
  let anyDif = false; // any difference at all on this line, which makes it a DIF line
  let i = 0;
  const SQZ = '@ABCDEFGHI';
  const NSQZ = 'abcdefghi';
  const DIF = '%JKLMNOPQR';
  const NDIF = 'jklmnopqr';
  const DUP = 'STUVWXYZs';
  while (i < line.length) {
    const ch = line[i];
    if (ch === ' ' || ch === ',' || ch === '\t') {
      i++;
      continue;
    }
    if (ch === '$' && line[i + 1] === '$') break; // a comment runs to the end of the line
    // a duplicate repeats the value just read
    if (DUP.includes(ch)) {
      let digits = String(DUP.indexOf(ch) + 1);
      i++;
      while (i < line.length && /\d/.test(line[i])) digits += line[i++];
      // the count includes the value already there, so S (1) adds nothing and T (2) adds one more
      const times = Number(digits) - 1;
      if (!out.length) continue;
      // after a difference it is the step that repeats, so the series carries on; otherwise the value repeats
      const step = dif && out.length >= 2 ? out.at(-1)! - out.at(-2)! : 0;
      for (let k = 0; k < times; k++) out.push(out.at(-1)! + step);
      continue;
    }
    let sign = 1;
    let head = '';
    let kind: 'plain' | 'dif' = 'plain';
    if (SQZ.includes(ch)) head = String(SQZ.indexOf(ch));
    else if (NSQZ.includes(ch)) {
      head = String(NSQZ.indexOf(ch) + 1);
      sign = -1;
    } else if (DIF.includes(ch)) {
      head = String(DIF.indexOf(ch));
      kind = 'dif';
    } else if (NDIF.includes(ch)) {
      head = String(NDIF.indexOf(ch) + 1);
      sign = -1;
      kind = 'dif';
    } else if (ch === '+' || ch === '-') {
      sign = ch === '-' ? -1 : 1;
    } else if (/[\d.]/.test(ch)) head = ch;
    else {
      i++;
      continue; // anything else (a stray letter) is skipped rather than throwing the line away
    }
    i++;
    let rest = '';
    while (i < line.length && /[\d.eE+-]/.test(line[i])) {
      // a sign after a digit starts the next number (PAC), unless it is an exponent's
      if ((line[i] === '+' || line[i] === '-') && !/[eE]/.test(line[i - 1])) break;
      rest += line[i++];
    }
    const value = sign * Number(`${head}${rest}` || '0');
    if (!Number.isFinite(value)) continue;
    if (kind === 'dif' && out.length) {
      out.push(out.at(-1)! + value);
      dif = true;
      anyDif = true;
    } else {
      out.push(value);
      dif = false;
    }
  }
  const x = out.shift() ?? Number.NaN;
  return { x, y: out, dif: anyDif };
}

/** Read a JCAMP-DX file. Throws when it holds no data table. */
export function parseJcamp(text: string): MeasuredSpectrum {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const meta: Record<string, string> = {};
  let dataStart = -1;
  let form = '';
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*##\s*([^=]+?)\s*=\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const key = m[1].replace(/[\s_-]/g, '').toUpperCase();
    if (key === 'XYDATA' || key === 'XYPOINTS' || key === 'PEAKTABLE' || key === 'DATATABLE') {
      form = `${key}:${m[2].trim()}`;
      dataStart = i + 1;
      break;
    }
    meta[key] = m[2].trim();
  }
  if (dataStart < 0) throw new Error('This JCAMP file holds no ##XYDATA, ##XYPOINTS or ##PEAK TABLE block.');

  const num = (k: string, fallback: number) => {
    const v = Number.parseFloat(meta[k] ?? '');
    return Number.isFinite(v) ? v : fallback;
  };
  const xFactor = num('XFACTOR', 1);
  const yFactor = num('YFACTOR', 1);
  const xUnits = meta.XUNITS ?? '';
  const yUnits = meta.YUNITS ?? '';
  const pairs = /XYPOINTS|PEAKTABLE/.test(form) || /\(XY\.\.XY\)/i.test(form);

  const points: [number, number][] = [];
  if (pairs) {
    // "x,y x,y" or "x,y; x,y", one or many to a line
    for (let i = dataStart; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*##/.test(line)) break;
      for (const part of line.split(/[;\s]+/)) {
        const [xs, ys] = part.split(',');
        const x = Number.parseFloat(xs);
        const y = Number.parseFloat(ys);
        if (Number.isFinite(x) && Number.isFinite(y)) points.push([x * xFactor, y * yFactor]);
      }
    }
  } else {
    // (X++(Y..Y)): each line starts with its own x, and the y values follow at an even spacing
    const firstX = num('FIRSTX', Number.NaN) * xFactor;
    const lastX = num('LASTX', Number.NaN) * xFactor;
    const nPoints = num('NPOINTS', Number.NaN);
    const delta = Number.isFinite(firstX) && Number.isFinite(lastX) && nPoints > 1 ? (lastX - firstX) / (nPoints - 1) : Number.NaN;
    let previous: number | undefined;
    for (let i = dataStart; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*##/.test(line)) break;
      if (!line.trim()) continue;
      const { x, y, dif } = decodeJcampLine(line);
      if (!Number.isFinite(x) || !y.length) continue;
      const x0 = x * xFactor;
      // A DIF line repeats the last y of the line before as its own first value: drop it when it agrees. Only a DIF
      // line does that — in plain numbers or SQZ, two equal values in a row are a flat baseline and both are real.
      const start = dif && previous !== undefined && Math.abs(y[0] * yFactor - previous) < 1e-9 && points.length ? 1 : 0;
      const step = Number.isFinite(delta) ? delta : 1;
      for (let k = start; k < y.length; k++) points.push([x0 + (k - start + (start ? 1 : 0)) * step, y[k] * yFactor]);
      previous = y.at(-1)! * yFactor;
    }
  }
  if (points.length < 2) throw new Error('No data points could be read out of this JCAMP file.');
  points.sort((a, b) => a[0] - b[0]);
  return {
    points,
    kind: kindOf(meta.DATATYPE ?? '', xUnits, yUnits),
    xUnits,
    yUnits,
    transmittance: /TRANSMIT|REFLECT/i.test(yUnits),
    title: meta.TITLE ?? '',
    source: 'jcamp',
  };
}

/* ---------- two columns of numbers ---------- */

/** Read a .csv, .tsv, .txt or .dpt of x and y, with or without a header. */
export function parseSpectrumTable(text: string, name = ''): MeasuredSpectrum {
  const points: [number, number][] = [];
  let header = '';
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const parts = line.split(/[,;\t]|\s{1,}/).filter(Boolean);
    if (parts.length < 2) continue;
    const x = Number.parseFloat(parts[0]);
    const y = Number.parseFloat(parts[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      if (!points.length && !header) header = line;
      continue;
    }
    points.push([x, y]);
  }
  if (points.length < 2) throw new Error('No two columns of numbers were found in this file.');
  points.sort((a, b) => a[0] - b[0]);
  // the header, or the range itself, says what the x axis is
  const span = points.at(-1)![0] - points[0][0];
  const guessed = /cm-?1|wavenum/i.test(header) || (points[0][0] > 200 && points.at(-1)![0] < 5000 && span > 300) ? 'ir' : /\bnm\b|wavelength/i.test(header) ? 'uv' : /ppm|shift/i.test(header) ? 'nmr' : points.at(-1)![0] <= 20 && points[0][0] >= -5 ? 'nmr' : 'unknown';
  return {
    points,
    kind: guessed,
    xUnits: header || '',
    yUnits: header || '',
    transmittance: /transmit|%\s*t\b/i.test(header),
    title: name.replace(/\.[^.]+$/, ''),
    source: 'table',
  };
}

/** Read a measured spectrum by file name: JCAMP-DX for .jdx/.dx/.jcm, two columns for anything else. */
export function parseSpectrumFile(name: string, text: string): MeasuredSpectrum {
  if (/\.(jdx|dx|jcm|jcamp)$/i.test(name) || /^\s*##TITLE\s*=/im.test(text)) return parseJcamp(text);
  return parseSpectrumTable(text, name);
}

/**
 * The measured curve scaled to the same height as a calculated one, and turned the right way up when it is
 * transmittance: the two are on different, arbitrary scales, so only the shape can be compared.
 */
export function normalizeSpectrum(s: MeasuredSpectrum, height = 1): [number, number][] {
  const ys = s.points.map((p) => p[1]);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const span = hi - lo || 1;
  return s.points.map(([x, y]) => [x, (height * (s.transmittance ? hi - y : y - lo)) / span]);
}

/**
 * A signed measurement (circular dichroism) scaled to ±`height`. Unlike `normalizeSpectrum`, the baseline is left
 * where it is: for CD, zero is a real place and which side of it a band falls on *is* the measurement.
 */
export function normalizeSigned(s: MeasuredSpectrum, height = 1): [number, number][] {
  const top = Math.max(...s.points.map((p) => Math.abs(p[1]))) || 1;
  return s.points.map(([x, y]) => [x, (height * y) / top]);
}

/** The measured value at `x`, by straight-line interpolation; 0 outside the range the file covers. */
export function sampleSpectrum(points: [number, number][], x: number): number {
  if (!points.length || x < points[0][0] || x > points.at(-1)![0]) return 0;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= x) lo = mid;
    else hi = mid;
  }
  const [x0, y0] = points[lo];
  const [x1, y1] = points[hi];
  return x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}
