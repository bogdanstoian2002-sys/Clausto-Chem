import type { RetroRoute } from '@clausto/chem';

/** A worked route to show the route window without Claude: lidocaine in three steps, the textbook way. */
export const EXAMPLE_ROUTE: RetroRoute = {
  target: { smiles: 'CCN(CC)CC(=O)Nc1c(C)cccc1C', name: 'lidocaine' },
  // the textbook route: shown without the quick-estimate caption, whatever the user picked
  literature: 'checked',
  steps: [
    {
      reactants: [
        { smiles: 'Cc1cccc(C)c1[N+](=O)[O-]', name: '2,6-dimethylnitrobenzene' },
        { smiles: '[H][H]', count: 3, draw: false },
      ],
      products: [{ smiles: 'Cc1cccc(C)c1N', name: '2,6-dimethylaniline' }, { smiles: 'O', count: 2 }],
      reagents: 'H2 (1 atm), Pd/C',
      conditions: 'EtOH, rt',
      name: 'nitro reduction',
    },
    {
      reactants: [{ smiles: 'Cc1cccc(C)c1N' }, { smiles: 'ClCC(=O)Cl', name: 'chloroacetyl chloride' }],
      products: [{ smiles: 'Cc1cccc(C)c1NC(=O)CCl', name: '2-chloro-N-(2,6-dimethylphenyl)acetamide' }, { smiles: 'Cl' }],
      reagents: 'NaOAc, AcOH',
      conditions: '0 °C → rt',
      name: 'amide formation',
      mapped: '[CH3:1][c:2]1[cH:3][cH:4][cH:5][c:6]([CH3:7])[c:8]1[NH2:9].[Cl:10][CH2:11][C:12](=[O:13])[Cl:14]>>[CH3:1][c:2]1[cH:3][cH:4][cH:5][c:6]([CH3:7])[c:8]1[NH:9][C:12](=[O:13])[CH2:11][Cl:10].[ClH:14]',
    },
    {
      reactants: [{ smiles: 'Cc1cccc(C)c1NC(=O)CCl' }, { smiles: 'CCNCC', name: 'diethylamine' }],
      products: [{ smiles: 'CCN(CC)CC(=O)Nc1c(C)cccc1C' }, { smiles: 'Cl' }],
      reagents: 'K2CO3',
      conditions: 'toluene, reflux',
      name: 'SN2 amination',
      mapped: '[Cl:1][CH2:2][C:3](=[O:4])[NH:5][c:6]1[c:7]([CH3:8])[cH:9][cH:10][cH:11][c:12]1[CH3:13].[CH3:14][CH2:15][NH:16][CH2:17][CH3:18]>>[CH3:14][CH2:15][N:16]([CH2:17][CH3:18])[CH2:2][C:3](=[O:4])[NH:5][c:6]1[c:7]([CH3:8])[cH:9][cH:10][cH:11][c:12]1[CH3:13].[ClH:1]',
    },
  ],
};
