import { describe, expect, it } from 'vitest';
import { decodeJcampLine, normalizeSpectrum, parseJcamp, parseSpectrumFile, parseSpectrumTable, sampleSpectrum } from './spectrumfile';

/** The compressions a JCAMP-DX file uses, as the standard writes them (McDonald & Wilks, Appl. Spectrosc. 1988). */
describe('JCAMP-DX compressions', () => {
  it('reads plain numbers (AFFN)', () => {
    expect(decodeJcampLine('500 12 13 14')).toEqual({ x: 500, y: [12, 13, 14], dif: false });
    expect(decodeJcampLine('500, 12, 13')).toEqual({ x: 500, y: [12, 13], dif: false });
  });

  it('reads numbers run together with their signs (PAC)', () => {
    expect(decodeJcampLine('500+12+13-14')).toEqual({ x: 500, y: [12, 13, -14], dif: false });
    // an exponent's sign is part of the number, not the start of the next one
    expect(decodeJcampLine('500 1.2E-3 4')).toEqual({ x: 500, y: [0.0012, 4], dif: false });
  });

  it('reads squeezed values (SQZ): the first digit is a letter, lower case for a minus', () => {
    // @=+0 A=+1 … I=+9, a=−1 … i=−9
    expect(decodeJcampLine('500 A2 B3 c4')).toEqual({ x: 500, y: [12, 23, -34], dif: false });
    expect(decodeJcampLine('500 @ I')).toEqual({ x: 500, y: [0, 9], dif: false });
  });

  it('reads differences (DIF): each value is added to the one before', () => {
    // % = +0, J = +1 … R = +9, j = −1 … r = −9
    expect(decodeJcampLine('500 A0 J K')).toEqual({ x: 500, y: [10, 11, 13], dif: true });
    expect(decodeJcampLine('500 B0 j')).toEqual({ x: 500, y: [20, 19], dif: true });
    expect(decodeJcampLine('500 A0 J5')).toEqual({ x: 500, y: [10, 25], dif: true });
  });

  it('reads duplicates (DUP): S..Z repeats the value before', () => {
    // the count includes the value already there: S is 1 (nothing added), T is 2, V is 4
    expect(decodeJcampLine('500 A0 S')).toEqual({ x: 500, y: [10], dif: false });
    expect(decodeJcampLine('500 A0 T')).toEqual({ x: 500, y: [10, 10], dif: false });
    expect(decodeJcampLine('500 A0 V')).toEqual({ x: 500, y: [10, 10, 10, 10], dif: false });
    // after a difference, a duplicate repeats the step, not the value
    expect(decodeJcampLine('500 A0 J T')).toEqual({ x: 500, y: [10, 11, 12], dif: true });
  });

  it('stops at a $$ comment', () => {
    expect(decodeJcampLine('500 1 2 $$ checkpoint 3 4')).toEqual({ x: 500, y: [1, 2], dif: false });
  });
});

const jcamp = (body: string, extra = '') => `##TITLE= Test spectrum
##JCAMP-DX= 4.24
##DATA TYPE= INFRARED SPECTRUM
##XUNITS= 1/CM
##YUNITS= TRANSMITTANCE
##XFACTOR= 1.0
##YFACTOR= 0.01
##FIRSTX= 400.0
##LASTX= 404.0
##NPOINTS= 5
${extra}##XYDATA= (X++(Y..Y))
${body}
##END=
`;

describe('a JCAMP-DX file', () => {
  it('reads an evenly spaced table and its factors, units and title', () => {
    const s = parseJcamp(jcamp('400 90 80 70 60 50'));
    expect(s.title).toBe('Test spectrum');
    expect(s.kind).toBe('ir');
    expect(s.xUnits).toBe('1/CM');
    expect(s.transmittance).toBe(true);
    expect(s.points.map(([x, y]) => [x, +y.toFixed(6)])).toEqual([
      [400, 0.9],
      [401, 0.8],
      [402, 0.7],
      [403, 0.6],
      [404, 0.5],
    ]);
  });

  it('reads the same spectrum written with SQZ and DIF', () => {
    const plain = parseJcamp(jcamp('400 90 80 70 60 50'));
    // 90 then four steps of −10, written as differences: I0 is +90 and j0 is −10
    const packed = parseJcamp(jcamp('400I0j0j0j0j0'));
    expect(packed.points.map((p) => [p[0], +p[1].toFixed(6)])).toEqual(plain.points.map((p) => [p[0], +p[1].toFixed(6)]));
  });

  it('drops the repeated y that a DIF line starts the next line with', () => {
    // 90 and then steps of −10, in two DIF lines; the second starts by repeating the last value of the first
    const s = parseJcamp(jcamp('400I0j0j0\n402G0j0j0'));
    expect(s.points.map((p) => [p[0], +(p[1] * 100).toFixed(3)])).toEqual([
      [400, 90],
      [401, 80],
      [402, 70],
      [403, 60],
      [404, 50],
    ]);
  });

  it('keeps a repeated value that is a flat baseline rather than a DIF check', () => {
    // in plain numbers two equal values in a row are two real points, so the 70 the second line starts with stays
    const s = parseJcamp(jcamp('400 90 80 70\n403 70 60 50').replace('##LASTX= 404.0', '##LASTX= 405.0').replace('##NPOINTS= 5', '##NPOINTS= 6'));
    expect(s.points.map((p) => +(p[1] * 100).toFixed(3))).toEqual([90, 80, 70, 70, 60, 50]);
  });

  it('reads an x,y peak table', () => {
    const s = parseJcamp(`##TITLE= Peaks
##DATA TYPE= INFRARED PEAK TABLE
##XUNITS= 1/CM
##YUNITS= ABSORBANCE
##PEAK TABLE= (XY..XY)
3300,0.52; 1710,0.98
1050,0.31
##END=
`);
    expect(s.points).toEqual([
      [1050, 0.31],
      [1710, 0.98],
      [3300, 0.52],
    ]);
    expect(s.transmittance).toBe(false);
    expect(s.kind).toBe('ir');
  });

  it('says so when there is no data block', () => {
    expect(() => parseJcamp('##TITLE= Nothing\n##END=\n')).toThrow(/no ##XYDATA/);
  });

  it('knows UV and NMR from their units', () => {
    const uv = parseJcamp('##TITLE= a\n##DATA TYPE= UV/VIS SPECTRUM\n##XUNITS= NANOMETERS\n##YUNITS= ABSORBANCE\n##PEAK TABLE= (XY..XY)\n250,1\n300,2\n##END=\n');
    expect(uv.kind).toBe('uv');
    const nmr = parseJcamp('##TITLE= b\n##DATA TYPE= NMR SPECTRUM\n##XUNITS= PPM\n##YUNITS= ARBITRARY UNITS\n##PEAK TABLE= (XY..XY)\n1.2,5\n7.3,9\n##END=\n');
    expect(nmr.kind).toBe('nmr');
  });
});

describe('two columns of numbers', () => {
  it('reads a csv with a header and sorts it', () => {
    const s = parseSpectrumTable('Wavenumber (cm-1),Transmittance (%)\n1800,45\n400,98\n1100,70\n', 'measured.csv');
    expect(s.points).toEqual([
      [400, 98],
      [1100, 70],
      [1800, 45],
    ]);
    expect(s.kind).toBe('ir');
    expect(s.transmittance).toBe(true);
    expect(s.title).toBe('measured');
  });

  it('reads tabs, semicolons and plain spaces, and skips comments', () => {
    expect(parseSpectrumTable('# a comment\n400\t1\n500\t2\n').points).toEqual([[400, 1], [500, 2]]);
    expect(parseSpectrumTable('400;1\n500;2\n').points).toEqual([[400, 1], [500, 2]]);
    expect(parseSpectrumTable('400 1\n500 2\n').points).toEqual([[400, 1], [500, 2]]);
  });

  it('guesses NMR from a small ppm range', () => {
    expect(parseSpectrumTable('0.5,1\n7.2,9\n').kind).toBe('nmr');
  });

  it('says so when there are no numbers', () => {
    expect(() => parseSpectrumTable('nothing here\nat all\n')).toThrow(/two columns/);
  });

  it('picks the reader from the file name, and from a ##TITLE line', () => {
    expect(parseSpectrumFile('x.jdx', jcamp('400 90 80 70 60 50')).source).toBe('jcamp');
    expect(parseSpectrumFile('x.txt', jcamp('400 90 80 70 60 50')).source).toBe('jcamp');
    expect(parseSpectrumFile('x.csv', '400,1\n500,2\n').source).toBe('table');
  });
});

describe('putting a measured curve beside a calculated one', () => {
  it('scales it to the same height and turns transmittance the right way up', () => {
    const t = parseSpectrumTable('cm-1,%T\n400,100\n500,50\n600,100\n');
    const n = normalizeSpectrum(t, 1);
    // the dip at 500 becomes the peak
    expect(n.map((p) => p[1])).toEqual([0, 1, 0]);
    const a = parseSpectrumTable('cm-1,absorbance\n400,0\n500,0.5\n600,0\n');
    expect(normalizeSpectrum(a, 2).map((p) => p[1])).toEqual([0, 2, 0]);
  });

  it('reads a value between two points, and nothing outside the range', () => {
    const p: [number, number][] = [[400, 0], [500, 10], [600, 0]];
    expect(sampleSpectrum(p, 450)).toBe(5);
    expect(sampleSpectrum(p, 500)).toBe(10);
    expect(sampleSpectrum(p, 399)).toBe(0);
    expect(sampleSpectrum(p, 601)).toBe(0);
  });
});
