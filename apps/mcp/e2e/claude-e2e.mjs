// End to end: Claude's side (an MCP client) -> the connector -> Clausto in a browser.
// Expects `pnpm build` to have run. Usage: node apps/mcp/e2e/claude-e2e.mjs [outDir]
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', '..', 'web', 'dist');
const outDir = process.argv[2];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const http = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(req.url.split('?')[0]);
    const p = join(dist, path === '/' ? 'index.html' : path);
    const body = await readFile(p);
    res.writeHead(200, { 'Content-Type': types[extname(p)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const port = http.address().port;

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};

const client = new Client({ name: 'e2e', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(here, '..', 'dist', 'clausto-connector.cjs')], stderr: 'pipe' }));
const tools = (await client.listTools()).tools;
check('connector lists the Clausto tools', tools.length >= 20 && tools.some((t) => t.name === 'add_atom'), `${tools.length} tools`);
check('connector sends the guide as instructions', /Atom numbers are 1-based/.test(client.getInstructions() ?? ''));
const guide = await client.readResource({ uri: 'clausto://guide' });
check('guide resource', /# Working in Clausto/.test(guide.contents[0].text));

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
  return { text: r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), image: r.content.find((c) => c.type === 'image'), isError: !!r.isError };
};

let r = await call('get_guide');
check('get_guide works before Clausto connects', !r.isError && /## Animations/.test(r.text));
r = await call('get_scene');
check('tells Claude how to connect when Clausto is not connected', r.isError && /Let Claude use Clausto/.test(r.text), r.text.slice(0, 80));

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:${port}/`);
await page.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
await page.getByRole('button', { name: 'Claude', exact: true }).click();
await page.getByRole('switch', { name: 'Let Claude use Clausto' }).click();
await page.getByText('Connected', { exact: true }).waitFor({ timeout: 15000 });
check('Clausto connects to the connector', true);
if (outDir) await page.screenshot({ path: join(outDir, 'claude-connected.png') });
await page.keyboard.press('Escape');

r = await call('get_scene');
check('get_scene describes the open molecule', /C9H8O4/.test(r.text) && /^1 C /m.test(r.text) && /Bonds/.test(r.text), r.text.split('\n')[0]);
check('get_scene gives the SMILES of the open molecule, for a retrosynthesis to start from', /^SMILES \(from the bonds and the 3D structure\): CC\(Oc1ccccc1C\(O\)=O\)=O$/m.test(r.text), (/^SMILES.*$/m.exec(r.text) ?? [''])[0]);

r = await call('new_molecule', { name: 'propanol' });
r = await call('add_atom', { element: 'C' });
check('add_atom C gives CH4', /Added C1/.test(r.text) && (await page.evaluate(() => window.clausto.getState().mol.atoms.length)) === 5, r.text);
r = await call('add_atom', { element: 'C', attach_to: 2 });
r = await call('get_scene');
const lastH = (txt) => Math.max(...[...txt.matchAll(/^(\d+) H /gm)].map((m) => +m[1]));
r = await call('add_atom', { element: 'C', attach_to: lastH(r.text) });
r = await call('get_scene');
r = await call('add_fragment', { name: 'hydroxyl', attach_to: lastH(r.text) });
r = await call('get_scene');
check('builds propanol from C, C, C and OH', /C3H8O/.test(r.text), r.text.split('\n')[0]);
r = await call('clean_geometry');
check('clean_geometry runs the force field', !r.isError, r.text.slice(0, 100));
const pill = page.getByRole('status').filter({ hasText: 'Claude ·' });
check('the view shows what Claude just did', (await pill.textContent())?.includes('Clean'), await pill.textContent());
if (outDir) await page.screenshot({ path: join(outDir, 'claude-pill.png') });
r = await call('get_scene');
const [c1, c2] = [...r.text.matchAll(/^(\d+) C /gm)].map((m) => +m[1]);
r = await call('measure', { atoms: [c1, c2] });
check('measure gives a sensible C–C bond', new RegExp(`Distance C${c1}–C${c2}: 1\\.5\\d`).test(r.text), r.text);
r = await call('set_geometry', { atoms: [c1, c2], value: 1.6 });
check('set_geometry sets the distance', /1\.6000 Å/.test(r.text), r.text);
r = await call('set_bond', { atoms: [c1, c2], order: 'double' });
check('set_bond makes a double bond', !r.isError && /double bond/.test(r.text), r.text);
r = await call('undo');
check('undo takes it back', !r.isError && /Undid 1 step/.test(r.text), r.text);
r = await call('undo');
r = await call('set_display', { background: '#ffffff', lighting: 'soft', material: 'glossy', labels: 'element' });
const disp = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('clausto.display.v1')); return `${d.background} ${d.lighting} ${d.material} ${d.labels}`; });
check('set_display changes the look', disp === '#ffffff soft glossy element', disp);
r = await call('view_image', { width: 640, view: 'front' });
check('view_image returns a PNG', r.image?.mimeType === 'image/png' && r.image.data.length > 5000, `${r.image?.data.length ?? 0} base64 chars`);
if (outDir && r.image) await writeFile(join(outDir, 'claude-view.png'), Buffer.from(r.image.data, 'base64'));
const frontView = r.image?.data;
r = await call('gaussian_job', { route: '#p B3LYP/def2SVP opt freq', multiplicity: 2 });
check('gaussian_job returns the .gjf and warns about the multiplicity', /#p B3LYP\/def2SVP opt freq/.test(r.text) && /cannot be a doublet/.test(r.text), r.text.split('\n')[0]);
await call('gaussian_job', { multiplicity: 1 });

r = await call('transform_atoms', { mirror_normal: [1, 0, 0] });
check('transform_atoms mirrors the molecule (its mirror image)', /^Mirrored \d+ atoms \(the mirror image of the molecule\)/.test(r.text), r.text);
await call('undo');
r = await call('keyframes', { action: 'add', time: 0 });
await call('transform_atoms', { rotate_axis: [0, 1, 0], rotate_degrees: 180 });
r = await call('keyframes', { action: 'add', time: 1 });
check('keyframes add', /#2 at 1 s/.test(r.text), r.text);
r = await call('play_animation', { source: 'keyframes' });
check('play_animation plays it', /Playing the keyframes animation/.test(r.text), r.text);
const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), call('export', { kind: 'mp4', source: 'keyframes', width: 640 })]);
check('export mp4 saves a video', dl.suggestedFilename() === 'propanol-keyframes.mp4', dl.suggestedFilename());
// Clausto behind the Claude app: the page counts as hidden and the browser stops animation frames
await page.evaluate(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  window.__raf = window.requestAnimationFrame;
  window.requestAnimationFrame = () => 0;
});
await page.waitForTimeout(300);
let t0 = Date.now();
r = await call('view_image', { width: 640, view: 'top' });
check('view_image works while Clausto is hidden, and shows the new view', r.image?.data.length > 5000 && r.image.data !== frontView && Date.now() - t0 < 15000, `${Date.now() - t0} ms`);
if (outDir && r.image) await writeFile(join(outDir, 'claude-view-hidden.png'), Buffer.from(r.image.data, 'base64'));
t0 = Date.now();
const [gif] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), call('export', { kind: 'gif', source: 'keyframes', width: 320 })]);
check('export gif works while Clausto is hidden', gif.suggestedFilename().endsWith('.gif') && Date.now() - t0 < 60000, `${gif.suggestedFilename()} in ${Date.now() - t0} ms`);
await page.evaluate(() => {
  delete document.hidden;
  window.requestAnimationFrame = window.__raf;
});
r = await call('select_atoms', { atoms: [99] });
check('bad atom numbers come back as a readable error', r.isError && /There is no atom 99/.test(r.text), r.text.slice(0, 60));
r = await call('load_sample', { name: 'Water' });
const tabsOf = (txt) => (/^Tabs: (.*)$/m.exec(txt)?.[1] ?? '').split(' · ');
let tabs = tabsOf(r.text);
check('opening a sample keeps the unsaved molecule in its own tab', !r.isError && /H2O/.test(r.text) && tabs.some((t) => /propanol\.gjf \(unsaved\)/.test(t)) && tabs.some((t) => /water\.gjf \(shown\)/.test(t)), tabs.join(' · '));
const propanolTab = tabs.findIndex((t) => t.includes('propanol.gjf')) + 1;
r = await call('switch_tab', { tab: propanolTab });
check('switch_tab goes back to it, edits intact', !r.isError && (await page.evaluate(() => window.clausto.getState().fileName)) === 'propanol.gjf' && /C3H8O/.test(r.text), r.text.split('\n')[1]);
const [gjf] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), call('export', { kind: 'gjf' })]);
r = await call('get_scene', { include_atoms: false });
check('after saving, the tab is no longer unsaved', gjf.suggestedFilename() === 'propanol.gjf' && tabsOf(r.text).some((t) => t === `${propanolTab} propanol.gjf (shown)`), tabsOf(r.text).join(' · '));
r = await call('new_molecule', { name: 'scratch' });
check('new_molecule opens an empty tab', !r.isError && (await page.evaluate(() => window.clausto.getState().mol.atoms.length)) === 0 && /scratch\.gjf \(shown\)/.test(r.text), r.text);
r = await call('switch_tab', { tab: 99 });
check('a wrong tab number lists the tabs', r.isError && /Tabs: /.test(r.text), r.text.slice(0, 80));
// orbitals from a checkpoint opened in Clausto: Claude picks the LUMO and sets the isovalue
r = await call('show_surface', { what: 'HOMO' });
check('show_surface without a checkpoint says how to get one', r.isError && /formchk/.test(r.text), r.text.slice(0, 80));
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'h2.fchk', mimeType: 'text/plain', buffer: await readFile(join(here, '..', '..', '..', 'packages', 'io', 'fixtures', 'h2-sto3g-synthetic.fchk')) });
await page.waitForSelector('.mo-ladder', { timeout: 10000 });
r = await call('show_surface', { what: 'LUMO', isovalue: 0.05 });
check('show_surface draws the LUMO from the .fchk and lists the orbitals', !r.isError && /Showing LUMO \(MO 2\) from h2\.fchk at isovalue ±0\.050/.test(r.text) && /HOMO \(MO 1\) -15\.73 eV, 2 e/.test(r.text), r.text.replace(/\n/g, ' / '));
r = await call('show_surface', { what: 'esp' });
check('show_surface esp colours the density by the potential', !r.isError && /Showing Electron density/.test(r.text) && /Coloured by the electrostatic potential \(MEP\): -?\d/.test(r.text), r.text.replace(/\n/g, ' / ').slice(0, 220));
r = await call('show_surface', { what: 'LUMO', isovalue: 0.05 });
r = await call('get_scene', { include_atoms: false });
check('get_scene mentions the surface', /Surface: LUMO \(MO 2\) from h2\.fchk at ±0\.050/.test(r.text), (/^Surface: .*$/m.exec(r.text) ?? [''])[0]);
const [show] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), call('export', { kind: 'glb', source: 'orbital', spin_seconds: 1, grow_seconds: 1 })]);
check('export glb of an orbital show (turn, the LUMO grows, turn)', show.suggestedFilename() === 'h2-orbital-show.glb', show.suggestedFilename());
// Retrosynthesis: the SMILES of what is drawn, the questions window, the route window and its .zip
const asking = call('ask_retrosynthesis_options', { target_name: 'N-methylacetamide' });
await page.locator('#retro-ask').waitFor({ timeout: 15000 });
await page.click('#retro-output-both');
await page.click('#retro-ready-yes');
await page.click('#retro-go');
r = await asking;
check('ask_retrosynthesis_options asks in Clausto and hands back the answer', /^The user chose: Scheme and XYZ files; every step checked against the literature; inputs ready to run for Gaussian/.test(r.text), r.text.split('\n')[0]);
r = await call('show_retrosynthesis', {
  target: { smiles: 'CC(=O)NC', name: 'N-methylacetamide' },
  steps: [
    {
      reactants: [{ smiles: 'CC(=O)Cl', name: 'acetyl chloride' }, { smiles: 'CN', name: 'methylamine' }],
      products: [{ smiles: 'CC(=O)NC' }, { smiles: 'Cl' }],
      reagents: 'Et3N',
      conditions: 'CH2Cl2, 0 °C',
      mapped: '[CH3:1][C:2](=[O:3])[Cl:4].[NH2:5][CH3:6]>>[CH3:1][C:2](=[O:3])[NH:5][CH3:6].[ClH:4]',
    },
  ],
});
check(
  'show_retrosynthesis draws and numbers the route, writes its files and returns a picture',
  !r.isError && r.image?.mimeType === 'image/png' && /- 1: acetyl chloride/.test(r.text) && /- 3: N-methylacetamide \(C3H7NO\), target/.test(r.text) && /Files: 4 structures, 4 inputs, 1 transition-state search,/.test(r.text),
  r.text.split('\n').find((l) => l.startsWith('Files')) ?? r.text.slice(0, 120),
);
await page.locator('#retro-scheme .retro-svg > svg').waitFor({ timeout: 15000 });
if (outDir) await page.screenshot({ path: join(outDir, 'claude-retrosynthesis.png') });
const [routeZip] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#retro-save')]);
check('the route window saves the scheme and files as one .zip', routeZip.suggestedFilename() === 'N-methylacetamide-route.zip', routeZip.suggestedFilename());
r = await call('show_retrosynthesis', { target: { smiles: 'CC(' }, steps: [{ reactants: [{ smiles: 'C1CC' }], products: [{ smiles: 'CC' }] }] });
check('show_retrosynthesis lists the SMILES it cannot read', r.isError && /step 1, reactant 1: "C1CC"/.test(r.text), r.text.slice(0, 160));
await page.keyboard.press('Escape');

// the 2D side: a scheme drawn by Claude, read back, changed, built in 3D and exported
r = await call('draw_scheme', {
  items: [
    { type: 'structure', smiles: 'CC(=O)c1ccccc1', number: '1' },
    { type: 'arrow', above: 'NaBH4', below: 'MeOH, 0 °C → rt, 2 h\n92%' },
    { type: 'structure', smiles: 'CC(O)c1ccccc1', number: '2' },
  ],
  caption: 'Scheme 1. Reduction of acetophenone.',
  name: 'reduction',
});
const drawn = await page.evaluate(() => ({ drawing: window.clausto.getState().drawing != null, name: window.clausto.getState().fileName, arrows: window.claustoDraw.getState().doc.arrows.length }));
check('draw_scheme opens a 2D drawing tab with the scheme and returns a picture', !r.isError && r.image?.mimeType === 'image/png' && drawn.drawing && drawn.name === 'reduction.c2d' && drawn.arrows === 1 && /2 structures, 1 arrow/.test(r.text), `${r.text.slice(0, 120)} ${JSON.stringify(drawn)}`);
r = await call('get_scene');
check('get_scene describes a drawing: structures with SMILES, arrows with their text', !r.isError && /a 2D drawing/.test(r.text) && /1\. compound 1 · C8H8O · SMILES/.test(r.text) && /1\. forward · over: "NaBH4"/.test(r.text), r.text.slice(0, 300));
r = await call('add_atom', { element: 'C' });
check('3D tools say the shown tab is a drawing', r.isError && /is a 2D drawing/.test(r.text), r.text.slice(0, 100));
r = await call('edit_drawing', { action: 'set_arrow', arrow: 1, above: 'LiAlH4', below: 'Et2O, 0 °C\n88%' });
const arrowNow = await page.evaluate(() => window.claustoDraw.getState().doc.arrows[0]);
check('edit_drawing changes the text on an arrow', !r.isError && arrowNow.above === 'LiAlH4' && /88%/.test(arrowNow.below), JSON.stringify(arrowNow));
r = await call('edit_drawing', { action: 'tidy' });
check('edit_drawing tidies the page', !r.isError && r.image?.mimeType === 'image/png', r.text.slice(0, 80));
r = await call('view_image');
check('view_image shows the drawing', !r.isError && r.image?.mimeType === 'image/png');
r = await call('edit_drawing', { action: 'reaction_table', arrow: 1, mmol: 5, equiv: { LiAlH4: 1.5 } });
check(
  'edit_drawing gives the reaction table of the step, with the amounts',
  !r.isError && /1 \(C8H8O\)\tReactant \(limiting\)\t120\.15\t1\.00\t5\.00\t601/.test(r.text) && /LiAlH4\tReagent\t37\.950\t1\.50\t7\.50\t285/.test(r.text) && /2 \(C8H10O\)\tProduct/.test(r.text),
  JSON.stringify(r.text.slice(0, 500)),
);
r = await call('edit_drawing', { action: 'stereo_labels', on: true });
const stereoOn = await page.evaluate(() => window.claustoDraw.getState().doc.style.stereoLabels === true);
check('edit_drawing switches the (R)/(S) labels on', !r.isError && stereoOn && r.image?.mimeType === 'image/png', `${r.text.slice(0, 80)} ${stereoOn}`);
await call('edit_drawing', { action: 'stereo_labels', on: false });
const [svgDl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), call('edit_drawing', { action: 'export', format: 'svg' })]);
check('edit_drawing exports an SVG', svgDl.suggestedFilename() === 'reduction.svg', svgDl.suggestedFilename());
r = await call('edit_drawing', { action: 'to_3d', structure: 2 });
const built = await page.evaluate(() => ({ drawing: window.clausto.getState().drawing != null, n: window.clausto.getState().mol.atoms.length }));
check('edit_drawing builds one structure in 3D', !r.isError && !built.drawing && built.n === 19, `${r.text.slice(0, 100)} ${JSON.stringify(built)}`);
r = await call('draw_scheme', { from_3d: true, name: 'from-3d' });
const flat = await page.evaluate(() => ({ name: window.clausto.getState().fileName, atoms: window.claustoDraw.getState().doc.atoms.length }));
check('draw_scheme draws the 3D molecule in 2D', !r.isError && flat.name === 'from-3d.c2d' && flat.atoms === 9, `${r.text.slice(0, 100)} ${JSON.stringify(flat)}`);
check('no page errors', errors.length === 0, errors.join(' | '));

await client.close();
await browser.close();
http.close();
process.exit(failures ? 1 : 0);
