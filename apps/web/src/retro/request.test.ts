import { describe, expect, it } from 'vitest';
import { DEFAULT_RETRO_OPTIONS } from './files';
import { EXAMPLE_ROUTE } from './example';
import { chatLink, chatPrompt, claudeLink, mainPiece, nameFromFile, retroPrompt, routeFromReply } from './request';

describe('the retrosynthesis request', () => {
  it('names the target after the tab, unless Clausto made the name up', () => {
    expect(nameFromFile('aspirin.gjf')).toBe('aspirin');
    expect(nameFromFile('my_ligand_3.xyz')).toBe('my ligand 3');
    expect(nameFromFile('untitled.gjf')).toBe('');
    expect(nameFromFile('untitled-4.gjf')).toBe('');
  });

  it('takes the biggest of several molecules as the target', () => {
    expect(mainPiece('CCO')).toEqual({ smiles: 'CCO', pieces: 1 });
    expect(mainPiece('O.CC(=O)Oc1ccccc1C(=O)O')).toEqual({ smiles: 'CC(=O)Oc1ccccc1C(=O)O', pieces: 2 });
    expect(mainPiece('[Na+].CC(=O)[O-]').smiles).toBe('CC(=O)[O-]');
  });

  it('says what to make and what the user already chose', () => {
    const p = retroPrompt({ smiles: 'CC(=O)Oc1ccccc1C(=O)O', name: 'aspirin' }, { ...DEFAULT_RETRO_OPTIONS, output: 'scheme' });
    expect(p).toContain('aspirin, SMILES CC(=O)Oc1ccccc1C(=O)O');
    expect(p).toContain("don't ask again");
    expect(p).toContain('show_retrosynthesis');
    expect(retroPrompt({ smiles: 'CCO', name: ' ' }, DEFAULT_RETRO_OPTIONS)).toContain('Target: SMILES CCO');
  });

  it('opens a new chat in the Claude app with only encoded characters after q=', () => {
    const url = claudeLink('Plan a route for C#N & [Na+]\nnow');
    expect(url.startsWith('claude://claude.ai/new?q=')).toBe(true);
    // the desktop app refuses anything outside encodeURIComponent's alphabet
    expect(url.slice('claude://claude.ai/new?q='.length)).toMatch(/^[A-Za-z0-9\-_.!~*'()%]+$/);
    expect(decodeURIComponent(url.split('q=')[1])).toBe('Plan a route for C#N & [Na+]\nnow');
  });

  it('a chat request (the website) carries the coordinates, the rules and the block to answer with', () => {
    const xyz = '3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n';
    const p = chatPrompt({ smiles: 'O', name: 'water', xyz, charge: 0, multiplicity: 1 }, DEFAULT_RETRO_OPTIONS);
    expect(p).toContain('water, SMILES O');
    expect(p).toContain('H 0.96 0 0');
    expect(p).toMatch(/Balance every step/);
    expect(p).toContain('"mapped"');
    expect(p).toMatch(/Check the literature: search the web/);
    expect(p).toContain('"literature"');
    expect(chatPrompt({ smiles: 'O', name: '' }, { ...DEFAULT_RETRO_OPTIONS, literature: false })).toMatch(/Quick estimate: do not search/);
    expect(p).toContain('```json');
    expect(chatLink(p).startsWith('https://claude.ai/new?q=')).toBe(true);
    expect(chatLink('x'.repeat(20_000))).toBe('https://claude.ai/new');
  });

  it("reads the route back out of Claude's whole answer, or says what to paste", () => {
    const answer = `Here is a route.\n\n\`\`\`json\n${JSON.stringify(EXAMPLE_ROUTE, null, 2)}\n\`\`\`\n\nStep 1 reduces the nitro group...`;
    const r = routeFromReply(answer);
    expect(r.target.smiles).toBe(EXAMPLE_ROUTE.target.smiles);
    expect(r.steps).toHaveLength(3);
    // the bare JSON works too
    expect(routeFromReply(JSON.stringify(EXAMPLE_ROUTE)).steps).toHaveLength(3);
    expect(() => routeFromReply('Sorry, I cannot help with that.')).toThrow(/No route found/);
    expect(() => routeFromReply('{"target":{"smiles":"C"},"steps":[{"reactants":[]}]}')).toThrow(/Step 1/);
  });
});
