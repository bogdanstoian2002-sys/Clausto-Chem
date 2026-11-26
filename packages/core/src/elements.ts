/**
 * Element data: symbol, atomic number, mass (u), covalent radius (Å, Cordero 2008),
 * van der Waals radius (Å, Alvarez 2013 / Bondi) and CPK colour (Jmol scheme).
 * Dummy atoms (Gaussian `X` and `Bq`) use Z = 0.
 */
export interface ElementInfo {
  symbol: string;
  z: number;
  mass: number;
  covalentRadius: number;
  vdwRadius: number;
  color: string;
}

// symbol, Z, mass, rcov, rvdw, color
const RAW: [string, number, number, number, number, string][] = [
  ['H', 1, 1.008, 0.31, 1.2, '#ffffff'],
  ['He', 2, 4.0026, 0.28, 1.4, '#d9ffff'],
  ['Li', 3, 6.94, 1.28, 1.82, '#cc80ff'],
  ['Be', 4, 9.0122, 0.96, 1.53, '#c2ff00'],
  ['B', 5, 10.81, 0.84, 1.92, '#ffb5b5'],
  ['C', 6, 12.011, 0.76, 1.7, '#909090'],
  ['N', 7, 14.007, 0.71, 1.55, '#3050f8'],
  ['O', 8, 15.999, 0.66, 1.52, '#ff0d0d'],
  ['F', 9, 18.998, 0.57, 1.47, '#90e050'],
  ['Ne', 10, 20.18, 0.58, 1.54, '#b3e3f5'],
  ['Na', 11, 22.99, 1.66, 2.27, '#ab5cf2'],
  ['Mg', 12, 24.305, 1.41, 1.73, '#8aff00'],
  ['Al', 13, 26.982, 1.21, 1.84, '#bfa6a6'],
  ['Si', 14, 28.085, 1.11, 2.1, '#f0c8a0'],
  ['P', 15, 30.974, 1.07, 1.8, '#ff8000'],
  ['S', 16, 32.06, 1.05, 1.8, '#ffff30'],
  ['Cl', 17, 35.45, 1.02, 1.75, '#1ff01f'],
  ['Ar', 18, 39.948, 1.06, 1.88, '#80d1e3'],
  ['K', 19, 39.098, 2.03, 2.75, '#8f40d4'],
  ['Ca', 20, 40.078, 1.76, 2.31, '#3dff00'],
  ['Sc', 21, 44.956, 1.7, 2.15, '#e6e6e6'],
  ['Ti', 22, 47.867, 1.6, 2.11, '#bfc2c7'],
  ['V', 23, 50.942, 1.53, 2.07, '#a6a6ab'],
  ['Cr', 24, 51.996, 1.39, 2.06, '#8a99c7'],
  ['Mn', 25, 54.938, 1.39, 2.05, '#9c7ac7'],
  ['Fe', 26, 55.845, 1.32, 2.04, '#e06633'],
  ['Co', 27, 58.933, 1.26, 2.0, '#f090a0'],
  ['Ni', 28, 58.693, 1.24, 1.97, '#50d050'],
  ['Cu', 29, 63.546, 1.32, 1.96, '#c88033'],
  ['Zn', 30, 65.38, 1.22, 2.01, '#7d80b0'],
  ['Ga', 31, 69.723, 1.22, 1.87, '#c28f8f'],
  ['Ge', 32, 72.63, 1.2, 2.11, '#668f8f'],
  ['As', 33, 74.922, 1.19, 1.85, '#bd80e3'],
  ['Se', 34, 78.971, 1.2, 1.9, '#ffa100'],
  ['Br', 35, 79.904, 1.2, 1.85, '#a62929'],
  ['Kr', 36, 83.798, 1.16, 2.02, '#5cb8d1'],
  ['Rb', 37, 85.468, 2.2, 3.03, '#702eb0'],
  ['Sr', 38, 87.62, 1.95, 2.49, '#00ff00'],
  ['Y', 39, 88.906, 1.9, 2.32, '#94ffff'],
  ['Zr', 40, 91.224, 1.75, 2.23, '#94e0e0'],
  ['Nb', 41, 92.906, 1.64, 2.18, '#73c2c9'],
  ['Mo', 42, 95.95, 1.54, 2.17, '#54b5b5'],
  ['Tc', 43, 98, 1.47, 2.16, '#3b9e9e'],
  ['Ru', 44, 101.07, 1.46, 2.13, '#248f8f'],
  ['Rh', 45, 102.91, 1.42, 2.1, '#0a7d8c'],
  ['Pd', 46, 106.42, 1.39, 2.1, '#006985'],
  ['Ag', 47, 107.87, 1.45, 2.11, '#c0c0c0'],
  ['Cd', 48, 112.41, 1.44, 2.18, '#ffd98f'],
  ['In', 49, 114.82, 1.42, 1.93, '#a67573'],
  ['Sn', 50, 118.71, 1.39, 2.17, '#668080'],
  ['Sb', 51, 121.76, 1.39, 2.06, '#9e63b5'],
  ['Te', 52, 127.6, 1.38, 2.06, '#d47a00'],
  ['I', 53, 126.9, 1.39, 1.98, '#940094'],
  ['Xe', 54, 131.29, 1.4, 2.16, '#429eb0'],
  ['Cs', 55, 132.91, 2.44, 3.43, '#57178f'],
  ['Ba', 56, 137.33, 2.15, 2.68, '#00c900'],
  ['La', 57, 138.91, 2.07, 2.43, '#70d4ff'],
  ['Hf', 72, 178.49, 1.75, 2.23, '#4dc2ff'],
  ['Ta', 73, 180.95, 1.7, 2.22, '#4da6ff'],
  ['W', 74, 183.84, 1.62, 2.18, '#2194d6'],
  ['Re', 75, 186.21, 1.51, 2.16, '#267dab'],
  ['Os', 76, 190.23, 1.44, 2.16, '#266696'],
  ['Ir', 77, 192.22, 1.41, 2.13, '#175487'],
  ['Pt', 78, 195.08, 1.36, 2.13, '#d0d0e0'],
  ['Au', 79, 196.97, 1.36, 2.14, '#ffd123'],
  ['Hg', 80, 200.59, 1.32, 2.23, '#b8b8d0'],
  ['Tl', 81, 204.38, 1.45, 1.96, '#a6544d'],
  ['Pb', 82, 207.2, 1.46, 2.02, '#575961'],
  ['Bi', 83, 208.98, 1.48, 2.07, '#9e4fb5'],
];

export const DUMMY: ElementInfo = {
  symbol: 'X',
  z: 0,
  mass: 0,
  covalentRadius: 0.3,
  vdwRadius: 0.5,
  color: '#ff66ff',
};

const bySymbol = new Map<string, ElementInfo>();
const byZ = new Map<number, ElementInfo>();
for (const [symbol, z, mass, covalentRadius, vdwRadius, color] of RAW) {
  const info = { symbol, z, mass, covalentRadius, vdwRadius, color };
  bySymbol.set(symbol.toLowerCase(), info);
  byZ.set(z, info);
}

export const ELEMENTS: readonly ElementInfo[] = [...byZ.values()];

/** True for Gaussian dummy / ghost atom symbols. */
export function isDummySymbol(symbol: string): boolean {
  const s = symbol.toLowerCase();
  return s === 'x' || s === 'bq';
}

/** Look up an element by symbol (case-insensitive) or atomic number. */
export function element(symbolOrZ: string | number): ElementInfo | undefined {
  if (typeof symbolOrZ === 'number') return symbolOrZ === 0 ? DUMMY : byZ.get(symbolOrZ);
  if (isDummySymbol(symbolOrZ)) return { ...DUMMY, symbol: normalizeSymbol(symbolOrZ) };
  return bySymbol.get(symbolOrZ.toLowerCase());
}

/** "cl" -> "Cl", "BQ" -> "Bq", "x" -> "X". */
export function normalizeSymbol(symbol: string): string {
  if (!symbol) return symbol;
  return symbol[0].toUpperCase() + symbol.slice(1).toLowerCase();
}

/** English element names by atomic number (for search). */
export const ELEMENT_NAMES: Record<number, string> = {1: 'Hydrogen', 2: 'Helium', 3: 'Lithium', 4: 'Beryllium', 5: 'Boron', 6: 'Carbon', 7: 'Nitrogen', 8: 'Oxygen', 9: 'Fluorine', 10: 'Neon', 11: 'Sodium', 12: 'Magnesium', 13: 'Aluminium', 14: 'Silicon', 15: 'Phosphorus', 16: 'Sulfur', 17: 'Chlorine', 18: 'Argon', 19: 'Potassium', 20: 'Calcium', 21: 'Scandium', 22: 'Titanium', 23: 'Vanadium', 24: 'Chromium', 25: 'Manganese', 26: 'Iron', 27: 'Cobalt', 28: 'Nickel', 29: 'Copper', 30: 'Zinc', 31: 'Gallium', 32: 'Germanium', 33: 'Arsenic', 34: 'Selenium', 35: 'Bromine', 36: 'Krypton', 37: 'Rubidium', 38: 'Strontium', 39: 'Yttrium', 40: 'Zirconium', 41: 'Niobium', 42: 'Molybdenum', 43: 'Technetium', 44: 'Ruthenium', 45: 'Rhodium', 46: 'Palladium', 47: 'Silver', 48: 'Cadmium', 49: 'Indium', 50: 'Tin', 51: 'Antimony', 52: 'Tellurium', 53: 'Iodine', 54: 'Xenon', 55: 'Caesium', 56: 'Barium', 57: 'Lanthanum', 72: 'Hafnium', 73: 'Tantalum', 74: 'Tungsten', 75: 'Rhenium', 76: 'Osmium', 77: 'Iridium', 78: 'Platinum', 79: 'Gold', 80: 'Mercury', 81: 'Thallium', 82: 'Lead', 83: 'Bismuth'};
