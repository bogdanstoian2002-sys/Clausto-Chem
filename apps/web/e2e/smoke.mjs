// End-to-end smoke test: builds nothing, expects `pnpm build` to have run. Usage: node apps/web/e2e/smoke.mjs [outDir]
import { chromium, devices } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const outDir = process.argv[2];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.mp4': 'video/mp4' };
const server = createServer(async (req, res) => {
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
const port = server.address().port;

let failures = 0;
const tab = (pg, name) => pg.getByRole('tab', { name }).click();
const saveAs = async (pg, fmt) => {
  await pg.getByRole('button', { name: 'File', exact: true }).click();
  await pg.getByRole('menuitem', { name: { xyz: '.xyz', mol: '.mol (MDL)', sdf: '.sdf' }[fmt], exact: true }).click();
};
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// the Retrosynthesis check turns on the Claude link for a moment, with no connector running: its refused sockets are expected
page.on('console', (m) => m.type() === 'error' && !/WebSocket connection to 'ws:\/\/127\.0\.0\.1:4783\d/.test(m.text()) && errors.push(m.text()));
await page.goto(`http://localhost:${port}/`);
await page.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
await page.waitForTimeout(500);
const state = () => page.evaluate(() => {
  const s = window.clausto.getState();
  return { n: s.mol.atoms.length, sel: s.selection, pos: s.mol.atoms.map((a) => a.position), canUndo: s.canUndo, t: s.transform };
});

let s = await state();
check('loads the aspirin sample', s.n === 21, `${s.n} atoms`);
if (outDir) await page.screenshot({ path: join(outDir, 'clausto-start.png') });

// +H / −H on the rail: strip all hydrogens, then put back the same number
await page.getByRole('button', { name: 'Remove all hydrogens' }).click();
const stripped = await page.evaluate(() => window.clausto.getState().mol.atoms.length);
await page.getByRole('button', { name: 'Add missing hydrogens' }).click();
const refilled = await page.evaluate(() => window.clausto.getState().mol.atoms.filter((a) => a.element === 'H').length);
check('−H removes all 8 H of aspirin and +H puts 8 back', stripped === 13 && refilled === 8, `${stripped} heavy, ${refilled} H`);
await page.keyboard.press('Control+z');
await page.keyboard.press('Control+z');
check('undo brings back the original hydrogens', (await state()).n === 21);

// Molecule info: formula and molar mass; a multiplicity that can't fit the electron count is flagged
const info = await page.getByLabel('Molecule', { exact: true }).innerText();
check('shows the formula and molar mass', /C9H8O4/.test(info.replace(/\s/g, '')) && info.includes('180.16 g/mol') && info.includes('neutral, singlet'), info);
await page.getByLabel('Multiplicity').fill('2');
const warn = await page.locator('#precheck [data-check=spin]').innerText().catch(() => '');
await page.getByLabel('Multiplicity').fill('1');
await page.evaluate(() => document.activeElement?.blur());
await page.waitForTimeout(150);
check('warns that 94 electrons cannot be a doublet', /94 electrons cannot be a doublet/.test(warn) && !(await page.locator('#precheck [data-check=spin]').count()), warn);

// looking the input over before it is run: the mistakes that cost a day in the queue, caught a day earlier
{
  const checkIds = () => page.$$eval('#precheck [data-check]', (els) => els.map((e) => e.dataset.check));
  const clear = await page.locator('#precheck-clear').count();
  // scan lines with no opt=modredundant: Gaussian reads straight past them and runs an ordinary optimization
  await page.evaluate(() => window.clausto.getState().setJob({ route: '#p B3LYP/6-31G(d) opt', trailing: 'B 1 2 S 10 0.1' }));
  await page.waitForTimeout(150);
  const ignored = await checkIds();
  const ignoredText = await page.locator('#precheck [data-check=modredundant-missing]').innerText();
  await page.locator('[data-check-fix=modredundant-missing]').click();
  await page.waitForTimeout(150);
  const fixedRoute = await page.evaluate(() => window.clausto.getState().mol.job.route);
  const afterFix = await checkIds();
  check(
    'before the run: spots scan lines the route never asks Gaussian to read, and one press puts the route right',
    clear === 1 && ignored.includes('modredundant-missing') && /quietest way to waste a day/.test(ignoredText) && fixedRoute === '#p B3LYP/6-31G(d) opt=modredundant' && !afterFix.includes('modredundant-missing'),
    `${ignored.join(',')} -> ${fixedRoute} -> ${afterFix.join(',')}`,
  );
  // an anion with no diffuse functions, and a transition state with no force constants to start from
  await page.evaluate(() => window.clausto.getState().setJob({ route: '#p B3LYP/6-31G(d) opt=ts freq', trailing: '', charge: -1, multiplicity: 2 }));
  await page.waitForTimeout(150);
  const chem = await checkIds();
  await page.locator('[data-check-fix=anion-diffuse]').click();
  await page.waitForTimeout(150);
  const diffuse = await page.evaluate(() => window.clausto.getState().mol.job.route);
  check(
    'before the run: an anion with no diffuse functions, and a transition-state search with no force constants',
    chem.includes('anion-diffuse') && chem.includes('ts-nofc') && chem.includes('ion-gas') && diffuse === '#p B3LYP/6-31+G(d) opt=ts freq',
    `${chem.join(',')} -> ${diffuse}`,
  );
  // clicking a check selects the atoms it is about
  await page.evaluate(() => window.clausto.getState().setJob({ route: '#p B3LYP/6-31G(d) SP', charge: 0, multiplicity: 1 }));
  await page.evaluate(() => {
    const s = window.clausto.getState();
    s.setSelection([0]);
    s.freezeSelected(true);
    s.setSelection([]);
  });
  await page.waitForTimeout(150);
  await page.locator('[data-check-show=frozen-no-opt]').click();
  await page.waitForTimeout(150);
  const picked = await page.evaluate(() => window.clausto.getState().selection);
  check('before the run: frozen atoms in a job where nothing moves, and clicking shows them', picked.join() === '0', `selection ${picked.join()}`);
  await page.evaluate(() => { const s = window.clausto.getState(); s.undo(); s.undo(); s.undo(); s.undo(); });
  await page.waitForTimeout(200);
}

// click on the centre of the canvas should pick an atom or clear the selection without errors
const canvas = page.locator('canvas').first();
const box = await canvas.boundingBox();
await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2);

await page.keyboard.press('a');
s = await state();
check('A selects all', s.sel.length === 21);

const before = s.pos;
await page.keyboard.press('g');
await page.keyboard.press('z');
await page.keyboard.type('1.5');
s = await state();
check('HUD shows the typed move', /Move along Z: 1\.5/.test(s.t?.text ?? ''), s.t?.text);
await page.keyboard.press('Enter');
s = await state();
const dz = s.pos.map((p, i) => p[2] - before[i][2]);
check('G Z 1.5 moves every atom +1.5 Å in z', dz.every((d) => Math.abs(d - 1.5) < 1e-9));
check('x and y unchanged', s.pos.every((p, i) => p[0] === before[i][0] && p[1] === before[i][1]));

await page.keyboard.press('Control+z');
s = await state();
check('Ctrl+Z undoes the move', s.pos.every((p, i) => p[2] === before[i][2]));

// rotate 90° about X with typed value
await page.keyboard.press('r');
await page.keyboard.press('x');
await page.keyboard.type('90');
await page.keyboard.press('Enter');
s = await state();
const c = before.reduce((a, p) => [a[0] + p[0] / 21, a[1] + p[1] / 21, a[2] + p[2] / 21], [0, 0, 0]);
const ok = s.pos.every((p, i) => {
  const v = [before[i][0] - c[0], before[i][1] - c[1], before[i][2] - c[2]];
  const exp = [v[0], -v[2], v[1]]; // +90° about X
  return Math.abs(p[0] - c[0] - exp[0]) < 1e-6 && Math.abs(p[1] - c[1] - exp[1]) < 1e-6 && Math.abs(p[2] - c[2] - exp[2]) < 1e-6;
});
check('R X 90 rotates +90° about X through the centroid', ok);

// cancel leaves geometry unchanged
const mid = s.pos;
await page.keyboard.press('g');
await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2 + 60);
await page.keyboard.press('Escape');
s = await state();
check('Esc cancels a mouse move', JSON.stringify(s.pos) === JSON.stringify(mid));

// mouse move along Y lock moves only y
await page.keyboard.press('g');
await page.keyboard.press('y');
await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 - 100);
await page.mouse.down();
await page.mouse.up();
s = await state();
const moved = s.pos.map((p, i) => [p[0] - mid[i][0], p[1] - mid[i][1], p[2] - mid[i][2]]);
check('G Y with the mouse moves only along Y', moved.every((d) => d[0] === 0 && d[2] === 0) && Math.abs(moved[0][1]) > 0.1, `dy=${moved[0][1].toFixed(3)}`);

// delete, add atom
await page.keyboard.press('Alt+a');
await page.evaluate(() => window.clausto.getState().setSelection([20]));
await page.keyboard.press('x');
s = await state();
check('X deletes the selected atom', s.n === 20);
const clBefore = await page.evaluate(() => window.clausto.getState().mol.atoms.filter((a) => a.element === 'Cl').length);
await page.evaluate(() => window.clausto.getState().setAddElement('Cl'));
await page.evaluate(() => window.clausto.getState().addAtomNear(0));
const clAdded = await page.evaluate(() => { const m = window.clausto.getState().mol; const i = m.atoms.length - 1; return { el: m.atoms[i].element, bonded: m.bonds.some((b) => (b.a === i && b.b === 0) || (b.b === i && b.a === 0)), cl: m.atoms.filter((a) => a.element === 'Cl').length }; });
check('adds a bonded Cl (replacing an H if the atom was full)', clAdded.cl === clBefore + 1 && clAdded.el === 'Cl' && clAdded.bonded, JSON.stringify(clAdded));

// GaussView-style builder: periodic table + geometry, then grow from an H
await page.click('button[aria-label="Element and fragment builder"]');
await page.getByRole('grid', { name: 'Periodic table' }).getByRole('button', { name: 'Nitrogen', exact: true }).click();
await page.getByRole('option', { name: /Trigonal planar/ }).click();
const pickedType = await page.evaluate(() => window.clausto.getState().addType);
check('periodic table + geometry picks an atom type', pickedType === 'N:trigonal', pickedType);
await page.keyboard.press('Escape');
const built = await page.evaluate(() => {
  const st = window.clausto.getState();
  st.load({ atoms: [], bonds: [], groups: [], job: st.mol.job }, 'new.gjf');
  st.setAddType('C:tetrahedral');
  st.addAtomAt([0, 0, 0]);
  const methane = window.clausto.getState().mol.atoms.length;
  const h = window.clausto.getState().mol.atoms.findIndex((a) => a.element === 'H');
  window.clausto.getState().addAtomNear(h);
  const m = window.clausto.getState().mol;
  return { methane, c: m.atoms.filter((a) => a.element === 'C').length, h: m.atoms.filter((a) => a.element === 'H').length };
});
check('Carbon Tetrahedral places CH4, clicking an H grows ethane', built.methane === 5 && built.c === 2 && built.h === 6, JSON.stringify(built));
// drag out a bonded atom with the mouse (Add tool): press on an atom, drag, release
await page.evaluate(() => { const st = window.clausto.getState(); st.load({ atoms: [], bonds: [], groups: [], job: st.mol.job }, 'drag.gjf'); st.setAddType('C:atom'); st.addAtomAt([0, 0, 0]); st.setAddType('O:bent'); st.requestFrame(); });
await page.waitForTimeout(400);
const scr = await page.evaluate(() => { const c = document.querySelector('canvas').getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height / 2 }; });
const beforeDrag = await page.evaluate(() => window.clausto.getState().mol.atoms.length);
await page.mouse.move(scr.x, scr.y);
await page.mouse.down();
await page.mouse.move(scr.x + 60, scr.y - 40, { steps: 6 });
const ghost = await page.evaluate(() => !!window.clausto.getState().ghost);
await page.mouse.move(scr.x + 120, scr.y - 80, { steps: 6 });
await page.mouse.up();
const afterDrag = await page.evaluate(() => { const m = window.clausto.getState().mol; return { n: m.atoms.length, o: m.atoms.filter((a) => a.element === 'O').length }; });
check('dragging from an atom pulls out a bonded O (with a ghost preview)', afterDrag.o === 1 && afterDrag.n === beforeDrag + 2 && ghost, JSON.stringify({ beforeDrag, ...afterDrag, ghost }));
await page.evaluate(() => window.clausto.getState().setTool('select'));


const ring = await page.evaluate(() => {
  const st = window.clausto.getState();
  st.load({ atoms: [], bonds: [], groups: [], job: st.mol.job }, 'chain.gjf');
  st.setAddType('C:tetrahedral');
  st.addAtomAt([0, 0, 0]);
  let last = 0;
  const hOf = (i) => { const m = window.clausto.getState().mol; return m.bonds.filter((b) => b.a === i || b.b === i).map((b) => (b.a === i ? b.b : b.a)).filter((j) => m.atoms[j].element === 'H'); };
  for (let k = 0; k < 4; k++) { window.clausto.getState().addAtomNear(hOf(last)[0]); last = window.clausto.getState().selection[0]; }
  window.clausto.getState().joinAtoms(hOf(0)[0], hOf(last)[0]);
  const m = window.clausto.getState().mol;
  return { n: m.atoms.length, c: m.atoms.filter((a) => a.element === 'C').length, bonds: m.bonds.length };
});
check('dropping an H of one chain end onto an H of the other closes the ring (C5H12 -> C5H10)', ring.n === 15 && ring.c === 5 && ring.bonds === 15, JSON.stringify(ring));
await page.evaluate(() => window.clausto.getState().setTool('select'));

// open a .gjf via the file input
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'test.gjf', mimeType: 'text/plain', buffer: Buffer.from('%chk=a.chk\n#p hf/sto-3g\n\nt\n\n0 1\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\nX 0 0 1\n\n') });
await page.waitForFunction(() => window.clausto.getState().fileName === 'test.gjf', null, { timeout: 5000 }).catch(() => {});
s = await state();
check('opens a .gjf with a dummy atom', s.n === 4);
// G X X: the second X switches to the local axis, for one atom along its bond
await page.evaluate(() => window.clausto.getState().setSelection([2]));
await page.keyboard.press('g');
await page.keyboard.press('x');
await page.keyboard.press('x');
await page.keyboard.type('0.5');
s = await state();
const hud = s.t?.text ?? '';
await page.keyboard.press('Enter');
s = await state();
const h2 = s.pos[2];
const oh = Math.hypot(h2[0], h2[1], h2[2]);
const r0 = Math.hypot(-0.24, 0.93);
check('G X X 0.5 stretches a bond along its own (local) axis', /along local X: 0\.5/.test(hud) && Math.abs(oh - r0 - 0.5) < 1e-6 && Math.abs(h2[0] / oh + 0.24 / r0) < 1e-6 && Math.abs(h2[2]) < 1e-9, `${hud} · O-H ${oh.toFixed(4)}`);
await page.keyboard.press('Control+z');

await page.keyboard.press('2');
await page.waitForTimeout(200);
if (outDir) await page.screenshot({ path: join(outDir, 'clausto-spacefill.png') });

// ---- Phase 2: groups, Object/Edit mode, bonds, dummy atoms ----
await page.evaluate(() => window.clausto.getState().load(window.clausto.getState().mol, 'reset.gjf'));
await page.evaluate(() => window.clausto.getState().setSelection([0, 1]));
await page.keyboard.press('Control+g');
let g = await page.evaluate(() => window.clausto.getState().mol.groups);
check('Ctrl+G groups the selection', g.length === 1 && g[0].atoms.join() === '0,1', JSON.stringify(g));
await page.evaluate(() => window.clausto.getState().select(0, false));
s = await state();
check('Object mode: clicking a grouped atom selects the whole group', s.sel.length === 2);
const canvasBox = await page.locator('canvas').first().boundingBox();
await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press('Tab');
await page.evaluate(() => window.clausto.getState().select(0, false));
s = await state();
check('Tab to Edit mode: clicking picks a single atom', s.sel.length === 1);
// still in Edit mode, so atom 1 can be picked on its own although it is in a group
await page.evaluate(() => window.clausto.getState().setSelection([1, 2]));
const nb0 = await page.evaluate(() => window.clausto.getState().mol.bonds.length);
await page.keyboard.press('f');
await page.keyboard.press('f');
let bond = await page.evaluate(() => { const s = window.clausto.getState(); return s.mol.bonds.find((b) => (b.a === 1 && b.b === 2) || (b.a === 2 && b.b === 1)); });
check('F creates then cycles a bond to double', bond?.order === 2, JSON.stringify(bond) + ' bonds before ' + nb0);
await page.evaluate(() => window.clausto.getState().setSelection([1, 2, 3]));
await page.getByRole('button', { name: 'Dummy at centroid' }).click();
const dummy = await page.evaluate(() => { const m = window.clausto.getState().mol; return m.atoms[m.atoms.length - 1]; });
check('Dummy at centroid adds an X atom', dummy.element === 'X');
await page.keyboard.press('Control+z');
s = await state();
check('undo removes the dummy', s.n === 4);
await tab(page, 'Build');
// ---- Phase 2b: internal coordinates and fragments ----
await page.evaluate(() => { const s = window.clausto.getState(); s.load(s.mol, 'water.gjf'); if (s.editMode !== 'edit') s.toggleEditMode(); });
await page.evaluate(() => window.clausto.getState().setSelection([0, 1]));
await page.fill('#internal-coordinate', '1.25');
await page.press('#internal-coordinate', 'Enter');
let d = await page.evaluate(() => { const a = window.clausto.getState().mol.atoms; return Math.hypot(...a[0].position.map((v, k) => v - a[1].position[k])); });
check('typing a distance sets it', Math.abs(d - 1.25) < 1e-9, d.toFixed(6));
await page.evaluate(() => window.clausto.getState().setSelection([1, 0, 2]));
await page.fill('#internal-coordinate', '120');
await page.press('#internal-coordinate', 'Enter');
const ang = await page.evaluate(() => document.querySelector('#internal-coordinate').value);
check('typing an angle sets it', Math.abs(parseFloat(ang) - 120) < 0.01, ang);
// the earlier F test bonded H1-H2; remove that so H1 is a terminal atom again
await page.evaluate(() => { const s = window.clausto.getState(); s.setSelection([1, 2]); s.bondSelected(null); s.setSelection([1]); });
await page.click('button[aria-label="Element and fragment builder"]');
await page.getByRole('tab', { name: 'Fragments' }).click();
await page.getByRole('button', { name: 'Methyl', exact: true }).click();
await page.keyboard.press('Escape');
await page.evaluate(() => window.clausto.getState().addAtomNear(1));
s = await state();
check('Methyl replaces the selected H (O-H becomes O-CH3)', s.n === 4 - 1 + 4, `${s.n} atoms`);
await page.evaluate(() => window.clausto.getState().clearSelection());
await page.click('button[aria-label="Element and fragment builder"]');
await page.getByRole('button', { name: 'Ions' }).click();
await page.getByRole('button', { name: 'Na+', exact: true }).click();
await page.keyboard.press('Escape');
await page.evaluate(() => window.clausto.getState().addAtomAt([6, 0, 0]));
await page.evaluate(() => window.clausto.getState().setTool('select'));
const job = await page.evaluate(() => window.clausto.getState().mol.job.charge);
check('inserting Na+ adds +1 to the job charge', job === 1);
// ---- Phase 3: broom ----
const sloppy = '#p hf\n\nsloppy ethanol\n\n0 1\nC 0 0 0\nC 1.7 0.2 0\nO 2.3 1.5 0.3\nH -0.4 1.1 0\nH -0.5 -0.6 0.8\nH -0.3 -0.5 -0.9\nH 2.0 -0.4 0.9\nH 2.1 -0.3 -0.9\nH 3.2 1.6 0.1\n\n';
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'sloppy.gjf', mimeType: 'text/plain', buffer: Buffer.from(sloppy) });
await page.waitForFunction(() => window.clausto.getState().fileName === 'sloppy.gjf');
await page.getByRole('button', { name: 'Clean (broom)' }).click();
await page.waitForFunction(() => /Cleaned|failed/.test(window.clausto.getState().message), null, { timeout: 20000 });
let msg = await page.evaluate(() => window.clausto.getState().message);
const atomDist = (a, b) => page.evaluate(([a, b]) => { const p = window.clausto.getState().mol.atoms; return Math.hypot(...p[a].position.map((v, k) => v - p[b].position[k])); }, [a, b]);
let cc = await atomDist(0, 1);
check('broom (MMFF94s) fixes a stretched C-C bond', Math.abs(cc - 1.51) < 0.05, `${cc.toFixed(3)} Å · ${msg}`);
await page.keyboard.press('Control+z');
await page.evaluate(() => { const s = window.clausto.getState(); if (s.editMode !== 'edit') s.toggleEditMode(); s.setSelection([0, 1]); s.freezeSelected(true); s.say(''); });
await page.getByRole('button', { name: 'Clean (broom)' }).click();
await page.waitForFunction(() => /Cleaned|failed/.test(window.clausto.getState().message), null, { timeout: 20000 });
msg = await page.evaluate(() => window.clausto.getState().message);
cc = await atomDist(0, 1);
const co = await atomDist(1, 2);
check('frozen atoms stay put while the rest is cleaned', Math.abs(cc - Math.hypot(1.7, 0.2)) < 1e-9 && Math.abs(co - 1.43) < 0.08, `C-C ${cc.toFixed(3)}, C-O ${co.toFixed(3)} · ${msg}`);
const gjf = await page.evaluate(() => window.clausto.getState().mol.atoms.filter((a) => a.frozen).length);
check('two atoms marked frozen', gjf === 2);
const cisplatin = '#p hf\n\ncisplatin\n\n0 1\nPt 0 0 0\nCl 2.1 0.3 0.1\nCl 0.2 2.5 -0.2\nN -1.9 0.1 0.2\nN 0.1 -2.2 0\nH -2.4 0.9 0.5\nH -2.3 -0.4 -0.6\nH -2.2 -0.5 0.9\nH 0.9 -2.6 0.4\nH -0.6 -2.7 0.5\nH 0.0 -2.5 -0.9\n\n';
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'cisplatin.gjf', mimeType: 'text/plain', buffer: Buffer.from(cisplatin) });
await page.waitForFunction(() => window.clausto.getState().fileName === 'cisplatin.gjf');
await page.evaluate(() => window.clausto.getState().say(''));
await page.getByRole('button', { name: 'Clean (broom)' }).click();
await page.waitForFunction(() => /Cleaned|failed/.test(window.clausto.getState().message), null, { timeout: 20000 });
msg = await page.evaluate(() => window.clausto.getState().message);
const ptcl = await atomDist(0, 1);
const trans = await page.evaluate(() => { const p = window.clausto.getState().mol.atoms.map((a) => a.position); const u = p[1].map((v, k) => v - p[0][k]); const w = p[3].map((v, k) => v - p[0][k]); return (Math.acos(u.reduce((s, x, k) => s + x * w[k], 0) / Math.hypot(...u) / Math.hypot(...w)) * 180) / Math.PI; });
check('broom cleans a Pt complex with UFF and keeps it square planar', /UFF/.test(msg) && Math.abs(ptcl - 2.36) < 0.08 && trans > 170, `Pt-Cl ${ptcl.toFixed(3)}, trans ${trans.toFixed(1)}° · ${msg}`);
// ---- Phase 3c: a protein from the PDB ----
const proteinFile = (name) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'sample-files', name));
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'bromodomain-4cup.cif', mimeType: 'text/plain', buffer: proteinFile('bromodomain-4cup.cif') });
await page.waitForFunction(() => window.clausto.getState().fileName === 'bromodomain-4cup.cif');
await page.waitForTimeout(600);
const bio = await page.evaluate(() => {
  const m = window.clausto.getState().mol;
  return {
    atoms: m.atoms.length,
    cartoon: m.atoms.filter((a) => a.look === 'cartoon').length,
    hiddenWaters: m.atoms.filter((a) => a.hidden && a.res?.name === 'HOH').length,
    waters: m.atoms.filter((a) => a.res?.name === 'HOH').length,
    named: m.atoms[0].name,
    res: m.atoms[0].res && `${m.atoms[0].res.name}${m.atoms[0].res.seq}`,
  };
});
check(
  'a .cif from the PDB opens by itself: residues, chains as cartoon, waters hidden',
  bio.atoms === 1094 && bio.cartoon > 800 && bio.hiddenWaters === bio.waters && bio.waters > 100 && bio.named === 'N' && bio.res === 'SER1856',
  JSON.stringify(bio),
);
check('the Protein panel shows up for a protein', await page.locator('#bio-panel').isVisible(), await page.locator('#bio-summary').innerText());
await page.locator('#toggle-waters').click();
await page.waitForTimeout(200);
const watersShown = await page.evaluate(() => window.clausto.getState().mol.atoms.filter((a) => a.hidden && a.res?.name === 'HOH').length);
await page.locator('#toggle-waters').click();
await page.waitForTimeout(200);
const watersHidden = await page.evaluate(() => window.clausto.getState().mol.atoms.filter((a) => a.hidden && a.res?.name === 'HOH').length);
check('waters go on and off', watersShown === 0 && watersHidden === bio.waters, `shown ${watersShown}, hidden again ${watersHidden}`);
// a selected chain: an outline along its ribbon, not a dot on every atom inside it; then "only work on it"
{
  const marks = () => page.evaluate(() => ({ halo: +(document.documentElement.dataset.selectionHalo ?? 0), ribbon: +(document.documentElement.dataset.cartoonHighlight ?? 0), sel: window.clausto.getState().selection.length, hidden: window.clausto.getState().mol.atoms.filter((a) => a.hidden).length }));
  const chainRow = page.locator('.ol-row[data-kind=molecule]', { hasText: /^Chain A/ }).first();
  await chainRow.click();
  await page.waitForTimeout(300);
  let m = await marks();
  check('a chain selected in the outliner is outlined along its ribbon, with no dots on the atoms inside it', m.sel > 800 && m.halo === 0 && m.ribbon > 1000, JSON.stringify(m));
  const sb = await page.locator('.stage-main').boundingBox();
  const empty = { x: sb.x + sb.width - 60, y: sb.y + 120 };
  await page.mouse.click(empty.x, empty.y);
  await page.waitForTimeout(250);
  const offer = (await page.locator('#part-offer').isVisible()) ? await page.locator('#part-offer').innerText() : '(no question)';
  m = await marks();
  check('a click on the empty view with the chain selected asks: only work on Chain A, or deselect', /Chain A is selected/.test(offer) && /Only work on Chain A/.test(offer) && /Deselect/.test(offer) && m.sel > 800, offer.replace(/\n/g, ' | '));
  await page.locator('#part-offer-only').click();
  await page.waitForTimeout(250);
  m = await marks();
  const bar = (await page.locator('#focus-bar').isVisible()) ? await page.locator('#focus-bar').innerText() : '(no bar)';
  await page.locator('#focus-glow').click();
  await page.waitForTimeout(250);
  const glowBack = (await marks()).ribbon;
  await page.locator('#focus-glow').click();
  await page.mouse.click(empty.x, empty.y);
  await page.waitForTimeout(250);
  const after = await marks();
  check(
    'Only work on Chain A keeps it selected without the outline (Highlight on the bar brings it back); an empty click then deselects',
    m.sel > 800 && m.ribbon === 0 && /Working on Chain A only/.test(bar) && glowBack > 1000 && after.sel === 0 && !(await page.locator('#part-offer').isVisible()),
    `${JSON.stringify(m)} · ${bar.replace(/\n/g, ' | ')} · highlight ${glowBack} · then ${after.sel} selected`,
  );
  await page.locator('.ol-row[data-kind=molecule]', { hasText: /ZYB/ }).first().click();
  await page.waitForTimeout(250);
  await page.mouse.click(empty.x, empty.y);
  await page.waitForTimeout(250);
  await page.locator('#part-offer-only').click();
  await page.waitForTimeout(250);
  const alone = await marks();
  await page.locator('#focus-show-all').click();
  await page.waitForTimeout(250);
  const restored = await marks();
  check('Only work on the ligand hides the protein; Show everything brings it back (waters stay hidden) and deselects', alone.hidden > 1000 && restored.hidden === bio.waters && restored.sel === 0 && !(await page.locator('#focus-bar').isVisible()), `hidden ${alone.hidden} → ${restored.hidden}`);
  await chainRow.click();
  await page.waitForTimeout(250);
  await page.mouse.click(empty.x, empty.y, { button: 'right' });
  await page.waitForSelector('#toggle-highlight');
  const only = await page.locator('#view-menu-only').innerText();
  await page.locator('#toggle-highlight').click();
  await page.waitForTimeout(250);
  const off = await marks();
  await page.locator('#toggle-highlight').click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  const on = await marks();
  check('View › Selection highlight switches every highlight off and on; the menu offers Only work on Chain A too', off.ribbon === 0 && off.sel > 800 && on.ribbon > 1000 && /Only work on Chain A/.test(only), `off ${off.ribbon}, on ${on.ribbon} · ${only}`);
  await page.evaluate(() => window.clausto.getState().clearSelection());
}
// the active site: a radius around the ligand, grown to whole residues
await page.locator('#site-radius').fill('8');
await page.waitForTimeout(300);
const siteText = await page.locator('#site-count').innerText();
const siteResidues = await page.locator('#site-residues button').count();
await page.locator('#site-only').check();
await page.waitForTimeout(300);
const zoneOn = await page.evaluate(() => window.clausto.getState && document.querySelector('#site-only')?.checked);
check('active site: whole residues within a typed radius, and showing only them', /residues within 8 Å/.test(siteText) && siteResidues > 10 && zoneOn === true, `${siteText}, ${siteResidues} listed`);
// hydrogen bonds: dashed lines and the list, on a crystal structure that carries no hydrogens
await page.locator('#show-hbonds').check();
await page.waitForTimeout(400);
const hbText = await page.locator('#hbond-count').innerText();
const hbRows = await page.locator('#hbond-list button').allInnerTexts();
await page.locator('#hbond-list button').first().click();
await page.waitForTimeout(200);
const hbSel = await page.evaluate(() => { const st = window.clausto.getState(); return st.selection.map((i) => st.mol.atoms[i].element); });
check(
  'hydrogen bonds of the site are listed, and a row selects the pair',
  /within 3\.5 Å of the site/.test(hbText) && /no hydrogens, so these are the heavy-atom contacts/.test(hbText) && hbRows.length > 2 && /\d\.\d\d/.test(hbRows[0]) && hbSel.length === 2 && hbSel.every((e) => ['N', 'O', 'S'].includes(e)),
  `${hbText.replace(/\n/g, ' ')} · ${hbRows.slice(0, 3).map((t) => t.replace(/\n/g, ' ')).join(' | ')} → ${hbSel.join(',')}`,
);
await page.evaluate(() => window.clausto.getState().clearSelection());

// residue search by name and number
await page.evaluate(() => { document.activeElement?.blur(); window.clausto.getState().setTool('select'); });
await page.keyboard.press('Control+f');
await page.waitForSelector('[cmdk-input]');
await page.fill('[cmdk-input]', 'asparagine 1944');
await page.waitForTimeout(200);
const firstHit = await page.locator('.palette [cmdk-item]').first().innerText();
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
const picked = await page.evaluate(() => { const s = window.clausto.getState(); return s.selection.map((i) => s.mol.atoms[i].res && `${s.mol.atoms[i].res.name}${s.mol.atoms[i].res.seq}`); });
check('searching "asparagine 1944" selects that residue', /Asn1944/.test(firstHit) && picked.length > 4 && picked.every((r) => r === 'ASN1944'), `${firstHit.replace(/\n/g, ' ')} → ${picked.length} atoms`);
// the broom fits the ligand into the pocket and holds the protein still
await page.evaluate(() => { const s = window.clausto.getState(); s.clearSelection(); s.say(''); });
const beforeFit = await page.evaluate(() => window.clausto.getState().mol.atoms.map((a) => a.position));
await page.getByRole('button', { name: 'Clean (broom)' }).click();
await page.waitForFunction(() => /kcal\/mol|Nothing to fit|No ligand to fit|Broom failed/i.test(window.clausto.getState().message), null, { timeout: 180000 });
const fit = await page.evaluate((before) => {
  const s = window.clausto.getState();
  const moved = s.mol.atoms.flatMap((a, i) => (a.position.some((v, k) => Math.abs(v - before[i][k]) > 1e-6) ? [i] : []));
  return { message: s.message, moved: moved.length, ligand: moved.every((i) => s.mol.atoms[i].res?.name === 'ZYB') };
}, beforeFit);
check(
  'the broom on a protein fits the ligand into the pocket and leaves the protein still',
  /score .* kcal\/mol/.test(fit.message) && fit.moved > 5 && fit.ligand,
  `${fit.moved} atoms moved, all ligand: ${fit.ligand} · ${fit.message}`,
);
// a cluster model of the pocket, in its own tab
const tabsBefore = await page.evaluate(() => window.clausto.getState().tabs.length);
await page.locator('#site-cluster').click();
await page.waitForFunction((n) => window.clausto.getState().tabs.length > n, tabsBefore, { timeout: 30000 });
await page.waitForTimeout(400);
const cut = await page.evaluate(() => {
  const s = window.clausto.getState();
  return { file: s.fileName, atoms: s.mol.atoms.length, caps: s.mol.atoms.filter((a) => a.name?.startsWith('HL')).length, frozen: s.mol.atoms.filter((a) => a.frozen).length, route: s.mol.job.route, charge: s.mol.job.charge, message: s.message };
});
check(
  'the cluster model opens in its own tab, capped with hydrogens and frozen at the cuts',
  /-pocket\.gjf$/.test(cut.file) && cut.caps > 5 && cut.frozen > cut.caps && /b3lyp/i.test(cut.route) && /cpcm/i.test(cut.route),
  `${cut.file}: ${cut.atoms} atoms, ${cut.caps} caps, ${cut.frozen} frozen, charge ${cut.charge}`,
);
const clusterH = await page.evaluate(() => window.clausto.getState().mol.atoms.filter((a) => a.element === 'H').length);
check('the cluster model got its hydrogens at pH 7', clusterH > cut.atoms / 3, `${clusterH} H of ${cut.atoms} atoms`);

// ---- Phase 3d: the same tools on an ordinary structure (the Region panel) ----
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'proline-aminoxylation-ts.log', mimeType: 'text/plain', buffer: proteinFile('proline-aminoxylation-ts.log') });
await page.waitForFunction(() => window.clausto.getState().fileName === 'proline-aminoxylation-ts.log');
await tab(page, 'Build');
await page.waitForTimeout(400);
check(
  'an ordinary structure gets the Region panel, not the Protein panel',
  (await page.locator('#region-panel').isVisible()) && !(await page.locator('#bio-panel').isVisible()),
  (await page.locator('#region-summary').innerText()).replace(/\n/g, ' '),
);
await page.selectOption('#region-center', '0'); // the bigger molecule: the enamine
await page.fill('#region-radius', '3.5');
await page.waitForTimeout(300);
const regionWhole = await page.locator('#region-count').innerText();
const nearChips = await page.locator('#region-near button').allInnerTexts();
await page.locator('#region-whole').uncheck(); // cut at the radius instead of taking whole molecules
await page.waitForTimeout(300);
const regionCut = await page.locator('#region-count').innerText();
const atomsOf = (t) => Number((t.match(/^(\d+) atom/) ?? [])[1]);
check(
  'a region of an ordinary structure: whole molecules within a radius, or cut at it',
  atomsOf(regionWhole) > atomsOf(regionCut) && atomsOf(regionCut) > 0 && nearChips.length === 1 && /C6H6NO/.test(nearChips[0]),
  `${regionWhole.replace(/\n/g, ' ')} → cut: ${regionCut.replace(/\n/g, ' ')} · near: ${nearChips.map((t) => t.replace(/\n/g, ' ')).join(', ')}`,
);
await page.locator('#region-whole').check();
await page.locator('#region-only').check();
await page.waitForTimeout(300);
check('showing only the region works on an ordinary structure too', await page.isChecked('#region-only'));
await page.locator('#region-only').uncheck();
// fit one molecule into the rest: the chip selects the other molecule, then the panel's own button fits it
await page.locator('#region-near button').first().click();
await page.waitForTimeout(200);
const beforeRegionFit = await page.evaluate(() => ({ positions: window.clausto.getState().mol.atoms.map((a) => a.position), selection: [...window.clausto.getState().selection] }));
await page.locator('#region-fit').click();
await page.waitForFunction(() => /kcal\/mol|Nothing to fit|Fit failed|Select the atoms|Everything is selected/i.test(window.clausto.getState().message), null, { timeout: 180000 });
const regionFit = await page.evaluate((before) => {
  const s = window.clausto.getState();
  const moved = s.mol.atoms.flatMap((a, i) => (a.position.some((v, k) => Math.abs(v - before.positions[i][k]) > 1e-6) ? [i] : []));
  return { message: s.message, moved: moved.length, onlySelected: moved.every((i) => before.selection.includes(i)), selected: before.selection.length };
}, beforeRegionFit);
check(
  'fitting one molecule into the rest of an ordinary structure moves only that molecule',
  /score .* kcal\/mol/.test(regionFit.message) && /rest of the structure was held still/.test(regionFit.message) && regionFit.moved > 3 && regionFit.onlySelected,
  `${regionFit.moved} of ${regionFit.selected} selected atoms moved · ${regionFit.message}`,
);
await page.evaluate(() => window.clausto.getState().undo());
// ONIOM layers on the region (the pocket tools, without a protein). Cut at the radius, so part of the structure
// really is left in the low layer and the cut bonds get link atoms
await page.locator('#region-whole').uncheck();
await page.waitForTimeout(300);
const tabsBeforeOniom = await page.evaluate(() => window.clausto.getState().tabs.length);
await page.locator('#site-oniom').click();
await page.waitForFunction((n) => window.clausto.getState().tabs.length > n, tabsBeforeOniom, { timeout: 30000 });
await page.waitForTimeout(400);
const regionOniom = await page.evaluate(() => {
  const s = window.clausto.getState();
  return { file: s.fileName, route: s.mol.job.route, high: s.mol.atoms.filter((a) => a.layer === 'H').length, low: s.mol.atoms.filter((a) => a.layer === 'L').length, message: s.message };
});
check(
  'ONIOM layers can be set up on a region of an ordinary molecule',
  /-oniom\.gjf$/.test(regionOniom.file) && /oniom\(/i.test(regionOniom.route) && regionOniom.high > 5 && regionOniom.low > 0 && /link atom/.test(regionOniom.message) && /region/.test(regionOniom.message),
  `${regionOniom.file}: ${regionOniom.high} high, ${regionOniom.low} low · ${regionOniom.route} · ${regionOniom.message}`,
);
await page.evaluate(() => window.clausto.getState().closeTab?.(window.clausto.getState().activeTab));
await page.waitForTimeout(300);

// the same hydrogen bonds on an ordinary structure, which has its hydrogens: a chain of ten waters, each donating
// along the chain, so there are nine straight hydrogen bonds and nothing else
{
  const waters = Array.from({ length: 10 }, (_, i) => `O ${(i * 2.85).toFixed(2)} 0 0\nH ${(i * 2.85 + 0.96).toFixed(2)} 0 0\nH ${(i * 2.85 - 0.24).toFixed(2)} 0.93 0`).join('\n');
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water-chain.xyz', mimeType: 'text/plain', buffer: Buffer.from(`30\nwater chain\n${waters}\n`) });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'water-chain.xyz');
  await tab(page, 'Build');
  await page.waitForTimeout(400);
  const hb = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#hbond-list button')];
    return { count: document.querySelector('#hbond-count')?.textContent ?? '', rows: rows.length, title: rows[0]?.getAttribute('title') ?? '', text: rows[0]?.textContent ?? '' };
  });
  if (hb.rows) await page.locator('#hbond-list button').first().click();
  await page.waitForTimeout(200);
  const sel = await page.evaluate(() => { const st = window.clausto.getState(); return st.selection.map((i) => st.mol.atoms[i].element); });
  check(
    'an ordinary structure gets the same hydrogen bonds, with the D–H···A angle and the hydrogen itself',
    hb.rows === 9 && /2\.85/.test(hb.text) && /D–H···A 1(79|80)°/.test(hb.title) && sel.length === 3 && sel.filter((e) => e === 'H').length === 1,
    `${hb.count.replace(/\n/g, ' ')} · ${hb.rows} rows · ${hb.title} → ${sel.join(',')}`,
  );
  await page.evaluate(() => window.clausto.getState().clearSelection());
}

// the conformer search: the shapes a floppy diol folds into, previewed without counting as an edit
{
  const xyz = `16\nbutanediol\nO -3.449 0.512 0.284\nC -2.420 -0.377 -0.098\nC -1.089 0.330 -0.330\nC 0.062 -0.611 -0.657\nC 1.405 0.090 -0.820\nO 2.440 -0.806 -1.115\nH -4.267 0.012 0.401\nH -2.317 -1.164 0.667\nH -2.676 -0.868 -1.050\nH -1.173 1.093 -1.119\nH -0.861 0.861 0.604\nH 0.139 -1.381 0.124\nH -0.178 -1.137 -1.593\nH 1.343 0.858 -1.605\nH 1.664 0.619 0.109\nH 3.258 -0.303 -1.231\n`;
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'butanediol.xyz', mimeType: 'text/plain', buffer: Buffer.from(xyz) });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'butanediol.xyz');
  const openIt = async () => {
    await page.locator('.stage-main canvas').first().click({ button: 'right', position: { x: 200, y: 400 } });
    await page.getByRole('menuitem', { name: /Find the conformers/ }).click();
    await page.waitForSelector('#conformers-body');
    await page.click('#conf-search');
    await page.waitForSelector('#conf-table', { timeout: 90000 });
  };
  await openIt();
  const summary = await page.locator('#conf-summary').innerText();
  const rows = await page.locator('#conf-table tbody tr').count();
  const first = await page.locator('#conf-row-0').innerText();
  const start = await page.evaluate(() => ({ p: window.clausto.getState().mol.atoms[0].position.join(','), unsaved: window.clausto.getState().unsaved, undo: window.clausto.getState().canUndo }));
  await page.click('#conf-row-2');
  await page.waitForTimeout(250);
  const preview = await page.evaluate(() => ({ p: window.clausto.getState().mol.atoms[0].position.join(','), unsaved: window.clausto.getState().unsaved, undo: window.clausto.getState().canUndo, msg: window.clausto.getState().message }));
  check(
    'the conformer search finds the shapes of a floppy chain, lowest first, and shows one without changing anything',
    rows >= 10 && /3 rotatable bonds/.test(summary) && /^1\t0\.00/.test(first.replace(/\s+/g, '\t')) && preview.p !== start.p && preview.undo === false && start.undo === false && /kcal\/mol above the lowest/.test(preview.msg),
    `${rows} rows · ${summary.split('.')[0]} · first ${first.replace(/\n|\t/g, ' ')} · ${preview.msg}`,
  );
  // closing without keeping puts the shape back; keeping makes exactly one undo step
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const closed = await page.evaluate(() => ({ p: window.clausto.getState().mol.atoms[0].position.join(','), unsaved: window.clausto.getState().unsaved, undo: window.clausto.getState().canUndo }));
  await openIt();
  await page.click('#conf-row-1');
  await page.waitForTimeout(200);
  await page.click('#conf-keep');
  // wait for the step to be on the history rather than for a fixed time, or a slow machine reads too early
  await page.waitForFunction(() => window.clausto.getState().canUndo === true);
  const keptState = await page.evaluate(() => { const st = window.clausto.getState(); return { p: st.mol.atoms[0].position.join(','), unsaved: st.unsaved, undo: st.canUndo, msg: st.message, atoms: st.mol.atoms.length }; });
  await page.evaluate(() => window.clausto.getState().undo());
  // keeping a conformer is one step, so that one undo empties the history: then the shape is back
  await page.waitForFunction(() => window.clausto.getState().canUndo === false);
  const undone = await page.evaluate(() => window.clausto.getState().mol.atoms[0].position.join(','));
  check(
    'closing the conformer list puts the shape back; keeping one is a single undo step',
    closed.p === start.p && closed.unsaved === false && closed.undo === false && keptState.p !== start.p && keptState.undo === true && keptState.atoms === 16 && /Kept conformer 2/.test(keptState.msg) && undone === start.p,
    `closed ${closed.unsaved ? 'unsaved' : 'unchanged'} · ${keptState.msg} · undo back to the start: ${undone === start.p}`,
  );
  // one tab per conformer, each a Gaussian input carrying its energy in the title
  await openIt();
  const before = await page.evaluate(() => window.clausto.getState().tabs.length);
  const wanted = await page.locator('#conf-table tbody tr').count();
  await page.click('#conf-open-all');
  await page.waitForTimeout(800);
  const tabsNow = await page.evaluate(() => { const st = window.clausto.getState(); return { tabs: st.tabs.length, file: st.fileName, title: st.mol.job.title, chk: (st.mol.job.link0 ?? []).join(' '), msg: st.message }; });
  check(
    'every conformer opens as its own Gaussian input, named and titled with its energy',
    tabsNow.tabs === before + wanted && /^butanediol-conf\d\d\.gjf$/.test(tabsNow.file) && /conformer \d+ of \d+: MMFF94s \+\d/.test(tabsNow.title) && /ensemble average/.test(tabsNow.msg),
    `${tabsNow.tabs - before} tabs · ${tabsNow.file} · ${tabsNow.title}`,
  );
  for (let k = 0; k < wanted + 1; k++) await page.evaluate(() => window.clausto.getState().closeTab?.(window.clausto.getState().activeTab));
}

// comparing two structures: the same molecule in two files, one of them turned, moved and with its oxygen pushed
{
  const atoms = [['C', -0.75, -0.22, 0], ['C', 0.68, 0.25, 0.1], ['O', 1.52, -0.85, -0.2], ['H', -1.4, 0.6, 0.3], ['H', -0.9, -0.6, -1.0], ['H', -1.0, -1.0, 0.7], ['H', 0.9, 0.6, 1.1], ['H', 0.85, 1.07, -0.6], ['H', 2.44, -0.58, -0.1]];
  const xyz = (list) => `9\nethanol\n${list.map(([e, x, y, z]) => `${e} ${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)}`).join('\n')}\n`;
  const [c, sn] = [Math.cos(0.9), Math.sin(0.9)];
  const turned = atoms.map(([e, x, y, z], i) => [e, x * c - y * sn + 6, x * sn + y * c - 3, z + 2].map((v, k) => (k === 1 && i === 2 ? v + 0.5 : v)));
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'ethanol-a.xyz', mimeType: 'text/plain', buffer: Buffer.from(xyz(atoms)) });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'ethanol-a.xyz');
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'ethanol-b.xyz', mimeType: 'text/plain', buffer: Buffer.from(xyz(turned)) });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'ethanol-b.xyz');
  await page.evaluate(() => window.dispatchEvent(new Event('clausto:compare')));
  await page.waitForSelector('#compare-body');
  await page.selectOption('#compare-with', { label: 'ethanol-a' });
  await page.waitForTimeout(300);
  const rmsd = Number(await page.locator('#compare-rmsd').innerText());
  const worst = (await page.locator('#compare-worst button').first().innerText()).replace(/\n/g, ' ');
  const before = await page.evaluate(() => window.clausto.getState().mol.atoms.map((a) => a.position));
  await page.locator('#compare-superimpose').click();
  await page.waitForTimeout(300);
  // the fit matches the atoms it was given - the heavy ones, since hydrogens are left out - so those centres must meet
  const heavy = atoms.filter((a) => a[0] !== 'H');
  const centre = [0, 1, 2].map((k) => heavy.reduce((t, a) => t + a[k + 1], 0) / heavy.length);
  const after = await page.evaluate(
    ({ before, centre }) => {
      const st = window.clausto.getState();
      const mine = st.mol.atoms.filter((a) => a.element !== 'H');
      const here = [0, 1, 2].map((k) => mine.reduce((t, a) => t + a.position[k], 0) / mine.length);
      return {
        message: st.message,
        moved: st.mol.atoms.some((a, i) => a.position.some((v, k) => Math.abs(v - before[i][k]) > 0.1)),
        gap: Math.hypot(here[0] - centre[0], here[1] - centre[1], here[2] - centre[2]),
      };
    },
    { before, centre },
  );
  await page.locator('#compare-colour').click();
  await page.waitForTimeout(200);
  const colourLabel = await page.locator('#compare-colour').innerText();
  check(
    'comparing two tabs: the RMSD, the atom that moved, and putting one structure on the other',
    rmsd > 0.1 && rmsd < 0.35 && /^O3 /.test(worst) && after.moved && after.gap < 0.01 && /RMSD 0\.\d+ Å over 3 atoms/.test(after.message) && /colours on/i.test(colourLabel),
    `RMSD ${rmsd}, worst ${worst}, centres ${after.gap.toFixed(3)} Å apart after · ${after.message} · ${colourLabel}`,
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
}

// ---- Phase 3b: Gaussian output ----
const logText = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'io', 'fixtures', 'water-opt-freq.log'));
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water.log', mimeType: 'text/plain', buffer: logText });
await page.waitForFunction(() => window.clausto.getState().fileName === 'water.log');

// NBO donor -> acceptor table (pop=nbo): strongest first, a row selects its atoms (made-up values in NBO's layout)
{
  const nboTable = [
    ' Second Order Perturbation Theory Analysis of Fock Matrix in NBO Basis', '',
    '     Threshold for printing:   0.50 kcal/mol',
    '                                                                              E(2)  E(j)-E(i) F(i,j)',
    '         Donor NBO (i)                     Acceptor NBO (j)                 kcal/mol   a.u.    a.u. ',
    ' ===================================================================================================', '',
    ' within unit  1',
    '   1. BD (   1) O   1 - H   2        /   6. BD*(   1) O   1 - H   3            0.62    1.30    0.025',
    '   4. LP (   2) O   1                /   5. BD*(   1) O   1 - H   2            2.40    0.90    0.041',
    '', '', ' Natural Bond Orbitals (Summary):', '',
  ].join('\n');
  const withNbo = Buffer.concat([logText, Buffer.from('\n' + nboTable + '\n Normal termination of Gaussian 16\n')]);
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water-nbo.log', mimeType: 'text/plain', buffer: withNbo });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'water-nbo.log');
  await tab(page, 'Results');
  const nboRows = await page.locator('#nbo-e2 tbody tr').allInnerTexts();
  await page.locator('#nbo-e2 tbody tr').first().click();
  const nboSel = await page.evaluate(() => [...window.clausto.getState().selection].sort());
  check('an NBO output lists donor → acceptor interactions above 1 kcal/mol, strongest first; a row selects its atoms', nboRows.length === 1 && /LP \(2\) O1\s+BD\* \(1\) O1–H2\s+2\.40/.test(nboRows[0]) && nboSel.join() === '0,1', `${nboRows.join(' | ')} | ${nboSel}`);
  await page.fill('#nbo-min', '0');
  check('lowering the threshold shows the weaker ones too', (await page.locator('#nbo-e2 tbody tr').count()) === 2);
  await page.evaluate(() => window.clausto.getState().closeTab?.(window.clausto.getState().activeTab));
}
let L = await page.evaluate(() => { const s = window.clausto.getState(); return { frames: s.log?.frames.length, frame: s.frame, modes: s.log?.modes.length, n: s.mol.atoms.length }; });
check('opens a Gaussian .log with its steps and modes', L.frames === 4 && L.frame === 3 && L.modes === 3 && L.n === 3, JSON.stringify(L));
check('shows normal termination', await page.getByText('Normal termination (2 jobs)').isVisible());
{
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy all' }).click();
  const table = await page.evaluate(() => navigator.clipboard.readText());
  check('Copy all puts the results on the clipboard as a table for Excel', /^File\twater\.log/.test(table) && /Gibbs G\t-76\.405357\tHa/.test(table) && /Frequency 3 \(B2\)\t3849\.1257\tcm-1/.test(table), table.split('\n').slice(0, 4).join(' | '));
  await tab(page, 'Build');
  await page.getByRole('button', { name: 'Copy input' }).click();
  const gjf = await page.evaluate(() => navigator.clipboard.readText());
  check('Copy input puts the whole .gjf on the clipboard', /^%nprocshared/m.test(gjf) && /^#p B3LYP/m.test(gjf) && /^0 1$/m.test(gjf) && /^ ?O /m.test(gjf), gjf.split('\n').slice(0, 3).join(' | '));
}
{
  // the calculation guide writes the route, Link 0 and scan lines into the job
  await page.locator('#open-calc-guide').click();
  const dlg = page.getByRole('dialog', { name: 'Calculation guide' });
  await dlg.waitFor();
  await dlg.getByRole('radiogroup', { name: 'Calculation' }).getByRole('radio', { name: /UV-Vis/ }).click();
  await dlg.getByLabel('Solvent', { exact: true }).selectOption('Water');
  const est = await dlg.locator('#calc-estimate').innerText();
  check('the guide recommends CAM-B3LYP for UV-Vis and gives a rough time', (await dlg.locator('#calc-route').innerText()) === '#p TD=(NStates=10) CAM-B3LYP/6-31+G(d,p) SCRF=(SMD,Solvent=Water)' && /Rough time: (about|under)/.test(est), est.slice(0, 60));
  await dlg.getByRole('button', { name: 'Use for this molecule' }).click();
  let job = await page.evaluate(() => window.clausto.getState().mol.job);
  check('Use for this molecule puts the line in the .gjf (undoable)', job.route.startsWith('#p TD=(NStates=10) CAM-B3LYP') && job.link0[0] === '%nprocshared=4' && (await page.evaluate(() => window.clausto.getState().canUndo)), job.route);
  await page.locator('#open-calc-guide').click();
  const reopened = await Promise.all([dlg.getByRole('radiogroup', { name: 'Calculation' }).getByRole('radio', { name: /UV-Vis/ }), dlg.getByRole('radiogroup', { name: 'Method and basis set' }).getByRole('radio', { name: /^CAM-B3LYP/ }), dlg.getByLabel('Solvent', { exact: true })].map((l, i) => (i < 2 ? l.getAttribute('aria-checked') : l.inputValue())));
  check('the guide opens on the job that is set', reopened.join() === 'true,true,Water', reopened.join());
  await dlg.getByRole('radiogroup', { name: 'Calculation' }).getByRole('radio', { name: /Scan a bond/ }).click();
  await dlg.getByLabel('Atom numbers to scan or freeze').fill('1 2');
  await dlg.getByRole('button', { name: 'Use for this molecule' }).click();
  job = await page.evaluate(() => window.clausto.getState().mol.job);
  check('a scan adds opt=modredundant and the B 1 2 S line after the geometry', /opt=modredundant/.test(job.route) && job.trailing === 'B 1 2 S 10 0.100', `${job.route} | ${job.trailing}`);
  // options combine: tight convergence plus smooth vibration animations, and the time adds every choice up
  await page.locator('#open-calc-guide').click();
  await dlg.getByRole('radiogroup', { name: 'Calculation' }).getByRole('radio', { name: /Optimize \+ frequencies/ }).click();
  const timeOf = async () => (await dlg.locator('#calc-estimate').innerText()).replace(/\s+/g, ' ');
  const plain = await timeOf();
  await dlg.getByRole('radio', { name: /^Tight/ }).click();
  const smooth = dlg.getByRole('checkbox', { name: /Smooth vibration animations/ });
  await smooth.click();
  const comboRoute = await dlg.locator('#calc-route').innerText();
  const smoothCost = await smooth.innerText();
  const tightTime = await timeOf();
  check('options combine in the route: tight optimization with smooth vibration animations', /^#p opt=tight freq=hpmodes /.test(comboRoute) && (await smooth.getAttribute('aria-checked')) === 'true' && /no extra time/.test(smoothCost), `${comboRoute} | ${smoothCost.replace(/\s+/g, ' ')}`);
  await dlg.getByLabel('CPU cores').selectOption('16');
  await dlg.locator('#calc-breakdown-button').click();
  const sum = (await page.locator('#calc-breakdown').innerText()).replace(/\s+/g, ' ');
  check('the total multiplies every choice, shows how it adds up and the CPU time Gaussian prints', plain !== tightTime && /Optimization: ~\d+ steps \(tight ×1\.3\)/.test(sum) && /Frequencies/.test(sum) && /16 cores ÷11/.test(sum) && /CPU time, all 16 cores/.test(sum) && /CPU time ~/.test(await timeOf()), sum.slice(0, 160));
  await page.keyboard.press('Escape');
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await page.evaluate(() => { const s = window.clausto.getState(); s.undo(); s.undo(); });
}
// the same job written for ORCA: its own keywords, its own blocks, and atoms counted from 0 instead of 1
{
  await tab(page, 'Build');
  await page.evaluate(() => {
    window.clausto.getState().setJob({
      route: '#p B3LYP/def2SVP opt=modredundant EmpiricalDispersion=GD3BJ SCRF=(SMD,Solvent=Water)',
      trailing: 'B 1 2 S 10 0.1',
      link0: ['%nprocshared=8', '%mem=16GB'],
      title: 'Scan for ORCA',
    });
  });
  await page.locator('#job-orca').click();
  await page.waitForSelector('#orca-body');
  const inp = await page.locator('#orca-text').innerText();
  const orcaNotes = await page.locator('#orca-notes').innerText();
  const keywordLine = inp.split('\n').find((l) => l.startsWith('! ')) ?? '';
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('#orca-copy').click();
  await page.waitForTimeout(200);
  const onClipboard = await page.evaluate(() => navigator.clipboard.readText());
  check(
    'writes the Gaussian job as an ORCA input: its keywords, %maxcore per core, and the scan as first/last/how many',
    keywordLine === '! B3LYP def2-SVP D3BJ Opt CPCM(water)' &&
      /%pal nprocs 8 end/.test(inp) &&
      /%maxcore 1536/.test(inp) &&
      /%cpcm\n\s+smd true\n\s+SMDsolvent "water"\nend/.test(inp) &&
      /B 0 1 = \d+\.\d{4}, \d+\.\d{4}, 11/.test(inp) &&
      /\* xyz 0 1/.test(inp) &&
      onClipboard.trim() === inp.trim(),
    `${keywordLine} | ${(/B 0 1 = .*/.exec(inp) ?? [''])[0]} | clipboard matches ${onClipboard.trim() === inp.trim()}`,
  );
  check('says that ORCA counts atoms from 0 where Gaussian counts from 1, rather than shifting them silently', /numbers atoms from 0 and Gaussian from 1/.test(orcaNotes) && /per core/.test(orcaNotes), orcaNotes.replace(/\s+/g, ' ').slice(0, 110));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  await page.evaluate(() => window.clausto.getState().undo());
  await page.waitForTimeout(150);
}
// the submission script: it must ask the scheduler for what the input asks the program for
{
  await tab(page, 'Build');
  await page.evaluate(() => {
    window.clausto.getState().setJob({ route: '#p B3LYP/6-31G(d) opt freq', link0: ['%nprocshared=8', '%mem=16GB'], title: 'For the queue' });
  });
  await page.locator('#job-script').click();
  await page.waitForSelector('#jobscript-body');
  await page.locator('#js-hours').fill('24');
  await page.waitForTimeout(120);
  const slurmGaussian = await page.locator('#js-text').innerText();
  const jsNotes = (await page.locator('#js-notes').innerText()).replace(/\s+/g, ' ');
  const submit = await page.locator('#js-submit').innerText();
  check(
    'writes a SLURM script that asks for the cores and memory the input asks for, plus a margin so the job is not killed',
    /#SBATCH --ntasks=1\n#SBATCH --cpus-per-task=8/.test(slurmGaussian) &&
      /#SBATCH --mem=20480M/.test(slurmGaussian) && // 16 GB x 1.25
      /#SBATCH --time=24:00:00/.test(slurmGaussian) &&
      /--partition=CHANGE_ME/.test(slurmGaussian) &&
      /export GAUSS_SCRDIR=/.test(slurmGaussian) &&
      /formchk /.test(slurmGaussian) &&
      /^sbatch \S+\.sh$/.test(submit.trim()),
    `${(/--mem=\S+/.exec(slurmGaussian) ?? [''])[0]} | ${submit.trim()}`,
  );
  check('warns that the scheduler is deliberately asked for more memory than the job itself', /a quarter more than the 16\.0 GB/.test(jsNotes) && /shared memory inside one process/.test(jsNotes), jsNotes.slice(0, 130));

  // the trap: Gaussian's %nprocshared is threads in one process, ORCA's %pal is that many MPI processes
  await page.locator('#js-program').selectOption('orca');
  await page.waitForTimeout(150);
  const slurmOrca = await page.locator('#js-text').innerText();
  const orcaJsNotes = (await page.locator('#js-notes').innerText()).replace(/\s+/g, ' ');
  check(
    'turns the cores round for ORCA, because %pal is MPI and not shared memory',
    /#SBATCH --ntasks=8\n#SBATCH --cpus-per-task=1/.test(slurmOrca) && /ORCA=\$\(which orca\)/.test(slurmOrca) && /_trj\.xyz/.test(slurmOrca) && /copies of a serial job/.test(orcaJsNotes),
    `${(/--ntasks=\d+/.exec(slurmOrca) ?? [''])[0]} ${(/--cpus-per-task=\d+/.exec(slurmOrca) ?? [''])[0]}`,
  );

  await page.locator('#js-scheduler').selectOption('pbs');
  await page.waitForTimeout(150);
  const pbs = await page.locator('#js-text').innerText();
  await page.locator('#js-scheduler').selectOption('sge');
  await page.waitForTimeout(150);
  const sge = await page.locator('#js-text').innerText();
  const sgeNotes = (await page.locator('#js-notes').innerText()).replace(/\s+/g, ' ');
  check(
    'writes PBS and SGE too, with the per-slot memory SGE wants and nothing SLURM-only left in them',
    /#PBS -l nodes=1:ppn=8/.test(pbs) && /cd "\$PBS_O_WORKDIR"/.test(pbs) && !/SLURM_SUBMIT_DIR/.test(pbs) &&
      /#\$ -pe smp 8/.test(sge) && /#\$ -l h_vmem=2560M/.test(sge) && /h_vmem is per slot/.test(sgeNotes),
    `${(/-l mem=\S+/.exec(pbs) ?? [''])[0]} | ${(/h_vmem=\S+/.exec(sge) ?? [''])[0]}`,
  );

  await page.locator('#js-partition').fill('long');
  await page.waitForTimeout(150);
  await page.locator('#js-copy').click();
  await page.waitForTimeout(200);
  const scriptOnClipboard = await page.evaluate(() => navigator.clipboard.readText());
  check('the queue can be filled in, and the script copies as one piece', /-q long/.test(scriptOnClipboard) && scriptOnClipboard.trim().startsWith('#!/bin/bash'), scriptOnClipboard.split('\n').slice(0, 3).join(' | '));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  await page.evaluate(() => window.clausto.getState().undo());
  await page.waitForTimeout(150);
}
// an interaction energy without the basis set superposition error
{
  // the checks after this read the Gaussian log that is open now, so come back to this tab at the end
  const back = await page.evaluate(() => window.clausto.getState().activeTab);
  // a water dimer: two molecules, not bonded to each other
  const dimer = '6\nwater dimer\nO 0.000 0.000 0.000\nH 0.960 0.000 0.000\nH -0.240 0.930 0.000\nO 2.900 0.000 0.000\nH 3.860 0.000 0.000\nH 2.660 0.930 0.000\n';
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'dimer.xyz', mimeType: 'text/plain', buffer: Buffer.from(dimer) });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'dimer.xyz');
  await page.evaluate(() => window.dispatchEvent(new Event('clausto:counterpoise')));
  await page.waitForSelector('#counterpoise-body');
  const found = await page.locator('#cp-found').innerText();
  const rows = await page.$$eval('#cp-table tbody tr', (rs) => rs.map((r) => [...r.querySelectorAll('td')].slice(0, 3).map((t) => t.textContent)));
  const cost = await page.locator('#cp-cost').innerText();
  check('finds the two molecules and offers them as the two fragments', /2 separate molecules here, so 2 fragments/.test(found) && JSON.stringify(rows) === JSON.stringify([['1', 'H2O', '3'], ['2', 'H2O', '3']]), `${found.replace(/\s+/g, ' ').slice(0, 70)} | ${JSON.stringify(rows)}`);
  check('says what the job costs: five energies, not one', /5 energies/.test(cost) && /3× the time/.test(cost), cost.replace(/\s+/g, ' ').slice(0, 110));

  // charges that do not add up are refused before Gaussian would refuse them
  await page.locator('[data-cp-charge="1"]').fill('-1');
  await page.waitForTimeout(200);
  const chargeError = await page.locator('#cp-charge-error').innerText();
  const disabled = await page.locator('#cp-apply').isDisabled();
  check('will not write fragment charges that do not add up to the complex', /add up to -1, but the complex is 0/.test(chargeError.replace(/\s+/g, ' ')) && disabled === true, `${chargeError.replace(/\s+/g, ' ').slice(0, 80)} | disabled ${disabled}`);
  await page.locator('[data-cp-charge="2"]').fill('1');
  await page.waitForTimeout(200);
  check('and allows them once they do', (await page.locator('#cp-apply').isDisabled()) === false && (await page.locator('#cp-charge-error').count()) === 0);
  await page.locator('[data-cp-charge="1"]').fill('0');
  await page.locator('[data-cp-charge="2"]').fill('0');
  await page.waitForTimeout(200);

  await page.locator('#cp-apply').click();
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => { const s = window.clausto.getState(); return { frag: s.mol.atoms.map((a) => a.fragment), route: s.mol.job.route, fragments: s.mol.job.fragments, msg: s.message, undo: s.canUndo }; });
  check('writes the fragments, the charges and the route in one undo step', JSON.stringify(after.frag) === JSON.stringify([1, 1, 1, 2, 2, 2]) && /counterpoise=2$/.test(after.route) && after.fragments.length === 2 && after.undo === true && /5 energies/.test(after.msg), `${after.route} | ${after.msg.slice(0, 60)}`);

  const precheckText = (await page.locator('#precheck').count()) ? (await page.locator('#precheck').innerText()).replace(/\s+/g, ' ') : '(no panel)';
  check('the pre-run checks are happy with a well-formed counterpoise job', !/counterpoise/i.test(precheckText), precheckText.slice(0, 110));

  // break it on purpose: counterpoise in the route with the fragments taken off
  await page.evaluate(() => window.dispatchEvent(new Event('clausto:counterpoise')));
  await page.waitForSelector('#cp-clear');
  await page.locator('#cp-clear').click();
  await page.waitForTimeout(300);
  await page.evaluate(() => window.clausto.getState().setJob({ route: '#p B3LYP/6-31G(d) counterpoise=2' }));
  await page.waitForTimeout(400);
  const broken = (await page.locator('#precheck').innerText()).replace(/\s+/g, ' ');
  check('and catch a counterpoise route whose fragments were never assigned', /no atom has been put in a fragment/.test(broken), broken.slice(0, 130));

  // put the tabs back as they were
  await page.evaluate((keep) => {
    const s = window.clausto.getState();
    for (const t of s.tabs) if (t.id !== keep && t.fileName === 'dimer.xyz') s.closeTab(t.id);
    window.clausto.getState().switchTab(keep);
  }, back);
  await page.waitForTimeout(250);
}
// a multi-frame .xyz: every frame, not just the first one
{
  // the checks after this one read the Gaussian log that is open now, so come back to this tab at the end
  const back = await page.evaluate(() => window.clausto.getState().activeTab);
  // an ORCA optimization path: same atoms every frame, energy on the comment line
  const frame = (z, e) => `3\nCoordinates from ORCA-job water E ${e.toFixed(8)}\nO 0.000 0.000 0.000\nH 0.960 0.000 ${z.toFixed(3)}\nH -0.240 0.930 0.000\n`;
  const trj = [frame(0.00, -76.01), frame(0.05, -76.02), frame(0.08, -76.025), frame(0.09, -76.0262)].join('');
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water_trj.xyz', mimeType: 'text/plain', buffer: Buffer.from(trj) });
  await page.waitForSelector('#trajectory-body');
  const notes = (await page.locator('#traj-notes').innerText()).replace(/\s+/g, ' ');
  check('offers the two readings of a multi-frame xyz and says what is in it', /4 frames, all with the same 3 atoms in the same order/.test(notes) && /Every frame's comment carries an energy/.test(notes), notes.slice(0, 120));
  await page.locator('#traj-path').click();
  await page.waitForTimeout(400);
  const st = await page.evaluate(() => { const s = window.clausto.getState(); return { frames: s.log?.frames.length, kind: s.log?.kind, e: s.log?.frames.map((f) => f.energy), frame: s.frame, atoms: s.mol.atoms.length }; });
  check('keeps every frame, not just the first, with the energies it found', st.frames === 4 && st.kind === 'trajectory' && Math.abs(st.e[3] + 76.0262) < 1e-9 && st.frame === 3, JSON.stringify(st));
  const pill = await page.locator('#traj-pill').innerText();
  const what = await page.locator('#traj-what').innerText();
  const noTermination = await page.locator('.status-pill.bad').count();
  const noProfile = await page.locator('#open-profile').count();
  check('says it is geometries from a file, not a Gaussian run that failed to terminate', /4 frames read from the file/.test(pill) && /no frequencies, no thermochemistry/.test(what) && noTermination === 0 && noProfile === 0, `${pill} | bad pills ${noTermination} | profile ${noProfile}`);
  await page.locator('#step-slider').fill('0');
  await page.waitForTimeout(250);
  const z0 = await page.evaluate(() => window.clausto.getState().mol.atoms[1].position[2]);
  check('the step slider walks the path', Math.abs(z0) < 1e-6, String(z0));

  // the same file read as a set of structures instead
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'confs.xyz', mimeType: 'text/plain', buffer: Buffer.from(trj) });
  await page.waitForSelector('#trajectory-body');
  const before = await page.evaluate(() => window.clausto.getState().tabs.length);
  await page.locator('#traj-tabs').click();
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => { const s = window.clausto.getState(); return { tabs: s.tabs.length, names: s.tabs.map((t) => t.fileName).filter((n) => n.startsWith('confs')) }; });
  check('or opens each frame in its own tab, numbered, ready for the batch', after.names.length === 4 && after.names[0] === 'confs-1.gjf' && after.tabs >= before + 3, JSON.stringify(after.names));

  // an ORCA output is not a Gaussian one
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'job.out', mimeType: 'text/plain', buffer: Buffer.from('        * O   R   C   A *\n\nFINAL SINGLE POINT ENERGY      -76.026538610000\n') });
  await page.waitForTimeout(500);
  const said = await page.evaluate(() => window.clausto.getState().message);
  check('says what an ORCA .out is and where its geometry lives, instead of a Gaussian parse error', /is an ORCA output/.test(said) && /job_trj\.xyz/.test(said), said.slice(0, 150));

  // a single-structure xyz still just opens
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'one.xyz', mimeType: 'text/plain', buffer: Buffer.from('3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n') });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'one.xyz');
  const single = await page.evaluate(() => { const s = window.clausto.getState(); return { log: !!s.log, atoms: s.mol.atoms.length, dialog: !!document.querySelector('#trajectory-body') }; });
  check('one structure in the file is still just a structure', single.log === false && single.atoms === 3 && single.dialog === false, JSON.stringify(single));

  // put the tabs back as they were: the checks after this one read the Gaussian log that was open
  await page.evaluate((keep) => {
    const s = window.clausto.getState();
    for (const t of s.tabs) if (t.id !== keep && /^(water_trj|confs|one)/.test(t.fileName)) s.closeTab(t.id);
    window.clausto.getState().switchTab(keep);
  }, back);
  await page.waitForTimeout(250);
}
// the same job on many structures: one array, one checkpoint each, and a pre-run check on every one of them
{
  const water = (z) => `3\nwater\nO 0.000 0.000 0.000\nH 0.960 0.000 ${z.toFixed(3)}\nH -0.240 0.930 ${z.toFixed(3)}\n`;
  // the third one has two atoms on top of each other, which is a reason a job will not start at all
  const broken = '3\nbroken\nO 0.000 0.000 0.000\nO 0.050 0.000 0.000\nH 0.960 0.000 0.000\n';
  const openIt = async (name, text) => {
    await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    await page.waitForFunction((n) => window.clausto.getState().fileName === n, name);
  };
  await openIt('batch-a.xyz', water(0));
  await openIt('batch-b.xyz', water(0.2));
  await openIt('batch-broken.xyz', broken);
  await page.evaluate(() => window.dispatchEvent(new Event('clausto:batch')));
  await page.waitForSelector('#batch-body');
  // earlier checks left other tabs open, so run the batch on these three alone
  const mine = ['batch-a.xyz', 'batch-b.xyz', 'batch-broken.xyz'];
  const ids = await page.$$eval('#batch-table tbody tr', (rows) => rows.map((r) => [r.getAttribute('data-batch-row'), r.children[1].textContent]));
  for (const [id, name] of ids) if (!mine.includes(name)) await page.locator(`[data-batch-pick="${id}"]`).uncheck();
  await page.locator('#batch-name').fill('conformers');
  await page.locator('#batch-hours').fill('6');
  await page.locator('#batch-max').fill('4');
  await page.waitForTimeout(200);
  const willBe = await page.$$eval('#batch-table tbody tr', (rows) => rows.filter((r) => r.querySelector('input').checked).map((r) => r.children[3].textContent));
  const batchScript = await page.locator('#batch-script').innerText();
  const batchSummary = await page.locator('#batch-summary').innerText();
  const stops = (await page.locator('#batch-stops').innerText()).replace(/\s+/g, ' ');
  check(
    'writes one array job over every ticked structure, each input named and listed in order',
    JSON.stringify(willBe) === JSON.stringify(['batch-a.gjf', 'batch-b.gjf', 'batch-broken.gjf']) &&
      /#SBATCH --array=1-3%4/.test(batchScript) &&
      /sed -n "\$\{IDX\}p" conformers\.jobs\.txt/.test(batchScript) &&
      /g16 < "\$IN" > "\$NAME\.log"/.test(batchScript) &&
      /5 files: 3 inputs/.test(batchSummary) &&
      /sbatch conformers\.sh/.test(batchSummary),
    `${JSON.stringify(willBe)} | ${batchSummary.replace(/\s+/g, ' ').slice(0, 90)}`,
  );
  check('says which of them will not start, before the queue says so two days later', /1 of these will not run as they are/.test(stops) && /batch-broken\.xyz/.test(stops) && /almost on top of each other/.test(stops), stops.slice(0, 140));

  await page.locator('#batch-copy-list').click();
  await page.waitForTimeout(200);
  const listed = await page.evaluate(() => navigator.clipboard.readText());
  check('the list is the inputs in the order the array runs them', listed.trim() === 'batch-a.gjf\nbatch-b.gjf\nbatch-broken.gjf', JSON.stringify(listed));

  await page.locator('#batch-program').selectOption('orca');
  await page.waitForTimeout(200);
  const orcaBatch = await page.locator('#batch-script').innerText();
  const orcaWillBe = await page.$$eval('#batch-table tbody tr', (rows) => rows.filter((r) => r.querySelector('input').checked).map((r) => r.children[3].textContent));
  check('switching to ORCA renames the inputs and turns the cores into MPI tasks', orcaWillBe.every((n) => n.endsWith('.inp')) && /#SBATCH --ntasks=4\n#SBATCH --cpus-per-task=1/.test(orcaBatch) && /"\$ORCA" "\$IN"/.test(orcaBatch), `${orcaWillBe.join(',')} | ${(/--ntasks=\d+/.exec(orcaBatch) ?? [''])[0]}`);

  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  for (const name of mine) {
    await page.evaluate((n) => { const s = window.clausto.getState(); const t = s.tabs.find((x) => x.fileName === n); if (t) s.closeTab(t.id); }, name);
    await page.waitForTimeout(80);
  }
}
await tab(page, 'Results');
await page.locator('#step-slider').fill('0');
const z0 = await page.evaluate(() => window.clausto.getState().mol.atoms[0].position[2]);
check('step slider shows the first geometry', Math.abs(z0 - 0.124444) < 1e-6, String(z0));
await page.locator('.modes .mode-table tbody tr').first().click();
await page.waitForTimeout(300);
const a1 = await page.evaluate(() => JSON.stringify(window.clausto.getState().mol.atoms[1].position));
await page.waitForTimeout(170);
const a2 = await page.evaluate(() => JSON.stringify(window.clausto.getState().mol.atoms[1].position));
check('clicking a frequency animates the vibration', a1 !== a2);
if (outDir) await page.screenshot({ path: join(outDir, 'clausto-log.png') });
await page.getByRole('button', { name: 'Stop' }).click();
const zf = await page.evaluate(() => window.clausto.getState().mol.atoms[1].position[1]);
check('Stop returns to the final geometry', Math.abs(zf - 0.763239) < 1e-6, String(zf));
// IR spectrum: one band per vibration; clicking a band plays it, arrow keys step to the next
{
  const sticks = await page.locator('.ir-chart line.stick').count();
  check('the IR spectrum draws a band for each vibration', sticks === 3, String(sticks));
  const box = await page.locator('.ir-chart line.stick[data-mode="1"]').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  let m = await page.evaluate(() => window.clausto.getState().mode);
  check('clicking an IR band plays that vibration', m === 1, String(m));
  await page.keyboard.press('ArrowRight');
  m = await page.evaluate(() => window.clausto.getState().mode);
  check('arrow keys on the spectrum step to the next band (lower wavenumber)', m === 0, String(m));
  await page.locator('#ir-scale').fill('0.96');
  const peak = await page.locator('.ir-chart line.stick[data-mode="2"] title').textContent();
  check('the scale factor moves the bands', /^3695 cm⁻¹/.test(peak), peak);
  await page.locator('#ir-scale').fill('1');
  await page.locator('.ir-chart').focus();
  await page.keyboard.press('Escape');
  m = await page.evaluate(() => window.clausto.getState().mode);
  check('Escape on the spectrum stops the vibration', m === null, String(m));
  // your own measured spectrum, laid over the calculated one: a JCAMP-DX file whose bands sit at 0.955 of the calculated ones
  const jdx = await page.evaluate(() => {
    const modes = window.clausto.getState().log.modes.map((m) => [m.frequency * 0.955, m.irIntensity]);
    const ys = [];
    for (let x = 400; x <= 4000; x += 2) ys.push(modes.reduce((a, [c, i]) => a + (i * (9 * 9)) / ((x - c) ** 2 + 9 * 9), 0));
    const top = Math.max(...ys);
    const t = ys.map((v) => Math.round(1000 * (1 - (0.9 * v) / top))); // %T x10, written with YFACTOR 0.1
    const rows = [];
    for (let i = 0; i < t.length; i += 10) rows.push(`${400 + i * 2} ${t.slice(i, i + 10).join(' ')}`);
    return `##TITLE= water (film)\n##JCAMP-DX= 4.24\n##DATA TYPE= INFRARED SPECTRUM\n##XUNITS= 1/CM\n##YUNITS= TRANSMITTANCE\n##XFACTOR= 1.0\n##YFACTOR= 0.1\n##FIRSTX= 400.0\n##LASTX= ${400 + (t.length - 1) * 2}\n##NPOINTS= ${t.length}\n##XYDATA= (X++(Y..Y))\n${rows.join('\n')}\n##END=\n`;
  });
  await page.setInputFiles('#ir-measured input[type=file]', { name: 'water-measured.jdx', mimeType: 'text/plain', buffer: Buffer.from(jdx) });
  await page.waitForSelector('#ir-fit', { timeout: 20000 });
  const meas = await page.evaluate(() => window.clausto.getState().message);
  const fitBtn = await page.locator('#ir-use-fit').innerText();
  check('reads a measured IR spectrum (JCAMP-DX, transmittance) and fits the scale factor to it', /water-measured\.jdx: 1801 points\./.test(meas) && /line up best at scale 0\.955 \(\d+% overlap\)\./.test(meas) && /0\.955/.test(fitBtn) && (await page.locator('.ir-chart path.measured').count()) === 1, `${meas} · ${fitBtn}`);
  await page.locator('#ir-use-fit').click();
  const scaled = await page.inputValue('#ir-scale');
  await page.locator('#ir-measured-remove').click();
  check('its scale factor goes into the spectrum, and removing the measurement puts the chart back', scaled === '0.955' && (await page.locator('.ir-chart path.measured').count()) === 0 && (await page.locator('#ir-measured-open').count()) === 1, scaled);
  await page.locator('#ir-scale').fill('1');
}
// TD-DFT, NMR and charges from the same kind of output: UV-Vis spectrum, shifts vs TMS, charges coloured on the atoms
{
  const extra = [
    ' Excitation energies and oscillator strengths:', '',
    ' Excited State   1:      Singlet-B1     7.1081 eV  174.43 nm  f=0.0164  <S**2>=0.000', '       5 ->   6         0.70322',
    ' Excited State   2:      Singlet-A2     8.8941 eV  139.40 nm  f=0.0000  <S**2>=0.000', '       5 ->   7         0.70429',
    ' Excited State   3:      Singlet-A1     9.4652 eV  130.99 nm  f=0.0815  <S**2>=0.000', '       4 ->   6         0.68991', '       5 ->   8        -0.11002',
    ' SCF GIAO Magnetic shielding tensor (ppm):',
    '      1  O    Isotropic =   325.1234   Anisotropy =    45.1234', '      2  H    Isotropic =    31.0450   Anisotropy =    19.1234', '      3  H    Isotropic =    31.0450   Anisotropy =    19.1234',
    ' Mulliken charges:', '               1', '     1  O   -0.869512', '     2  H    0.434756', '     3  H    0.434756', ' Sum of Mulliken charges =   0.00000', '',
  ].join('\n');
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water-td.log', mimeType: 'text/plain', buffer: Buffer.concat([logText, Buffer.from(extra)]) });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'water-td.log');
  await tab(page, 'Results');
  const uv = await page.locator('.uv-chart line.stick').count();
  check('UV-Vis: a line for each excited state', uv === 3, String(uv));
  await page.locator('.uvvis tbody tr').nth(2).click();
  const detail = await page.locator('.uv-detail').textContent();
  check('clicking a state names its orbital excitations (H-1→L 95%)', /State 3/.test(detail) && /H-1→L 95%/.test(detail), detail);
  // the same comparison on the UV-Vis chart, from two columns of numbers this time: one band three quarters of the way across
  const plotted = /([\d.]+) to ([\d.]+) nm/.exec(await page.locator('.uv-chart').getAttribute('aria-label'));
  const centre = Math.round(+plotted[1] + 0.75 * (+plotted[2] - +plotted[1]));
  const rows = ['nm,A'];
  for (let nm = +plotted[1]; nm <= +plotted[2]; nm += 0.5) rows.push(`${nm},${Math.exp(-(((nm - centre) / 8) ** 2)).toFixed(5)}`);
  await page.setInputFiles('#uv-measured input[type=file]', { name: 'water-uv.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
  await page.waitForSelector('#uv-match', { timeout: 20000 });
  const uvMatch = await page.locator('#uv-match').innerText();
  const uvDetail = await page.locator('#uv-match-detail').innerText();
  const read = /calculated (\d+) nm, measured (\d+) nm — (\d+) nm to the (red|blue)/.exec(uvDetail);
  check('lays a measured UV-Vis spectrum over the calculated one and says how far apart the bands are', /\d+% match/.test(uvMatch) && !!read && +read[2] === centre && +read[3] === centre - +read[1] && read[4] === 'red' && (await page.locator('.uv-chart path.measured').count()) === 1, `band at ${centre} nm · ${uvMatch} · ${uvDetail.slice(0, 70)}`);
  await page.locator('#uv-measured-remove').click();
  const nmrRow = await page.locator('.nmr tbody tr').first().textContent();
  check('NMR: equivalent H grouped, shift from the TMS reference', /H2, H3/.test(nmrRow) && /0\.83/.test(nmrRow), nmrRow);
  await page.locator('#tms-h').fill('32.05');
  check('changing the TMS reference changes the shift', /1\.00/.test(await page.locator('.nmr tbody tr').first().textContent()));
  await page.locator('.nmr tbody tr').first().click();
  const sel = await page.evaluate(() => window.clausto.getState().selection.join());
  check('clicking an NMR signal selects its atoms', sel === '1,2', sel);
  await page.getByLabel('Colour atoms by charge').check();
  const legend = await page.locator('.charge-legend').textContent();
  check('charges colour the atoms, with a scale from −0.87 to +0.87', /−0\.87/.test(legend) && /\+0\.87/.test(legend), legend);
  if (outDir) await page.screenshot({ path: join(outDir, 'clausto-charges.png') });
  await page.getByLabel('Colour atoms by charge').uncheck();
}
// the other spectra a job can print: Raman and VCD under the frequencies, ECD under the excited states
{
  const IR_ROW = ' IR Inten    --     75.3217                 1.6528                17.8935';
  const withRaman = String(logText).replace(
    IR_ROW,
    [IR_ROW, ' Raman Activ --      2.5000                85.0000                30.0000', ' Depolar (P) --      0.7500                 0.1000                 0.7500', ' Rot. str.   --    -12.0000                 4.0000                20.0000'].join('\n'),
  );
  const ecdBlock = [
    ' Excitation energies and oscillator strengths:',
    '',
    ' Excited State   1:      Singlet-B1     7.1081 eV  174.43 nm  f=0.0164  <S**2>=0.000',
    '       5 ->   6         0.70322',
    ' Excited State   2:      Singlet-A2     8.8941 eV  139.40 nm  f=0.0100  <S**2>=0.000',
    '       5 ->   7         0.70429',
    ' <0|del|b> * <b|rxdel|0> + <0|del|b> * <b|r+rxdel|0>',
    '      state          XX          YY          ZZ     R(velocity)    E-M Angle',
    '         1         1.1000      2.2000      3.3000        29.0000      95.12',
    '         2         0.0000      0.0000      0.0000         0.0000      90.00',
    ' 1/2[<0|r|b>*<b|rxdel|0> + (<0|rxdel|b>*<b|r|0>)*]',
    '      state          XX          YY          ZZ     R(length)',
    '         1         1.0000      2.0000      3.0000        30.0000',
    '         2         0.0000      0.0000      0.0000         0.0000',
    ' 1/2[<0|r|b>*<b|r|0>]',
    '',
  ].join('\n');
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water-raman-vcd-ecd.log', mimeType: 'text/plain', buffer: Buffer.from(`${withRaman}\n${ecdBlock}`) });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'water-raman-vcd-ecd.log');
  await tab(page, 'Results');
  await page.waitForSelector('#ir-kinds');
  const kinds = await page.$$eval('#ir-kinds button', (b) => b.map((x) => x.textContent));
  const strongest = async () => {
    const vals = await page.$$eval('.ir line.stick', (ls) => ls.map((l) => ({ mode: l.dataset.mode, h: Math.abs(+l.getAttribute('y2') - +l.getAttribute('y1')), title: l.querySelector('title')?.textContent ?? '' })));
    return vals.reduce((a, b) => (b.h > a.h ? b : a));
  };
  const irTop = await strongest();
  await page.click('#ir-kind-raman');
  const ramanTop = await strongest();
  check('a job with freq=raman offers the Raman spectrum, where a different band is the strongest', kinds.join('/') === 'IR/Raman/VCD' && irTop.mode === '0' && ramanTop.mode === '1' && /arb\./.test(ramanTop.title), `${kinds.join('/')} | IR mode ${irTop.mode}, Raman mode ${ramanTop.mode} | ${ramanTop.title}`);
  // the laser matters: scattering goes as the fourth power of the scattered frequency, so a redder laser gives less
  const intensityOf = (t) => +(/,\s*([\d.]+) arb\./.exec(t)?.[1] ?? 0);
  await page.fill('#ir-laser', '785');
  const redder = await strongest();
  const drop = intensityOf(ramanTop.title) / intensityOf(redder.title);
  await page.fill('#ir-laser', '532');
  await page.click('#ir-kind-vcd');
  // a VCD chart hangs from a zero line through the middle, so its bands point both ways
  const vcd = await page.$$eval('.ir line.stick', (ls) => ls.map((l) => +l.getAttribute('y2') - +l.getAttribute('y1')));
  const modeCols = await page.$$eval('.modes thead th', (h) => h.map((x) => x.textContent));
  const modeRow = await page.$$eval('#mode-row-0 td', (t) => t.map((x) => x.textContent));
  check('VCD is drawn about a zero line, with the one negative band pointing the other way, and the table gains both columns', vcd.length === 3 && vcd.filter((d) => d > 0).length === 1 && vcd.filter((d) => d < 0).length === 2 && modeCols.join('/') === '#/cm\u207b\u00b9/Sym./Motion/IR/Raman/R' && modeRow.join('/') === `1/1713.1/A1/${modeRow[3]}/75.3/2.50/-12.0`, `${vcd.map((d) => d.toFixed(1)).join(' ')} | ${modeCols.join('/')} | ${modeRow.join('/')}`);
  check('the Raman laser wavelength changes the intensities, as the fourth power of the scattered frequency', redder.mode === '1' && drop > 7.5 && drop < 8.1, `532 nm is ${drop.toFixed(2)}x 785 nm (expected ${(((1e7 / 532 - 3727) / (1e7 / 785 - 3727)) ** 4).toFixed(2)})`);
  // ECD: the same excited states, but each band signed by its rotatory strength
  await page.waitForSelector('#uv-kind-ecd');
  const rColumn = await page.$$eval('.uvvis thead th', (h) => h.map((x) => x.textContent));
  await page.click('#uv-kind-ecd');
  const axis = await page.$$eval('.uvvis text.tick', (t) => t.map((x) => x.textContent).filter((x) => /calculated/.test(x ?? ''))[0]);
  const heading = await page.locator('.uvvis h3').innerText();
  check('a TD-DFT job with rotatory strengths offers ECD, and names the strongest Cotton effect', rColumn.includes('R') && /^\u0394\u03b5, calculated/.test(axis ?? '') && /ECD/.test(heading) && /strongest Cotton effect at 174 nm \(R = 30\.0\)/.test(heading), `${rColumn.join(',')} | ${axis} | ${heading}`);
  // a measurement whose bands point the other way says the sample is the other enantiomer
  const plotted = /([\d.]+) to ([\d.]+) nm/.exec(await page.locator('.uv-chart').getAttribute('aria-label'));
  const mirror = ['nm,de'];
  for (let nm = +plotted[1]; nm <= +plotted[2]; nm += 0.5) mirror.push(`${nm},${(-Math.exp(-(((nm - 174.4) / 12) ** 2))).toFixed(5)}`);
  await page.setInputFiles('#uv-measured input[type=file]', { name: 'measured-ecd.csv', mimeType: 'text/csv', buffer: Buffer.from(mirror.join('\n')) });
  await page.waitForSelector('#uv-ecd');
  const verdict = await page.locator('#uv-ecd').innerText();
  const detail = await page.locator('#uv-match-detail').innerText();
  check('a measured ECD that is the mirror of the calculated one says it is the other enantiomer', /mirrored — the other enantiomer/.test(verdict) && /calculated 17\d nm \(positive\), measured 17\d nm \(negative\) — the same band/.test(detail), `${verdict} | ${detail.slice(0, 90)}`);
  await page.locator('#uv-measured-remove').click();
  await page.click('#uv-kind-abs');
}
// .cube: an orbital surface (±isovalue) on the molecule shown when the atoms match; the slider changes it
{
  const cubeText = await page.evaluate(() => {
    const B = 0.529177210903;
    const atoms = window.clausto.getState().mol.atoms;
    const Z = { O: 8, H: 1, C: 6 };
    const n = 24, h = 0.35, o = -((n - 1) * h) / 2;
    const out = [' water p orbital', ' made for the test', `   -${atoms.length}   ${o.toFixed(6)}   ${o.toFixed(6)}   ${o.toFixed(6)}`];
    for (let a = 0; a < 3; a++) out.push(`   ${n}   ${[0, 1, 2].map((b) => (a === b ? h : 0).toFixed(6)).join('   ')}`);
    for (const a of atoms) out.push(`   ${Z[a.element]}   ${Z[a.element]}.000000   ${a.position.map((v) => (v / B).toFixed(6)).join('   ')}`);
    out.push('    1    5');
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const row = [];
      for (let k = 0; k < n; k++) { const [x, y, z] = [o + i * h, o + j * h, o + k * h]; row.push((x * Math.exp(-(x * x + y * y + z * z) / 4)).toExponential(5)); }
      for (let s = 0; s < n; s += 6) out.push(' ' + row.slice(s, s + 6).join(' '));
    }
    return out.join('\n');
  });
  const tabsBefore = await page.evaluate(() => window.clausto.getState().tabs.length);
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'homo.cube', mimeType: 'text/plain', buffer: Buffer.from(cubeText) });
  await page.waitForSelector('.volume-panel', { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => +(document.documentElement.dataset.surfaceTriangles ?? 0) > 0, null, { timeout: 5000 }).catch(() => {});
  const tri0 = await page.evaluate(() => +(document.documentElement.dataset.surfaceTriangles ?? 0));
  const tabsAfter = await page.evaluate(() => window.clausto.getState().tabs.length);
  const iso = `${await page.locator('.iso-sign').textContent().catch(() => '')}${await page.inputValue('#iso-value').catch(() => '')}`;
  check('a .cube orbital opens on the matching molecule (same tab) with ± surfaces at 0.02', tri0 > 100 && tabsAfter === tabsBefore && iso === '±0.020', `${tri0} triangles, tabs ${tabsBefore}→${tabsAfter}, iso ${iso}`);
  await page.locator('#iso-slider').fill('900');
  await page.waitForFunction((t) => +(document.documentElement.dataset.surfaceTriangles ?? 0) !== t, tri0, { timeout: 5000 }).catch(() => {});
  const tri1 = await page.evaluate(() => +(document.documentElement.dataset.surfaceTriangles ?? 0));
  check('the isovalue slider redraws the surface', tri1 !== tri0, `${tri0} → ${tri1}`);
  if (outDir) await page.screenshot({ path: join(outDir, 'clausto-cube.png') });
  await page.getByRole('button', { name: 'Remove the surface' }).click();
  check('the surface can be removed', !(await page.locator('.volume-panel').count()));
  // a density cube, then a potential cube on the same grid: the potential colours the density surface
  const sameGridCube = (title, f) => {
    const lines = cubeText.split('\n');
    const head = lines.slice(0, 6 + Math.abs(parseInt(lines[2], 10))).map((l, i) => (i === 0 ? ` ${title}` : i === 2 ? l.replace(/^(\s*)-/, '$1') : l));
    const n = 24, h = 0.35, o = -((n - 1) * h) / 2;
    const out = [...head];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const row = [];
      for (let k = 0; k < n; k++) row.push(f(o + i * h, o + j * h, o + k * h).toExponential(5));
      for (let s = 0; s < n; s += 6) out.push(' ' + row.slice(s, s + 6).join(' '));
    }
    return out.join('\n');
  };
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'density.cube', mimeType: 'text/plain', buffer: Buffer.from(sameGridCube('density', (x, y, z) => Math.exp(-(x * x + y * y + z * z)))) });
  await page.waitForFunction(() => +(document.documentElement.dataset.surfaceTriangles ?? 0) > 0, null, { timeout: 5000 }).catch(() => {});
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'potential.cube', mimeType: 'text/plain', buffer: Buffer.from(sameGridCube('potential', (x) => 0.05 * x)) });
  await page.waitForFunction(() => document.documentElement.dataset.surfaceColored === 'true', null, { timeout: 5000 }).catch(() => {});
  const mappedName = await page.locator('.mapped-name').textContent().catch(() => '');
  check('a potential .cube on the same grid colours the density surface', mappedName === 'Coloured by potential.cube' && (await page.evaluate(() => document.documentElement.dataset.surfaceColored)) === 'true', mappedName);
  await page.getByRole('button', { name: 'Remove the surface' }).click();
}
// .fchk: orbitals computed in the app from the basis set; the HOMO shows first, the ladder picks others or the density
{
  const fchk = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'io', 'fixtures', 'h2-sto3g-synthetic.fchk'));
  const tabsBefore = await page.evaluate(() => window.clausto.getState().tabs.length);
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'h2.fchk', mimeType: 'text/plain', buffer: fchk });
  await page.waitForSelector('.mo-ladder', { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => +(document.documentElement.dataset.surfaceTriangles ?? 0) > 0, null, { timeout: 10000 }).catch(() => {});
  const rows = await page.locator('.mo-row').allTextContents();
  const homoSel = await page.locator('.mo-row[aria-selected=true]').textContent().catch(() => '');
  const tri0 = await page.evaluate(() => +(document.documentElement.dataset.surfaceTriangles ?? 0));
  const tabsAfter = await page.evaluate(() => window.clausto.getState().tabs.length);
  check('a .fchk opens in a new tab, lists its orbitals and draws the HOMO', rows.length === 2 && /^HOMO/.test(homoSel) && tri0 > 50 && tabsAfter === tabsBefore + 1, `${rows.join(' | ')}; selected ${homoSel}; ${tri0} triangles; tabs ${tabsBefore}→${tabsAfter}`);
  await page.locator('.mo-row[data-mo="2"]').click();
  await page.waitForFunction(() => document.querySelector('.mo-row[data-mo="2"]')?.getAttribute('aria-selected') === 'true' && !document.querySelector('.mo-progress'), null, { timeout: 10000 }).catch(() => {});
  await page.waitForFunction((t) => +(document.documentElement.dataset.surfaceTriangles ?? 0) !== t, tri0, { timeout: 5000 }).catch(() => {});
  const tri1 = await page.evaluate(() => +(document.documentElement.dataset.surfaceTriangles ?? 0));
  const comment = await page.evaluate(() => document.querySelector('.volume-panel b')?.getAttribute('title') ?? '');
  check('clicking the LUMO computes and draws it instead', tri1 > 50 && tri1 !== tri0 && /LUMO \(MO 2\)/.test(comment), `${tri0} → ${tri1}; ${comment.replace(/\n/g, ' / ')}`);
  await page.getByRole('button', { name: 'Density', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.iso-sign')?.textContent === '', null, { timeout: 10000 }).catch(() => {});
  const iso = await page.inputValue('#iso-value').catch(() => '');
  check('Density draws the electron density at 0.0004', iso === '4.0e-4', iso);
  await page.locator('#esp-toggle').check();
  await page.waitForFunction(() => document.documentElement.dataset.surfaceColored === 'true', null, { timeout: 15000 }).catch(() => {});
  const colored = await page.evaluate(() => document.documentElement.dataset.surfaceColored);
  const range = await page.locator('#esp-range').inputValue().catch(() => '');
  check('Colour by potential maps the electrostatic potential onto the density', colored === 'true' && +range > 0, `coloured ${colored}, range ±${range}`);
  await page.locator('#iso-slider').fill('400');
  await page.waitForFunction(() => document.documentElement.dataset.surfaceColored === 'false', null, { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => document.documentElement.dataset.surfaceColored === 'true', null, { timeout: 15000 }).catch(() => {});
  const recolored = await page.evaluate(() => document.documentElement.dataset.surfaceColored);
  check('after the isovalue changes, the potential is computed again on the new surface', recolored === 'true', recolored);
  if (outDir) await page.screenshot({ path: join(outDir, 'clausto-fchk.png') });
  const [cubeDl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.getByRole('button', { name: 'Save the grid as a .cube file' }).click()]);
  const saved = readFileSync(await cubeDl.path(), 'utf8');
  check('the computed density saves as a .cube that opens again', cubeDl.suggestedFilename() === 'h2-density.cube' && /^\s*2\s+-?\d/m.test(saved.split('\n')[2]) && saved.split('\n').length > 1000, `${cubeDl.suggestedFilename()}, ${saved.split('\n').length} lines`);
  await tab(page, 'Animate');
  await page.selectOption('#anim-source', 'still');
  const [glbDl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#export-glb')]);
  const gbuf = readFileSync(await glbDl.path());
  const gjson = JSON.parse(gbuf.subarray(20, 20 + gbuf.readUInt32LE(12)).toString('utf8'));
  const gnames = [...(gjson.nodes ?? []).map((n) => n.name), ...(gjson.meshes ?? []).map((m) => m.name)];
  check('a .glb export carries the potential-coloured density surface', gnames.includes('density_potential') && gjson.meshes.some((m) => m.primitives.some((p) => p.attributes.COLOR_0 !== undefined)), [...new Set(gnames)].join(', '));
  // the orbital show: a turn, the surface grows out of the atoms, a turn; the .glb keeps both
  await page.selectOption('#anim-source', 'orbital');
  await page.fill('#show-spin', '1');
  await page.fill('#show-grow', '1');
  await page.click('#anim-play');
  // the show holds the surface back while the molecule makes its first turn
  await page.waitForFunction(() => document.documentElement.dataset.surfaceGrow !== undefined && +document.documentElement.dataset.surfaceGrow < 0.5, null, { timeout: 5000 }).catch(() => {});
  const growing = await page.evaluate(() => document.documentElement.dataset.surfaceGrow);
  await page.click('#anim-play');
  await page.waitForFunction(() => document.documentElement.dataset.surfaceGrow === '1.00', null, { timeout: 5000 }).catch(() => {});
  const grownBack = await page.evaluate(() => document.documentElement.dataset.surfaceGrow);
  check('the orbital show starts with the surface not grown, and stopping puts it back', +growing < 0.5 && grownBack === '1.00', `${growing} → ${grownBack}`);
  const [showDl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#export-glb')]);
  const sbuf = readFileSync(await showDl.path());
  const sjson = JSON.parse(sbuf.subarray(20, 20 + sbuf.readUInt32LE(12)).toString('utf8'));
  const chans = sjson.animations?.[0]?.channels.map((c) => `${sjson.nodes[c.target.node].name}.${c.target.path}`) ?? [];
  check('the orbital show .glb turns the model and grows the surface', showDl.suggestedFilename() === 'h2-orbital-show.glb' && chans[0] === 'molecule.rotation' && chans.filter((c) => /^surface_\d+\.scale$/.test(c)).length === 2, `${showDl.suggestedFilename()}: ${chans.join(', ')}`);
  await page.selectOption('#anim-source', 'keyframes');
  await page.getByRole('button', { name: 'Remove the surface' }).click();
  check('the checkpoint surface can be removed', !(await page.locator('.volume-panel').count()));
}
// File > Samples: finished orbitals to explore open in a new tab, ladder and HOMO surface ready
{
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Samples' }).click();
  await page.getByRole('menuitem', { name: /^Benzene orbitals/ }).click();
  await page.waitForFunction(() => window.clausto.getState().fileName === 'benzene.fchk', null, { timeout: 10000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll('.mo-row').length > 0 && +(document.documentElement.dataset.surfaceTriangles ?? 0) > 0 && !document.querySelector('.mo-progress'), null, { timeout: 20000 }).catch(() => {});
  const homo = await page.locator('.mo-row[aria-selected=true]').textContent().catch(() => '');
  const pair = await page.locator('.mo-row').allTextContents();
  const degenerate = pair.some((r) => /^HOMO−1\s*20\s*-6\.70/.test(r)) && /^HOMO\s*21\s*-6\.70/.test(homo);
  check('the benzene orbitals sample opens with its HOMO drawn and the degenerate π pair in the ladder', degenerate && (await page.evaluate(() => window.clausto.getState().mol.atoms.length)) === 12, `${homo} | ${pair.slice(0, 6).join(' | ')}`);
  // Weak contacts: the NCI surface from the same checkpoint, in the middle of the ring
  await page.click('#nci-pick');
  await page.waitForFunction(() => !document.querySelector('.mo-progress') && +(document.documentElement.dataset.surfaceTriangles ?? 0) > 0, null, { timeout: 60000 }).catch(() => {});
  const nci = await page.evaluate(() => ({
    triangles: +(document.documentElement.dataset.surfaceTriangles ?? 0),
    label: document.querySelector('.mapped-name')?.textContent?.trim(),
    bar: !!document.querySelector('.esp-bar.nci'),
    key: !!document.querySelector('#nci-key'),
    iso: document.querySelector('#iso-value')?.value,
    remove: !!document.querySelector('.mapped-name')?.parentElement?.querySelector('button'),
  }));
  await page.selectOption('#grid-quality', 'coarse');
  await page.waitForFunction(() => !document.querySelector('.mo-progress'), null, { timeout: 60000 }).catch(() => {});
  const coarse = await page.evaluate(() => +(document.documentElement.dataset.surfaceTriangles ?? 0));
  check(
    'Weak contacts draws the NCI surface in the benzene ring at s = 0.5, coloured by sign(λ₂)ρ on the reversed scale',
    nci.triangles > 0 && /^Coloured by sign\(λ₂\)ρ$/.test(nci.label ?? '') && nci.bar && nci.key && nci.iso === '0.500' && !nci.remove && coarse >= 0,
    `${nci.triangles} triangles, ${nci.label}, bar ${nci.bar}, key ${nci.key}, iso ${nci.iso}, no remove ${!nci.remove} | coarse grid ${coarse}`,
  );
  await page.selectOption('#grid-quality', 'medium');
  await page.locator('.seg button', { hasText: 'Density' }).first().click();
  await page.waitForFunction(() => !document.querySelector('.mo-progress'), null, { timeout: 60000 }).catch(() => {});
  await page.evaluate(() => window.clausto.getState().closeTab?.(window.clausto.getState().activeTab));
}
// File > Samples: the real Gaussian transition state and the PySCF charges open with their results and their source
{
  const openSample = async (name, file) => {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Samples' }).click();
    await page.getByRole('menuitem', { name }).click();
    await page.waitForFunction((f) => window.clausto.getState().fileName === f, file, { timeout: 15000 }).catch(() => {});
    return page.evaluate(() => {
      const s = window.clausto.getState();
      return { file: s.fileName, frames: s.log?.frames.length, imaginary: s.log?.modes.filter((m) => m.frequency < 0).length, natural: s.log?.charges.NBO?.length, occupied: s.log?.orbitals.alphaOccupied.length, message: s.message };
    });
  };
  const ts = await openSample(/^Transition state: proline aminoxylation/, 'proline-aminoxylation-ts.log');
  check('the transition state sample opens with its 69 steps, one imaginary frequency and where it comes from', ts.frames === 69 && ts.imaginary === 1 && /GoodVibes/.test(ts.message), JSON.stringify(ts));
  // the step counter on the view: opens on the last (optimised) step, ←/→ walk through the steps, a number jumps
  {
    const counter = `${await page.locator('#step-counter').innerText().catch(() => '')} ${await page.inputValue('#step-counter-input').catch(() => '')}`;
    const fr = () => page.evaluate(() => window.clausto.getState().frame);
    await page.locator('.stage-main canvas').first().click({ position: { x: 40, y: 200 } });
    await page.keyboard.press('ArrowLeft');
    const left = await fr();
    await page.keyboard.press('Shift+ArrowLeft');
    const shiftLeft = await fr();
    await page.keyboard.press('ArrowRight');
    const right = await fr();
    await page.fill('#step-counter-input', '5');
    await page.keyboard.press('Enter');
    const typed = await fr();
    check('the step counter opens on the optimised step; ← and → (Shift: 10) walk the steps and a typed number jumps', /Step\s*\/\s*69\s*optimised\s*69$/.test(counter.replace(/\s+/g, ' ')) && left === 67 && shiftLeft === 57 && right === 58 && typed === 4, `${counter.replace(/\s+/g, ' ')} | ${left} ${shiftLeft} ${right} ${typed}`);
    await page.locator('#step-counter-input').blur();
    await tab(page, 'Results');
    const box = await page.locator('svg.chart.energy').boundingBox();
    const ticks = await page.locator('svg.chart.energy text.tick').count();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
    const hover = await page.locator('svg.chart.energy').textContent();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 5 });
    await page.mouse.up();
    const hint = await page.locator('.energy-chart-hint').innerText();
    await page.click('#energy-zoom-reset');
    const after = await page.locator('.energy-chart-hint').innerText();
    check('the energy graph has round divisions, reads out the step under the pointer and zooms into a dragged range', ticks >= 8 && /Step \d+: -?\d/.test(hover) && /^Steps \d+–\d+ of 69/.test(hint) && /Drag across/.test(after), `${ticks} ticks | ${hover.slice(0, 60)} | ${hint} | ${after}`);
    // Follow along the path: what changed geometrically over the 69 steps, next to the energy
    {
      const heading = await page.locator('#follow-panel h3').innerText();
      const chips = await page.locator('.follow-changes button').allInnerTexts();
      const auto = await page.locator('.follow-legend li').allInnerTexts();
      const lines = await page.locator('svg.chart.follow path.line').count();
      check(
        'the path panel says which bonds moved most over the 69 steps and opens on the top two, charted',
        /moved most/.test(heading) && chips.length >= 2 && /H19–N21/.test(chips.join(' ')) && /moved 0\.\d\d Å/.test(chips.join(' ')) && auto.length === 2 && lines === 2 && /H19–N21/.test(auto.join(' ')) && /Å at frame \d+$/m.test(auto.join('\n')),
        `${heading} | chips ${chips.join(' / ').slice(0, 80)} | ${auto.join(' / ').replace(/\n/g, ' ').slice(0, 90)} | ${lines} lines`,
      );
      // selecting atoms in the view offers that measurement, and four atoms give a dihedral on its own chart
      await page.evaluate(() => window.clausto.getState().setSelection([0, 4]));
      const offer2 = await page.locator('#follow-add').innerText();
      await page.click('#follow-add');
      const three = await page.locator('.follow-legend li').count();
      await page.evaluate(() => window.clausto.getState().setSelection([0, 4, 10, 20]));
      const offer4 = await page.locator('#follow-add').innerText();
      await page.click('#follow-add');
      const charts = await page.locator('svg.chart.follow').count();
      const degrees = await page.locator('.follow-legend li', { hasText: '°' }).count();
      check(
        'two selected atoms are offered as a distance and four as a dihedral, which gets its own chart because degrees and ångströms do not share an axis',
        /Follow this distance/.test(offer2) && three === 3 && /Follow this dihedral/.test(offer4) && charts === 2 && degrees === 1,
        `${offer2} → ${three} rows | ${offer4} → ${charts} charts, ${degrees} in degrees`,
      );
      // clicking the chart shows that frame; Copy gives a column per measurement; × drops one and Clear empties it
      await page.locator('svg.chart.follow').first().scrollIntoViewIfNeeded();
      const fbox = await page.locator('svg.chart.follow').first().boundingBox();
      await page.mouse.click(fbox.x + fbox.width * 0.25, fbox.y + fbox.height * 0.5);
      const jumped = await page.evaluate(() => window.clausto.getState().frame);
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.click('#follow-copy');
      const cols = await page.evaluate(() => navigator.clipboard.readText());
      const head = cols.split('\n')[0];
      const row = cols.split('\n')[1].split('\t');
      await page.locator('.follow-legend .follow-drop').first().click();
      const dropped = await page.locator('.follow-legend li').count();
      await page.click('#follow-clear');
      const cleared = await page.locator('#follow-empty').count();
      check(
        'clicking the chart shows that frame, Copy writes a column per measurement and the rows can be dropped',
        jumped > 4 && jumped < 30 && /^Frame\tEnergy \(Hartree\)\tdistance /.test(head) && head.split('\t').length === 6 && row.length === 6 && cols.split('\n').length === 70 && dropped === 3 && cleared === 1,
        `clicked → frame ${jumped + 1} | ${head.slice(0, 90)} | ${cols.split('\n').length - 1} rows | ${dropped} left after × | empty ${cleared}`,
      );
      await page.evaluate(() => window.clausto.getState().setSelection([]));
    }
    // the side panel: drag its edge wider, hide it, bring it back
    const aside = await page.locator('aside.side').boundingBox();
    await page.mouse.move(aside.x + 1, aside.y + 300);
    await page.mouse.down();
    await page.mouse.move(aside.x - 150, aside.y + 300, { steps: 6 });
    await page.mouse.up();
    const wide = (await page.locator('aside.side').boundingBox()).width;
    await page.click('#hide-panel');
    const hidden = await page.locator('aside.side').isHidden();
    await page.click('#show-panel');
    const back = (await page.locator('aside.side').boundingBox()).width;
    await page.locator('aside.side .side-resize').dblclick();
    const usual = (await page.locator('aside.side').boundingBox()).width;
    check('the side panel gets wider by dragging its edge, hides and comes back, and double-click gives the usual width', Math.abs(wide - aside.width - 150) < 4 && hidden && Math.abs(back - wide) < 2 && Math.abs(usual - aside.width) < 2, `${aside.width} → ${wide}, hidden ${hidden}, back ${back}, usual ${usual}`);
  }
  // its imaginary vibration: confirmed as a TS, then pushed both ways into two new optimizations (same method)
  await tab(page, 'Results');
  const g298 = await page.locator('#thermo-g').innerText();
  await page.fill('#thermo-t', '350');
  const g350 = await page.locator('#thermo-g').innerText();
  const note350 = await page.locator('#thermo-note').innerText();
  await page.fill('#thermo-t', '298.15');
  check('the free energy is recomputed like GoodVibes: G and qh-G at 298.15 K and at 350 K', /-879\.145547/.test(g298) && /-879\.143350/.test(g298) && /-879\.156966/.test(g350) && /-879\.153964/.test(g350) && /printed its values at 298\.15 K/.test(note350), `${g298} | ${g350} | ${note350}`);
  await page.locator('.mode-table tr.imag').first().click();
  const tsCheck = await page.locator('#freq-check').textContent();
  // what the reaction coordinate is, in words, from the displacements of that one imaginary mode
  {
    const motion = await page.locator('.modes .mode-table tr.imag td.mode-name').first().innerText();
    const what = (await page.locator('#mode-what').innerText()).replace(/\s+/g, ' ');
    check(
      'the imaginary frequency is named: the hydrogen moving between the two heavy atoms, with no direction claimed',
      /^H\d+ moving between [NO]\d+ and [NO]\d+$/.test(motion.trim()) && /H\d+ stretch/.test(what) && /% of the movement is on H/.test(what),
      `${motion.trim()} | ${what.slice(0, 120)}`,
    );
  }
  const before = await page.evaluate(() => window.clausto.getState().tabs.length);
  await page.click('#push-both');
  const pushed = await page.evaluate(() => { const s = window.clausto.getState(); return { tabs: s.tabs.length, file: s.fileName, route: s.mol.job.route, atoms: s.mol.atoms.length, mode: s.mode }; });
  check(
    'a transition state is recognised and pushed both ways into two optimizations with its method and solvent',
    /^One imaginary frequency, as a transition state should have/.test(tsCheck) && pushed.tabs === before + 2 && pushed.file === 'proline-aminoxylation-ts-mode1-back.gjf' && pushed.route === '#p opt freq scrf=(solvent=Chloroform,smd) def2tzvpp empiricaldispersion=gd3 m062x' && pushed.atoms === 37 && pushed.mode === null && (await page.getByRole('tab', { name: 'Build' }).getAttribute('aria-selected')) === 'true',
    `${tsCheck} | ${JSON.stringify(pushed)}`,
  );
  for (let k = 0; k < 3; k++) await page.evaluate(() => window.clausto.getState().closeTab?.(window.clausto.getState().activeTab));
  // a job that died: the error read in plain words, and the fixed input written from the last geometry it reached
  {
    const f = await openSample(/^A job that failed/, 'butanediol-opt-failed.log');
    await tab(page, 'Results');
    const pill = await page.locator('.status-pill').innerText();
    const title = await page.locator('#what-went-wrong .diag-title').first().innerText();
    const severity = await page.locator('#what-went-wrong .diag').first().getAttribute('data-severity');
    const body = await page.locator('.diag-body').first().innerText();
    const route = await page.locator('.diag-route').first().innerText();
    check(
      'a failed job says in plain words what went wrong, with the route line that fixes it',
      f.frames === 62 && /Error termination/.test(pill) && /ran out of steps/.test(title) && severity === 'error' && /maxcycles/.test(route) && /What to do/.test(body),
      `${pill} · ${title} · ${route}`,
    );
    const tabsBefore = await page.evaluate(() => window.clausto.getState().tabs.length);
    await page.click('.diag-fix');
    const fixed = await page.evaluate(() => { const s = window.clausto.getState(); return { tabs: s.tabs.length, file: s.fileName, route: s.mol.job.route, atoms: s.mol.atoms.length, link0: s.mol.job.link0.join(' '), message: s.message }; });
    check(
      'the fixed input keeps the method and the last geometry, and only raises the steps',
      fixed.tabs === tabsBefore + 1 && fixed.file === 'butanediol-opt-failed-moresteps.gjf' && fixed.route === '#p B3LYP/6-31G(d) opt=(maxcycles=200) freq' && fixed.atoms === 16 && /%nprocshared=8/.test(fixed.link0) && /step 62/.test(fixed.message),
      `${fixed.file}: ${fixed.route} · ${fixed.atoms} atoms · ${fixed.message}`,
    );
    for (let k = 0; k < 2; k++) await page.evaluate(() => window.clausto.getState().closeTab?.(window.clausto.getState().activeTab));
  }
  const q = await openSample(/^p-Nitroaniline: charges/, 'p-nitroaniline-charges.log');
  check('the charges sample opens with natural charges on all 16 atoms, its 36 occupied orbitals, and says PySCF made it', q.natural === 16 && q.occupied === 36 && /PySCF/.test(q.message), JSON.stringify(q));
  await page.evaluate(() => window.clausto.getState().closeTab?.(window.clausto.getState().activeTab));
  // UV-Vis: pick the bright band, load the sample's orbitals, see where the electron goes and draw the LUMO
  {
    await openSample(/^p-Nitroaniline: UV-Vis/, 'p-nitroaniline-uv-vis.log');
    await tab(page, 'Results');
    await page.locator('.uvvis .mode-table tbody tr').nth(1).click();
    const before = await page.locator('#uv-orbitals').innerText();
    await page.click('#uv-load-orbitals');
    await page.waitForSelector('#uv-story', { timeout: 20000 }).catch(() => {});
    const story = await page.locator('#uv-story').innerText().catch(() => '');
    await page.waitForFunction(() => !document.querySelector('.mo-progress'), null, { timeout: 30000 }).catch(() => {});
    await page.locator('.uv-mo[data-mo="37"]').click();
    await page.waitForFunction(() => document.querySelector('.mo-row[aria-selected=true]')?.textContent?.startsWith('LUMO'), null, { timeout: 30000 }).catch(() => {});
    const drawn = await page.locator('.mo-row[aria-selected=true]').textContent().catch(() => '');
    await page.check('#uv-charge-labels');
    const labels = await page.evaluate(() => document.querySelectorAll('.atom-label, [data-annotation]').length);
    check(
      'a UV-Vis band shows its orbitals: the sample loads its .fchk, says the electron goes from the amino end to the nitro group, and draws the LUMO',
      /Load this sample/.test(before) && /leaves mostly from N7.*arrives mostly on .*(N10|O11|O12).*charge-transfer band/.test(story) && /^LUMO\s*37/.test(drawn ?? ''),
      `${story} | ${drawn} | ${labels} labels`,
    );
    // the isovalue: type an exact one, see the range, reset it
    await page.fill('#iso-value', '1e-3');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#iso-value')?.value === '1.0e-3', null, { timeout: 5000 }).catch(() => {});
    const typedIso = await page.locator('#iso-value').inputValue();
    const range = await page.locator('#iso-range').innerText();
    await page.click('#iso-reset');
    const resetIso = await page.locator('#iso-value').inputValue();
    check('the isovalue takes an exact typed value (1e-3), shows its range and the grid maximum, and resets to ±0.020', typedIso === '1.0e-3' && /Slider 1e-4 – 0\.5/.test(range) && /grid max/.test(range) && resetIso === '0.020', `${typedIso} | ${range} | ${resetIso}`);
    // the orbital window moves by its title bar
    const p0 = await page.locator('.volume-panel').boundingBox();
    const t0 = await page.locator('.volume-title').boundingBox();
    await page.mouse.move(t0.x + 70, t0.y + t0.height / 2);
    await page.mouse.down();
    await page.mouse.move(t0.x - 230, t0.y + 120, { steps: 6 });
    await page.mouse.up();
    const p1 = await page.locator('.volume-panel').boundingBox();
    await page.locator('.volume-title').dblclick({ position: { x: 70, y: 6 } });
    const p2 = await page.locator('.volume-panel').boundingBox();
    check('the orbital window can be dragged by its title bar, and double-click puts it back', Math.abs(p1.x - p0.x + 300) < 4 && p1.y > p0.y + 40 && Math.abs(p2.x - p0.x) < 2 && Math.abs(p2.y - p0.y) < 2, `${p0.x},${p0.y} → ${p1.x},${p1.y} → ${p2.x},${p2.y}`);
    // a host page that sets body { color: #000 } (the claude.ai preview does) must not turn the values black
    await page.addStyleTag({ content: 'body{color:#000;background:#fff}' });
    const ddColor = await page.evaluate(() => getComputedStyle(document.querySelector('.kv dd')).color);
    check('values stay readable when the page around the app sets black text', ddColor !== 'rgb(0, 0, 0)', ddColor);
    await page.evaluate(() => document.querySelectorAll('style').forEach((el) => el.textContent === 'body{color:#000;background:#fff}' && el.remove()));
    await page.evaluate(() => window.clausto.getState().closeTab?.(window.clausto.getState().activeTab));
  }
  // the reaction profile sample: three real outputs, the energy diagram reactants → TS, saved as .svg
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Samples' }).click();
  await page.getByRole('menuitem', { name: /^Reaction profile/ }).click();
  await page.waitForSelector('#profile-chart svg', { timeout: 20000 }).catch(() => {});
  const chart = await page.locator('#profile-chart').innerText().catch(() => '');
  const names = await page.evaluate(() => window.clausto.getState().tabs.map((t) => t.fileName));
  const [svgDl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }).catch(() => null), page.click('#profile-svg')]);
  const svgText = svgDl ? readFileSync(await svgDl.path()).toString('utf8') : '';
  check(
    'the reaction profile sample opens enamine, nitrosobenzene and the TS and draws the barrier (ΔG‡ 18.9 kcal/mol); it saves as .svg',
    /18\.9/.test(chart) && /C–O bond TS ‡/.test(chart) && ['proline-enamine.log', 'nitrosobenzene.log', 'proline-aminoxylation-ts.log'].every((n) => names.includes(n)) && svgDl?.suggestedFilename() === 'reaction-profile.svg' && /ΔG \(kcal\/mol\)/.test(svgText) && /<svg /.test(svgText),
    `${chart.replace(/\s+/g, ' ')} | ${names.join(', ')} | ${svgDl?.suggestedFilename()}`,
  );
  const kin = await page.locator('#profile-kinetics').innerText().catch(() => '');
  check('the profile turns the barrier into a rate and half-life (Eyring)', /Highest barrier 18\.9 kcal\/mol, Enamine \+ PhNO → C–O bond TS: k = 0\.0[89]\d? s⁻¹, half-life [78](\.\d)? s at 298\.15 K/.test(kin), kin);
  await page.selectOption('#profile-kind', 'qhG');
  const qhChart = await page.locator('#profile-chart').innerText().catch(() => '');
  await page.selectOption('#profile-thermo-state', 'M');
  const molarChart = await page.locator('#profile-chart').innerText().catch(() => '');
  await page.selectOption('#profile-thermo-state', 'atm');
  await page.selectOption('#profile-kind', 'G');
  check('the profile can use quasi-harmonic G, and 1 M lowers a barrier where two molecules meet by 1.9 kcal/mol', /19\.4/.test(qhChart) && /17\.[56]/.test(molarChart) && /ΔG\(qh\)/.test(qhChart), `${qhChart.replace(/\s+/g, ' ')} | ${molarChart.replace(/\s+/g, ' ')}`);
  await page.keyboard.press('Escape');
  // split screen: the enamine beside the transition state, swap them, close
  {
    const st = await page.locator('.stage').boundingBox();
    await page.mouse.click(st.x + 150, st.y + 150, { button: 'right' });
    await page.getByRole('menuitem', { name: /Show side by side with/ }).click();
    await page.getByRole('menuitem', { name: /^proline-enamine/ }).click();
    await page.waitForSelector('#split-pane', { timeout: 5000 }).catch(() => {});
    const head = await page.locator('.split-head').innerText().catch(() => '');
    const canvases = await page.locator('.stage canvas').count();
    const main0 = await page.evaluate(() => window.clausto.getState().fileName);
    await page.click('#split-pane button[aria-label="Swap the two views"]');
    const main1 = await page.evaluate(() => window.clausto.getState().fileName);
    const head1 = await page.locator('.split-head').innerText().catch(() => '');
    await page.click('#split-close');
    const gone = (await page.locator('#split-pane').count()) === 0;
    check('two structures side by side: another tab in a second view, the swap button trades them, and it closes', /proline-enamine/.test(head) && canvases >= 2 && main1 === 'proline-enamine.log' && head1.includes(main0.replace(/\.log$/, '')) && gone, `${head.replace(/\s+/g, ' ')} | ${canvases} canvases | ${main0} → ${main1} | ${head1.replace(/\s+/g, ' ')} | closed ${gone}`);
  }
  // What each band is: every vibration named from its displacements, on a real optimization + frequency job
  {
    await openSample(/^N-Methylaniline: optimization \+ frequencies/, 'n-methylaniline-opt-freq.log');
    await tab(page, 'Results');
    await page.waitForSelector('.modes .mode-table td.mode-name');
    const named = await page.$$eval('.modes .mode-table tbody tr', (rows) => Object.fromEntries(rows.map((r) => [Math.round(+r.children[1].textContent), r.children[3].textContent])));
    const blank = Object.values(named).filter((x) => !x).length;
    const oop = [791, 837, 911, 939].map((f) => named[f]).join('/');
    await page.click('#mode-row-44'); // the N\u2013H stretch, the highest of the 45
    await page.waitForSelector('#mode-what');
    const chips = await page.$$eval('#mode-what .mode-what-list button', (b) => b.map((x) => x.textContent.replace(/\s+/g, ' ')));
    const movers = await page.locator('#mode-movers').innerText();
    await page.locator('#mode-what .mode-what-list button').first().click();
    const selected = await page.evaluate(() => window.clausto.getState().selection.length);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.click('#ir-copy');
    const copied = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    check(
      'every vibration is named from its displacements alone: the N\u2013H stretch, aromatic against aliphatic C\u2013H, the ring stretches, the methyl modes and the out-of-plane bends',
      named[3518] === 'N\u2013H stretch' &&
        named[3143] === 'aromatic C\u2013H stretch' &&
        named[2895] === 'C\u2013H stretch' &&
        /ring/.test(named[1596]) &&
        /ring/.test(named[1625]) &&
        named[1467] === 'CH\u2083 bend' &&
        named[1129] === 'CH\u2083 rock' &&
        oop === 'C\u2013H out-of-plane bend/C\u2013H out-of-plane bend/C\u2013H out-of-plane bend/C\u2013H out-of-plane bend' &&
        blank === 0 &&
        chips[0] === 'N5\u2013H6 stretch' &&
        /9\d% of the movement is on H6/.test(movers) &&
        selected === 2,
      `3518 ${named[3518]} | 3143 ${named[3143]} | 2895 ${named[2895]} | 1596 ${named[1596]} | 1467 ${named[1467]} | 1129 ${named[1129]} | 700\u2013950 ${oop} | ${blank} unnamed | ${chips.join(', ')} | ${movers} | ${selected} atoms selected${/Motion/.test(copied) ? ' | the copied table carries the column' : ''}`,
    );
  }
  for (let k = 0; k < 4; k++) await page.evaluate(() => window.clausto.getState().closeTab?.(window.clausto.getState().activeTab));
}
// relaxed scan: energy against the scanned bond, click a point to show it
{
  const scanLog = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'io', 'fixtures', 'scan-h2-synthetic.log'));
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'h2-scan.log', mimeType: 'text/plain', buffer: scanLog });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'h2-scan.log');
  await tab(page, 'Results');
  const dots = await page.locator('.scan circle.dot').count();
  const title = await page.locator('.scan h3').textContent();
  await page.locator('.scan circle.dot[data-frame="3"]').click();
  const f = await page.evaluate(() => window.clausto.getState().frame);
  check('a relaxed scan plots energy against the scanned bond; clicking a point shows it', dots === 4 && /bond 1-2: 4 points/.test(title) && f === 3, `${dots} dots, ${title}, frame ${f}`);
}
// MP2 output: shows the correlated energy next to the SCF one, and orbitals from the MP2 table
const mp2 = String(logText).split('\n').slice(0, 1).join('\n') + [
  '', ' ----------', ' #P MP2/STO-3G Density', ' ----------',
  '                         Standard orientation:', ' ---', ' Center     Atomic      Atomic             Coordinates (Angstroms)', ' Number     Number       Type             X           Y           Z', ' ---',
  '      1          8           0        0.000000    0.000000    0.110000', '      2          1           0        0.000000    0.780000   -0.440000', '      3          1           0        0.000000   -0.780000   -0.440000', ' ---',
  ' SCF Done:  E(RHF) =  -74.9643287914     A.U. after    7 cycles',
  ' E2 =    -0.3795333610D-01 EUMP2 =    -0.75002282127454D+02',
  ' Orbital energies and kinetic energies (alpha):', '                                 1                 2',
  '   5         (B1)--O          -0.388215          2.528731', '   6         (A1)--V           0.570748          2.700187',
  ' Total kinetic energy from orbitals= 7.451686029031D+01', ' Normal termination of Gaussian 16', '',
].join('\n');
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water-mp2.log', mimeType: 'text/plain', buffer: Buffer.from(mp2) });
await page.waitForFunction(() => window.clausto.getState().fileName === 'water-mp2.log');
await tab(page, 'Results');
const kv = (await page.locator('.results .kv').innerText()).replace(/\s+/g, ' ');
check('an MP2 output shows the MP2 energy and its HOMO / LUMO', /SCF energy \(HF\) -74\.96\d+ Ha/.test(kv) && /MP2 energy -75\.00228\d* Ha/.test(kv) && /HOMO \/ LUMO -10\.56 \/ 15\.53 eV/.test(kv), kv);
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water.log', mimeType: 'text/plain', buffer: logText });
await page.waitForFunction(() => window.clausto.getState().fileName === 'water.log');

// Ctrl+F search palette
await page.evaluate(() => { document.activeElement?.blur(); window.clausto.getState().setTool('select'); });
await page.keyboard.press('Control+f');
await page.waitForSelector('[cmdk-input]');
check('Ctrl+F opens the search bar', await page.locator('[cmdk-input]').isVisible());
await page.fill('[cmdk-input]', 'vibration 3');
await page.keyboard.press('Enter');
await page.waitForTimeout(100);
check('searching "vibration 3" and pressing Enter animates mode 3', (await page.evaluate(() => window.clausto.getState().mode)) === 2);
await page.evaluate(() => window.clausto.getState().setMode(null));
await page.keyboard.press('Control+f');
await page.fill('[cmdk-input]', 'chlorene');
await page.waitForFunction(() => /Did you mean/.test(document.querySelector('.palette .note')?.textContent ?? ''), null, { timeout: 3000 }).catch(() => {});
const noteText = await page.locator('.palette .note').first().innerText();
const firstSug = await page.locator('.palette [cmdk-item]').first().innerText();
check('a typo gives "did you mean" suggestions', /Did you mean/.test(noteText) && /Chlorine/.test(firstSug), firstSug);
await page.locator('.palette [cmdk-item]').first().click();
check('clicking a suggestion runs it', (await page.evaluate(() => window.clausto.getState().addElement)) === 'Cl');
await page.evaluate(() => window.clausto.getState().setTool('select'));

// Outliner (Blender-style): separate molecules, atoms numbered per element, filter, display-only rename
await page.evaluate(() => {
  const st = window.clausto.getState();
  const m = st.mol;
  st.commit({ ...m, atoms: [...m.atoms, { element: 'Na', position: [6, 0, 0] }] });
});
await tab(page, 'Build');
await page.waitForSelector('#outliner-filter');
const molRows = await page.locator('.ol-row[data-kind=molecule]').count();
check('outliner lists separate molecules', molRows === 2, `${molRows} molecule rows: ` + (await page.locator('.ol-tree').innerText()).replace(/\n/g, ' | ').slice(0, 200));
check('outliner numbers atoms per element (O1, H1, H2, Na1)', (await page.locator('.ol-row[data-kind=atom]', { hasText: /^H2/ }).count()) === 1 && (await page.locator('.ol-row[data-kind=atom]', { hasText: /^H3/ }).count()) === 0 && (await page.locator('.ol-row[data-kind=atom]', { hasText: /^Na1/ }).count()) === 1);
await page.fill('#outliner-filter', 'na');
const filtered = await page.locator('.ol-row').allInnerTexts();
check('typing in the outliner filters it', filtered.length >= 1 && filtered.every((t) => /Na/.test(t)), filtered.join(' | '));
await page.locator('.ol-row[data-kind=molecule]').first().click({ button: 'right' });
// a right-click menu can be dragged out of the way by the bar at its top, and opens where it is asked for next time
{
  const om = page.locator('[aria-label="Outliner menu"]');
  await om.waitFor();
  await page.waitForTimeout(250); // the opening animation scales it
  const o0 = await om.boundingBox();
  const og = await om.locator('.menu-grip').boundingBox();
  await page.mouse.move(og.x + 20, og.y + og.height / 2);
  await page.mouse.down();
  await page.mouse.move(og.x + 20 - 180, og.y + og.height / 2 + 90, { steps: 8 });
  await page.mouse.up();
  const o1 = await om.boundingBox();
  const view = page.locator('[aria-label="View menu"]');
  const stageBox = await page.locator('.stage').boundingBox();
  const openView = async () => {
    await page.mouse.click(stageBox.x + 60, stageBox.y + 60, { button: 'right' });
    await view.waitFor();
    await page.waitForTimeout(250);
    return view.boundingBox();
  };
  await page.keyboard.press('Escape');
  const v0 = await openView();
  const vg = await page.locator('#view-menu-grip').boundingBox();
  await page.mouse.move(vg.x + 30, vg.y + vg.height / 2);
  await page.mouse.down();
  await page.mouse.move(vg.x + 30 + 300, vg.y + vg.height / 2 + 50, { steps: 8 });
  await page.mouse.up();
  const v1 = await view.boundingBox();
  // the right button drags it from anywhere, an item included, without choosing that item
  const pb = await page.getByRole('menuitem', { name: /Paste atoms/ }).boundingBox();
  const atomsBefore = await page.evaluate(() => window.clausto.getState().mol.atoms.length);
  await page.mouse.move(pb.x + 40, pb.y + pb.height / 2);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(pb.x + 40 - 120, pb.y + pb.height / 2 - 30, { steps: 8 });
  await page.mouse.up({ button: 'right' });
  const v2 = await view.boundingBox();
  const stillOpen = await view.isVisible();
  const atomsAfter = await page.evaluate(() => window.clausto.getState().mol.atoms.length);
  await page.keyboard.press('Escape');
  await view.waitFor({ state: 'hidden' });
  const v3 = await openView();
  await page.keyboard.press('Escape');
  await view.waitFor({ state: 'hidden' });
  const d = (a, b) => `${Math.round(b.x - a.x)},${Math.round(b.y - a.y)}`;
  check(
    'right-click menus can be dragged anywhere by their top bar, or with the right button from anywhere on them, and open at the pointer again next time',
    d(o0, o1) === '-180,90' && d(v0, v1) === '300,50' && d(v1, v2) === '-120,-30' && stillOpen && atomsAfter === atomsBefore && d(v0, v3) === '0,0',
    `outliner ${d(o0, o1)} | view ${d(v0, v1)}, right-button ${d(v1, v2)}, open ${stillOpen}, atoms ${atomsBefore}→${atomsAfter} | reopened ${d(v0, v3)} from the first`,
  );
  await page.locator('.ol-row[data-kind=molecule]').first().click({ button: 'right' });
}
await page.getByRole('menuitem', { name: 'Rename (only for me)' }).click();
await page.waitForSelector('.ol-rename');
await page.keyboard.press('Control+a');
await page.keyboard.type('Sodium ion');
await page.keyboard.press('Enter');
await page.waitForTimeout(50);
const al = await page.evaluate(() => Object.values(window.clausto.getState().aliases));
const naName = await page.evaluate(() => window.clausto.getState().mol.groups.length);
check('right-click rename sets a display-only name', al.includes('Sodium ion') && naName === 0, JSON.stringify(al));
await page.fill('#outliner-filter', '');
// the eye hides an atom without counting as an unsaved edit; Alt+H shows it again
await page.evaluate(() => window.clausto.getState().markSaved());
await page.locator('.ol-row[data-kind=atom]', { hasText: /^O1/ }).locator('.ol-eye').click();
let vis = await page.evaluate(() => { const s = window.clausto.getState(); return { hidden: s.mol.atoms.filter((a) => a.hidden).length, unsaved: s.unsaved }; });
check('the outliner eye hides an atom (not an unsaved edit)', vis.hidden === 1 && !vis.unsaved, JSON.stringify(vis));
await page.mouse.move(500, 400);
await page.keyboard.press('Alt+h');
vis = await page.evaluate(() => window.clausto.getState().mol.atoms.filter((a) => a.hidden).length);
check('Alt+H shows hidden atoms again', vis === 0);
// a new collection from the selection, then drag an atom into it
await page.locator('.ol-row[data-kind=atom]', { hasText: /^O1/ }).click();
await page.locator('.ol-row[data-kind=atom]', { hasText: /^H1/ }).click({ modifiers: ['Control'] });
await page.getByRole('button', { name: 'New collection from the selection' }).click();
await page.locator('.ol-row[data-kind=atom]', { hasText: /^H2/ }).dragTo(page.locator('.ol-row[data-kind=group]').first());
const grp = await page.evaluate(() => window.clausto.getState().mol.groups.map((g) => g.atoms.length));
check('new collection from the selection, and dragging an atom into it', grp.length === 1 && grp[0] === 3, JSON.stringify(grp));
await page.evaluate(() => { const st = window.clausto.getState(); st.undo(); st.undo(); });

// Bonds and moves: click a bond, G then B, typed lengths with what each end does, what moves (M)
await page.evaluate(() => {
  const st = window.clausto.getState();
  window.__keep = { mol: st.mol, name: st.fileName };
  st.markSaved();
  st.setStyle('ballstick');
  st.setTool('select');
  st.load({ ...st.mol, atoms: [{ element: 'C', position: [-1.5, 0, 0] }, { element: 'C', position: [1.5, 0, 0] }, { element: 'H', position: [-2.5, 0, 0] }], bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }], groups: [] }, 'bonds.gjf');
});
await page.waitForTimeout(300);
{
  const box = await page.locator('.stage canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
const gap = (p, i, j) => Math.hypot(...p[i].map((v, k) => v - p[j][k]));
s = await state();
check('clicking a bond selects its two atoms', JSON.stringify([...s.sel].sort()) === '[0,1]', JSON.stringify(s.sel));
await page.keyboard.press('g');
await page.keyboard.press('b');
s = await state();
check('G then B on a bond stretches it', /^Stretch bond C1–C2/.test(s.t?.text ?? ''), s.t?.text);
await page.keyboard.type('2');
await page.keyboard.press('Enter');
s = await state();
check('typing a length stretches the bond from both ends, taking attached atoms along', Math.abs(gap(s.pos, 0, 1) - 2) < 1e-6 && Math.abs(gap(s.pos, 0, 2) - 1) < 1e-6 && Math.abs(s.pos[0][0] + s.pos[1][0]) < 1e-6, s.pos.map((p) => p[0].toFixed(2)).join());
await page.evaluate(() => window.clausto.setState({ selection: [0, 2] }));
await page.selectOption('#end-0', 'fixed');
await page.selectOption('#end-1', 'atom');
const c0 = (await state()).pos[0];
await page.fill('#internal-coordinate', '1.1');
await page.keyboard.press('Enter');
s = await state();
check('typed distance: one end stays put, the other moves alone', Math.abs(gap(s.pos, 0, 2) - 1.1) < 1e-6 && s.pos[0].every((v, k) => v === c0[k]), gap(s.pos, 0, 2).toFixed(3));
await page.selectOption('#end-0', 'attached');
await page.selectOption('#end-1', 'attached');
await page.evaluate(() => window.clausto.setState({ selection: [2] }));
await page.mouse.move(500, 300);
await page.keyboard.press('g');
await page.keyboard.press('b');
await page.keyboard.type('1.5');
await page.keyboard.press('Enter');
s = await state();
check('G then B slides one atom along its bond to the typed length', Math.abs(gap(s.pos, 0, 2) - 1.5) < 1e-6, gap(s.pos, 0, 2).toFixed(3));
await page.evaluate(() => window.clausto.setState({ selection: [1] }));
const beforeM = (await state()).pos;
await page.keyboard.press('g');
await page.keyboard.press('m');
await page.keyboard.press('m');
s = await state();
check('M during a move switches to taking everything attached along', /everything attached/.test(s.t?.hint ?? ''), s.t?.hint);
await page.keyboard.press('x');
await page.keyboard.type('1');
await page.keyboard.press('Enter');
s = await state();
check('…so the whole molecule moves', s.pos.every((p, i) => Math.abs(p[0] - beforeM[i][0] - 1) < 1e-6), s.pos.map((p) => p[0].toFixed(2)).join());
await page.keyboard.press('m'); // back to "only the atoms" for the rest of the run
check('M outside a move cycles back to only the atoms', /only the atoms/.test(await page.evaluate(() => window.clausto.getState().message)));
// H hides the selection
await page.evaluate(() => window.clausto.setState({ selection: [2] }));
await page.keyboard.press('h');
vis = await page.evaluate(() => { const s = window.clausto.getState(); return [s.mol.atoms[2].hidden, s.selection.length]; });
check('H hides the selected atoms', vis[0] === true && vis[1] === 0);
await page.keyboard.press('Alt+h');
// GaussView-style View menu: numbers and symbols
await page.getByRole('button', { name: 'View', exact: true }).click();
await page.getByRole('menuitemcheckbox', { name: /Numbers/ }).click();
await page.getByRole('menuitemcheckbox', { name: /Symbols/ }).click();
await page.keyboard.press('Escape');
check('View menu: Symbols + Numbers label atoms like C11', (await page.evaluate(() => JSON.parse(localStorage.getItem('clausto.display.v1')).labels)) === 'both');
if (outDir) await page.screenshot({ path: join(outDir, 'clausto-labels.png') });
await page.getByRole('button', { name: 'View', exact: true }).click();
await page.getByRole('menuitemcheckbox', { name: /Numbers/ }).click();
await page.getByRole('menuitemcheckbox', { name: /Symbols/ }).click();
await page.keyboard.press('Escape');
// the periodic table closes once a bonding geometry is picked
await page.getByRole('button', { name: 'Element and fragment builder' }).click();
await page.getByRole('option').nth(1).click();
await page.waitForTimeout(250);
check('picking a geometry closes the periodic table', (await page.getByRole('grid', { name: 'Periodic table' }).count()) === 0);
// two molecules: S and G then B move each one whole (no group needed); the angle chooser says and shows what turns
await page.evaluate(() => {
  const st = window.clausto.getState();
  const P = [[0, 0, 0], [0.96, 0, 0], [-0.24, 0.93, 0], [4, 0.5, 0], [4.96, 0.5, 0], [3.76, 1.43, 0]];
  const atoms = P.map((position, i) => ({ element: i % 3 ? 'H' : 'O', position }));
  const bonds = [[0, 1], [0, 2], [3, 4], [3, 5]].map(([a, b]) => ({ a, b, order: 1 }));
  st.load({ ...st.mol, atoms, bonds, groups: [] }, 'two-waters.gjf');
  window.clausto.setState({ selection: [0, 3] });
});
{
  const box = await page.locator('.stage canvas').boundingBox();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2);
  const p0 = (await state()).pos;
  await page.keyboard.press('s');
  s = await state();
  const hint = s.t?.hint ?? '';
  await page.keyboard.type('1.5');
  await page.keyboard.press('Enter');
  s = await state();
  check('S on an atom in each of two molecules moves each molecule whole', Math.abs(gap(s.pos, 0, 3) - 1.5 * gap(p0, 0, 3)) < 1e-6 && Math.abs(gap(s.pos, 0, 1) - 0.96) < 1e-6 && Math.abs(gap(s.pos, 3, 5) - gap(p0, 3, 5)) < 1e-6 && /each side whole/.test(hint), `${gap(s.pos, 0, 3).toFixed(3)} Å; ${hint}`);
  await page.keyboard.press('g');
  await page.keyboard.press('b');
  const pull = (await state()).t?.text ?? '';
  await page.keyboard.type('6');
  await page.keyboard.press('Enter');
  s = await state();
  check('G then B pulls the two molecules apart to the typed distance, shapes kept', /^Pull apart O1···O4/.test(pull) && Math.abs(gap(s.pos, 0, 3) - 6) < 1e-6 && Math.abs(gap(s.pos, 3, 4) - 0.96) < 1e-6, `${pull}; ${gap(s.pos, 0, 3).toFixed(3)} Å`);
  await page.evaluate(() => window.clausto.setState({ selection: [1, 0, 2] }));
  await tab(page, 'Build');
  const only = page.getByRole('radio', { name: /^Only H3/ });
  await only.hover();
  await page.waitForTimeout(150);
  const lit = await page.evaluate(() => document.documentElement.dataset.movingHint);
  await only.click();
  const a0 = (await state()).pos;
  await page.fill('#internal-coordinate', '115');
  await page.press('#internal-coordinate', 'Enter');
  s = await state();
  const moved = s.pos.map((p, i) => (gap([p, a0[i]], 0, 1) > 1e-9 ? i : -1)).filter((i) => i >= 0);
  check('the angle asks what turns: "Only H3" lights up H3 and moves only it', lit === '1' && JSON.stringify(moved) === '[2]', `lit ${lit}, moved ${moved}`);
  await page.getByRole('radio', { name: /^Both sides, half each/ }).click();
  await page.keyboard.press('ArrowDown');
  const walked = await page.evaluate(() => [document.activeElement?.textContent, document.querySelector('#what-moves [aria-checked=true]')?.textContent]);
  await page.keyboard.press('ArrowUp');
  const back = await page.evaluate(() => document.querySelector('#what-moves [aria-checked=true]')?.textContent);
  check('arrow keys walk through what moves', /^Only H3/.test(walked[0] ?? '') && /^Only H3/.test(walked[1] ?? '') && /^Both sides/.test(back ?? ''), `${walked} / ${back}`);
  await page.mouse.move(box.x + 40, box.y + 40);
}
// Settings: light or dark theme; the 3D view follows unless its colour was picked
await page.click('#settings-button');
await page.getByRole('radio', { name: 'Light theme' }).click();
const lightBg = await page.evaluate(() => [document.documentElement.dataset.theme, JSON.parse(localStorage.getItem('clausto.display.v1')).background]);
await page.getByRole('radio', { name: 'Dark theme' }).click();
const darkBg = await page.evaluate(() => [document.documentElement.dataset.theme, JSON.parse(localStorage.getItem('clausto.display.v1')).background, getComputedStyle(document.body).backgroundColor]);
check('Settings switches light and dark, and the 3D view follows', lightBg.join() === 'light,#f1f5f9' && darkBg[0] === 'dark' && darkBg[1] === '#14161b', `${lightBg} / ${darkBg}`);
if (outDir) await page.screenshot({ path: join(outDir, 'clausto-settings.png') });
await page.getByRole('radio', { name: 'System theme' }).click();
await page.getByRole('button', { name: 'Background #14161b' }).first().click();
await page.keyboard.press('Escape');
await page.evaluate(() => {
  const st = window.clausto.getState();
  st.setTool('select');
  st.markSaved();
  st.load(window.__keep.mol, window.__keep.name);
});

// Animator + animated .glb export
const readGlb = (buf) => { const len = buf.readUInt32LE(12); return JSON.parse(buf.subarray(20, 20 + len).toString('utf8')); };
await page.evaluate(() => { const st = window.clausto.getState(); st.setMode(null); st.load(st.mol, 'pose.gjf'); });
const nAtoms = await page.evaluate(() => window.clausto.getState().mol.atoms.length);
await tab(page, 'Animate');
await page.click('#add-keyframe');
await page.evaluate(() => { const st = window.clausto.getState(); const m = st.mol; st.commit({ ...m, atoms: m.atoms.map((a, i) => ({ ...a, position: i === 0 ? [a.position[0] + 1, a.position[1], a.position[2]] : a.position })) }); });
await page.click('#add-keyframe');
check('two keyframes recorded', (await page.evaluate(() => window.clausto.getState().keyframes.map((k) => k.time).join())) === '0,1');
await page.click('#anim-play');
await page.waitForTimeout(400);
const moving = await page.evaluate(() => window.clausto.getState().mol.atoms[0].position[0]);
await page.click('#anim-play');
const kx = await page.evaluate(() => window.clausto.getState().keyframes.map((k) => k.positions[0][0]));
check('preview plays between keyframes', moving > kx[0] + 0.05 && moving < kx[1] - 0.05, `${kx[0].toFixed(2)} < ${moving.toFixed(2)} < ${kx[1].toFixed(2)}`);
let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-glb')]);
let gl = readGlb(readFileSync(await dl.path()));
const realAtoms = await page.evaluate(() => window.clausto.getState().mol.atoms.filter((a) => a.element !== 'X' && a.element !== 'Bq').length);
check('keyframe .glb is skinned with one bone per atom', gl.skins?.length > 0 && gl.skins[0].joints.length === realAtoms + 1, `${gl.skins?.[0]?.joints.length} joints, ${realAtoms} atoms`);
check('keyframe .glb has one animation channel per atom', gl.animations?.[0]?.channels.length === realAtoms && gl.animations[0].channels.every((c) => c.target.path === 'translation'));
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water.log', mimeType: 'text/plain', buffer: logText });
await page.waitForFunction(() => window.clausto.getState().fileName === 'water.log');
await page.selectOption('#anim-source', 'vibration');
[dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-glb')]);
gl = readGlb(readFileSync(await dl.path()));
const times = gl.accessors[gl.animations[0].samplers[0].input];
check('vibration .glb: 3 bones animated over one 1 s cycle', gl.animations[0].channels.length === 3 && Math.abs(times.max[0] - 1) < 1e-6 && dl.suggestedFilename() === 'water-vibration.glb', `${dl.suggestedFilename()} ${times.max}`);
await page.selectOption('#anim-source', 'optimisation');
[dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-glb')]);
gl = readGlb(readFileSync(await dl.path()));
check('optimisation .glb has one key per step', gl.accessors[gl.animations[0].samplers[0].input].count === 4);


if (await page.locator('#export-mp4').count()) {
  await page.selectOption('#video-size', '1280');
  [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }).catch(async (e) => { console.log('MSG', await page.evaluate(() => window.clausto.getState().message)); throw e; }), page.click('#export-mp4')]);
  const mp4 = readFileSync(await dl.path());
  const boxes = [];
  for (let o = 0; o + 8 <= mp4.length; ) { const n = mp4.readUInt32BE(o); boxes.push(mp4.subarray(o + 4, o + 8).toString()); if (n < 8) break; o += n; }
  check('saves the optimisation as an H.264 .mp4 for PowerPoint', dl.suggestedFilename() === 'water-optimisation.mp4' && boxes.join() === 'ftyp,moov,mdat' && mp4.includes(Buffer.from('avcC')) && mp4.length > 2000, `${dl.suggestedFilename()} ${boxes} ${mp4.length} bytes`);
  (await import('node:fs')).writeFileSync(join((await import('node:os')).tmpdir(), 'clausto-e2e.mp4'), mp4);
} else {
  [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#record-video')]);
  const webm = readFileSync(await dl.path());
  check('records the optimisation as a .webm video with a duration', dl.suggestedFilename() === 'water-optimisation.webm' && webm.subarray(0, 4).toString('hex') === '1a45dfa3' && webm.subarray(0, 200).includes(Buffer.from([0x44, 0x89, 0x88])) && webm.length > 2000, `${dl.suggestedFilename()} ${webm.length} bytes`);
}

[dl] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.click('#export-gif')]);
const gifBuf = readFileSync(await dl.path());
const gifFrames = (gifBuf.toString('latin1').match(/\x21\xf9\x04/g) ?? []).length;
check('optimisation saves as an animated GIF', dl.suggestedFilename() === 'water-optimisation.gif' && gifBuf.subarray(0, 6).toString() === 'GIF89a' && gifFrames >= 15, `${gifFrames} frames, ${gifBuf.length} bytes`);
// IRC: the reaction path replaces the raw steps, in order reverse end -> TS -> forward end
const ircText = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'io', 'fixtures', 'irc-h2-synthetic.log'));
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'irc-h2.log', mimeType: 'text/plain', buffer: ircText });
await page.waitForFunction(() => window.clausto.getState().fileName === 'irc-h2.log');
await tab(page, 'Animate');
await page.selectOption('#anim-source', 'optimisation');
const ircUi = await page.evaluate(() => ({ opt: document.querySelector('#anim-source option[value="optimisation"]')?.textContent, label: document.querySelector('label[for="step-slider"]')?.textContent }));
[dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-glb')]);
gl = readGlb(readFileSync(await dl.path()));
check('IRC .log plays as a reaction path (5 points, named reaction-path)', /Reaction path \(IRC, 5 points\)/.test(ircUi.opt) && /IRC point/.test(ircUi.label) && dl.suggestedFilename() === 'irc-h2-reaction-path.glb' && gl.accessors[gl.animations[0].samplers[0].input].count === 5, `${JSON.stringify(ircUi)} ${dl.suggestedFilename()}`);
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water.log', mimeType: 'text/plain', buffer: logText });
await page.waitForFunction(() => window.clausto.getState().fileName === 'water.log');

// Rotations between keyframes stay rigid (a turning water keeps its shape)
const rigid = await page.evaluate(async () => {
  const st = window.clausto.getState();
  st.play(null);
  st.load({ ...st.mol, atoms: [{ element: 'O', position: [0, 0, 0] }, { element: 'H', position: [0.76, 0.59, 0] }, { element: 'H', position: [-0.76, 0.59, 0] }], bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }], groups: [] }, 'turn.gjf');
  st.addKeyframe(0);
  const m = window.clausto.getState().mol;
  window.clausto.getState().commit({ ...m, atoms: m.atoms.map((a) => ({ ...a, position: [-a.position[0] + 3, -a.position[1], a.position[2]] })) });
  window.clausto.getState().addKeyframe(1);
  return null;
});
await page.selectOption('#anim-source', 'keyframes');
await page.click('#anim-play');
await page.waitForTimeout(500);
const hh = await page.evaluate(() => { const p = window.clausto.getState().mol.atoms.map((a) => a.position); return Math.hypot(p[1][0] - p[2][0], p[1][1] - p[2][1], p[1][2] - p[2][2]); });
await page.click('#anim-play');
check('a molecule turning between keyframes keeps its shape', Math.abs(hh - 1.52) < 0.01, `H-H ${hh.toFixed(3)} Å mid-turn (1.52 at rest)`);
// A reaction: bonds break and form between keyframes (SN2, Cl- + CH3Br -> ClCH3 + Br-)
await page.evaluate(() => {
  const st = window.clausto.getState();
  st.play(null);
  const H = (x) => [[x, 1.03, 0], [x, -0.51, 0.89], [x, -0.51, -0.89]];
  const atoms = (hx, br, cl) => [[0, 0, 0], ...H(hx), [br, 0, 0], [cl, 0, 0]];
  const els = ['C', 'H', 'H', 'H', 'Br', 'Cl'];
  const ch = [1, 2, 3].map((b) => ({ a: 0, b, order: 1 }));
  st.load({ ...st.mol, title: 'SN2', atoms: atoms(-0.36, 1.94, -3.2).map((position, i) => ({ element: els[i], position })), bonds: [...ch, { a: 0, b: 4, order: 1 }], groups: [] }, 'sn2.gjf');
  st.addKeyframe(0);
  const m = window.clausto.getState().mol;
  window.clausto.getState().commit({ ...m, atoms: atoms(0.36, 3.4, -1.79).map((position, i) => ({ element: els[i], position })), bonds: [...ch, { a: 0, b: 5, order: 1 }] });
  window.clausto.getState().addKeyframe(2);
});
await page.click('#anim-play');
await page.waitForTimeout(1000);
const fading = await page.evaluate(() => window.clausto.getState().mol.bonds.filter((b) => b.fade !== undefined).map((b) => `${b.a}-${b.b}`).sort().join());
await page.click('#anim-play');
check('a breaking bond fades out while the new one fades in', fading === '0-4,0-5', fading);
[dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-glb')]);
const sn2 = readFileSync(await dl.path());
gl = readGlb(sn2);
const bondNodes = gl.nodes.filter((n) => /^bond_/.test(n.name ?? '')).map((n) => n.name).sort().join();
const scaleCh = gl.animations[0].channels.filter((c) => c.target.path === 'scale').length;
check('reaction .glb: forming/breaking bonds get scaled bones', bondNodes === 'bond_1_5,bond_1_6' && scaleCh === 2, `${bondNodes} · ${scaleCh} scale channels`);
if (outDir) {
  (await import('node:fs')).writeFileSync(join(outDir, 'sn2-reaction.glb'), sn2);
  const [g] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.click('#export-gif')]);
  await g.saveAs(join(outDir, 'sn2-reaction.gif'));
}
await page.evaluate(() => document.activeElement?.blur());
const kBefore = await page.evaluate(() => window.clausto.getState().keyframes.length);
await page.keyboard.press('i');
check('I inserts a keyframe', (await page.evaluate(() => window.clausto.getState().keyframes.length)) === kBefore + 1);
await page.selectOption('#anim-source', 'still');
[dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-obj')]);
const objText = readFileSync(await dl.path(), 'utf8');
check('still model saves as .obj (one object per element)', dl.suggestedFilename() === 'sn2.obj' && (objText.match(/^o /gm) ?? []).length === 4, `${dl.suggestedFilename()} ${(objText.match(/^o /gm) ?? []).length}`);

// Save picture: a PNG rendered at 2560 px wide; with labels and a measurement showing
await page.evaluate(() => { document.activeElement?.blur(); const s = window.clausto.getState(); s.setSelection([0, 1]); });
await page.getByRole('button', { name: 'Display settings' }).click();
await page.getByRole('radio', { name: 'Both' }).click();
await page.keyboard.press('Escape');
await page.getByRole('button', { name: 'File', exact: true }).click();
[dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('menuitem', { name: /Save picture \(\.png\)/ }).click()]);
const png = readFileSync(await dl.path());
check('Save picture gives a 2560 px PNG of the view', png.subarray(1, 4).toString() === 'PNG' && png.readUInt32BE(16) === 2560 && dl.suggestedFilename() === 'sn2.png', `${dl.suggestedFilename()} ${png.readUInt32BE(16)} px`);
[dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.keyboard.press('Control+Shift+P')]);
const pngT = readFileSync(await dl.path());
check('Ctrl+Shift+P saves a picture with a transparent background (RGBA)', pngT[25] === 6 && dl.suggestedFilename() === 'sn2-transparent.png', `${dl.suggestedFilename()} colour type ${pngT[25]}`);
await page.evaluate(() => { localStorage.removeItem('clausto.display.v1'); });
await page.getByRole('button', { name: 'Display settings' }).click();
await page.getByRole('radio', { name: 'None' }).click();
await page.keyboard.press('Escape');

await tab(page, 'Results');
// Folder workspace: several outputs at once, status and relative energies, click to open
const variant = (dE) => Buffer.from(logText.toString().replace(/-76\.4089533889/g, (-76.4089533889 + dE).toFixed(10)));
await page.evaluate(() => { document.activeElement?.blur(); window.clausto.getState().play(null); });
const { mkdtempSync, writeFileSync: writeF, mkdirSync: mkd } = await import('node:fs');
const { tmpdir } = await import('node:os');
const folderDir = join(mkdtempSync(join(tmpdir(), 'clausto-')), 'series');
mkd(folderDir);
writeF(join(folderDir, 'b.log'), variant(0.0015936));
writeF(join(folderDir, 'a.log'), variant(0));
writeF(join(folderDir, 'c.log'), ' Error termination via Lnk1e\n');
writeF(join(folderDir, 'water.xyz'), '3\nw\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n');
writeF(join(folderDir, 'notes.txt'), 'ignored');
await page.setInputFiles('input[webkitdirectory]', folderDir);
await page.waitForFunction(() => document.querySelectorAll('.folder-table tbody tr').length === 3 && !document.querySelector('.folder p')?.textContent?.includes('reading'));
const folderRows = await page.locator('.folder-table tbody tr').allInnerTexts();
check('folder lists outputs in order with relative energies', /^a\s+✓\s+0\.00/.test(folderRows[0]) && /^b\s+✓\s+1\.00/.test(folderRows[1]) && /^c\s+✗/.test(folderRows[2]), folderRows.map((r) => r.replace(/\s+/g, ' ')).join(' | '));
check('folder shows Boltzmann populations of conformers', /84\.4%/.test(folderRows[0]) && /15\.6%/.test(folderRows[1]) && !/%/.test(folderRows[2]), folderRows.map((r) => r.replace(/\s+/g, ' ')).join(' | '));
await page.locator('.folder-table tbody tr').nth(1).click();
await page.waitForFunction(() => window.clausto.getState().fileName === 'b.log');
check('clicking a folder row opens that output', true);
[dl] = await Promise.all([page.waitForEvent('download'), page.click('#folder-csv')]);
const csvText = readFileSync(await dl.path(), 'utf8').trim().split('\n');
check('folder table saves as CSV', csvText.length === 4 && csvText[0].startsWith('file,formula,status') && csvText[0].includes('population at 298.15 K (%)') && /,84\.\d+,dE,$/.test(csvText[1]) && csvText[2].includes('series/b.log') && dl.suggestedFilename() === 'series-energies.csv', csvText[2]);
// the same conformer twice is spotted and left out of the populations
{
  const confDir = join(mkdtempSync(join(tmpdir(), 'clausto-')), 'conformers');
  mkd(confDir);
  writeF(join(confDir, 'a.log'), variant(0));
  writeF(join(confDir, 'a2.log'), variant(0.00001));
  writeF(join(confDir, 'b.log'), variant(0.0015936));
  await page.setInputFiles('input[webkitdirectory]', confDir);
  await page.waitForFunction(() => /conformers/.test(document.querySelector('.folder h2')?.textContent ?? '') && document.querySelectorAll('.folder-table tbody tr').length === 3 && !document.querySelector('.folder p')?.textContent?.includes('reading'));
  const rows = await page.locator('.folder-table tbody tr').allInnerTexts();
  const note = await page.locator('#folder-duplicates').innerText().catch(() => '');
  check('a conformer computed twice is marked as the same as the first and left out of the populations', /84\.4%/.test(rows[0]) && /=\s*a\s*$/.test(rows[1]) && /15\.6%/.test(rows[2]) && /1 output is the same conformer/.test(note), `${rows.map((r) => r.replace(/\s+/g, ' ')).join(' | ')} | ${note}`);
}
// a conformer ensemble: NMR shifts and the IR spectrum averaged by population
{
  const ensDir = join(mkdtempSync(join(tmpdir(), 'clausto-')), 'ensemble');
  mkd(ensDir);
  const nmrBlock = (o, h) => `\n SCF GIAO Magnetic shielding tensor (ppm):\n      1  O    Isotropic =   ${o.toFixed(4)}   Anisotropy =    48.1234\n      2  H    Isotropic =    ${h.toFixed(4)}   Anisotropy =    18.4321\n      3  H    Isotropic =    ${h.toFixed(4)}   Anisotropy =    18.4321\n`;
  const withNmr = (dE, o, h) => Buffer.from(variant(dE).toString().replace(/( Normal termination of Gaussian[^\n]*\n)(?![\s\S]* Normal termination of Gaussian)/, `${nmrBlock(o, h)}$1`));
  writeF(join(ensDir, 'conf1.log'), withNmr(0, 326, 31));
  writeF(join(ensDir, 'conf2.log'), withNmr(0.0015936, 330, 30));
  await page.setInputFiles('input[webkitdirectory]', ensDir);
  await page.waitForFunction(() => /ensemble/.test(document.querySelector('.folder h2')?.textContent ?? '') && document.querySelectorAll('.folder-table tbody tr').length === 2 && !document.querySelector('.folder p')?.textContent?.includes('reading'));
  await page.click('#folder-ensemble');
  await page.waitForSelector('#ensemble-nmr', { timeout: 10000 }).catch(() => {});
  const members = await page.locator('#ensemble-members tbody').innerText().catch(() => '');
  const nmrText = await page.locator('#ensemble-nmr').innerText().catch(() => '');
  const irChart = await page.locator('#ensemble-ir-chart path.area').count();
  check('the conformer ensemble averages NMR shifts by population (H: 0.84 × 31 + 0.16 × 30 ppm → δ 1.04) and draws the weighted IR spectrum', /conf1\s+0\.00\s+84\.4%/.test(members) && /conf2\s+1\.00\s+15\.6%/.test(members) && /H2 H3\s+1\.04\s+1\.00/.test(nmrText) && /O1\s+σ 326\.6/.test(nmrText) && irChart === 1, `${members.replace(/\s+/g, ' ')} | ${nmrText.replace(/\s+/g, ' ')} | ${irChart}`);
  await page.keyboard.press('Escape');
}


// Build from a SMILES: the structure is already a line of text in the paper, so typing it should be the whole job
{
  const was = await page.evaluate(() => window.clausto.getState().activeTab);
  const before = await page.evaluate(() => window.clausto.getState().tabs.length);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('clausto:smiles', { detail: '' })));
  await page.waitForSelector('#smiles-body');
  await page.locator('#smiles-examples button', { hasText: 'aspirin' }).click();
  const typed = await page.inputValue('#smiles-input');
  await page.locator('#smiles-build').click();
  // the chemistry engine (~2 MB) loads on first use, so give it room
  await page.waitForFunction((n) => window.clausto.getState().tabs.length === n + 1, before, { timeout: 90000 });
  const built = await page.evaluate(() => {
    const s = window.clausto.getState();
    const n = (e) => s.mol.atoms.filter((a) => a.element === e).length;
    const z = s.mol.atoms.map((a) => a.position[2]);
    return { file: s.fileName, c: n('C'), h: n('H'), o: n('O'), flat: Math.max(...z) - Math.min(...z) < 0.1, msg: s.message, title: s.mol.job.title };
  });
  check(
    'builds aspirin from its SMILES in a new tab, with the hydrogens it leaves out and a real 3D shape',
    typed === 'CC(=O)Oc1ccccc1C(=O)O' && built.c === 9 && built.h === 8 && built.o === 4 && !built.flat && built.file === 'C9H8O4.gjf' && built.title === 'CC(=O)Oc1ccccc1C(=O)O' && /optimize it before trusting any number/.test(built.msg),
    JSON.stringify(built),
  );

  // a SMILES it cannot read says so and builds nothing
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('clausto:smiles', { detail: 'C1CC' })));
  await page.waitForSelector('#smiles-body');
  await page.fill('#smiles-input', 'C1CC');
  await page.locator('#smiles-build').click();
  await page.waitForSelector('#smiles-error', { timeout: 30000 });
  const err = await page.locator('#smiles-error').innerText();
  const tabsAfterError = await page.evaluate(() => window.clausto.getState().tabs.length);
  check('a SMILES it cannot read says so and builds nothing', /not a SMILES|no atoms|3D shape/.test(err) && tabsAfterError === before + 1, `${err} | tabs ${tabsAfterError}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // pasting a SMILES copied out of a paper builds it, and the charge in the SMILES becomes the job charge
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', 'CC(=O)[O-]');
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction((n) => window.clausto.getState().tabs.length === n + 2, before, { timeout: 90000 });
  const pasted = await page.evaluate(() => ({ charge: window.clausto.getState().mol.job.charge, file: window.clausto.getState().fileName, msg: window.clausto.getState().message }));
  check('a SMILES pasted into the view is built, with its charge in the job', pasted.charge === -1 && pasted.file === 'C2H3O2.gjf' && /from the SMILES on the clipboard/.test(pasted.msg), JSON.stringify(pasted));

  await page.evaluate((keep) => {
    const s = window.clausto.getState();
    for (const t of s.tabs) if (/^C9H8O4\.gjf$|^C2H3O2\.gjf$/.test(t.fileName)) s.closeTab(t.id);
    window.clausto.getState().switchTab(keep);
  }, was);
  await page.waitForTimeout(250);
}
// Weak contacts with no calculation at all: the promolecular NCI surface of a water dimer
{
  const back = await page.evaluate(() => window.clausto.getState().activeTab);
  const dimer = '6\nwater dimer\nO 0 0 0\nH 0.9572 0 0\nH -0.2396 0.9266 0\nO 2.8 0 0\nH 3.386 0.757 0\nH 3.386 -0.757 0\n';
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'water-dimer.xyz', mimeType: 'text/plain', buffer: Buffer.from(dimer) });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'water-dimer.xyz' && window.clausto.getState().mol.atoms.length === 6, null, { timeout: 15000 });
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.click('#view-weak');
  await page.waitForFunction(() => +(document.documentElement.dataset.surfaceTriangles ?? 0) > 0, null, { timeout: 90000 }).catch(() => {});
  const weak = await page.evaluate(() => ({
    triangles: +(document.documentElement.dataset.surfaceTriangles ?? 0),
    label: document.querySelector('.volume-panel')?.textContent?.match(/Reduced density gradient s · (\d+×\d+×\d+) grid/)?.[1],
    coloured: document.querySelector('.mapped-name')?.textContent?.trim(),
    bar: !!document.querySelector('.esp-bar.nci'),
    iso: document.querySelector('#iso-value')?.value,
    message: window.clausto.getState().message,
  }));
  // selecting one of the two waters asks the same question of a smaller box
  await page.evaluate(() => window.clausto.getState().setSelection([0, 1, 2]));
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.click('#view-weak');
  await page.waitForFunction((n) => !document.querySelector('.volume-panel')?.textContent?.includes(n), weak.label, { timeout: 90000 }).catch(() => {});
  const onSelection = await page.evaluate(() => ({
    grid: document.querySelector('.volume-panel')?.textContent?.match(/Reduced density gradient s · (\d+×\d+×\d+) grid/)?.[1],
    message: window.clausto.getState().message,
  }));
  const points = (g) => (g ?? '0×0×0').split('×').reduce((a, b) => a * +b, 1);
  check(
    'View › Weak contacts draws the NCI surface of a water dimer from the free atoms alone, and a selection asks about a smaller box',
    weak.triangles > 0 && !!weak.label && weak.coloured === 'Coloured by sign(λ₂)ρ' && weak.bar && weak.iso === '0.500' && /blue binds/.test(weak.message ?? '') && /not a calculation/.test(weak.message ?? '') && points(onSelection.grid) < points(weak.label) && /3 selected atoms/.test(onSelection.message ?? ''),
    `${weak.triangles} triangles on a ${weak.label} grid, ${weak.coloured}, iso ${weak.iso} | selection: ${onSelection.grid} grid, ${(onSelection.message ?? '').slice(0, 60)}`,
  );
  await page.evaluate((keep) => {
    const s = window.clausto.getState();
    for (const t of s.tabs) if (t.fileName === 'water-dimer.xyz') s.closeTab(t.id);
    window.clausto.getState().switchTab(keep);
  }, back);
  await page.waitForTimeout(250);
}
// Guess a transition state: pair the two ends of a reaction up, walk between them, write the QST2/QST3 input
{
  const back = await page.evaluate(() => window.clausto.getState().activeTab);
  const sn2 = (br, cl, order = [0, 1, 2, 3, 4, 5]) => {
    const atoms = [['C', 0, 0, 0], ['H', 0, 1.03, 0.36], ['H', 0.89, -0.51, 0.36], ['H', -0.89, -0.51, 0.36], ['Br', 0, 0, br], ['Cl', 0, 0, -cl]];
    return `6\nSN2\n${order.map((i) => `${atoms[i][0]} ${atoms[i][1]} ${atoms[i][2]} ${atoms[i][3]}`).join('\n')}\n`;
  };
  const openSn2 = async (name, text) => {
    await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    await page.waitForFunction((n) => window.clausto.getState().fileName === n, name);
  };
  await openSn2('ts-product.xyz', sn2(3.1, 1.81));
  await openSn2('ts-reactant.xyz', sn2(1.97, 3.2));
  const openTs = async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('clausto:tsguess')));
    await page.waitForSelector('#tsguess-body');
  };
  await openTs();
  // earlier checks left other tabs open, so say which one is the product rather than take the first
  await page.selectOption('#ts-against', { label: 'ts-product.xyz' });
  await page.waitForTimeout(150);
  const pairing = await page.locator('#ts-pairing').innerText();
  const bondRows = await page.$$eval('#ts-bonds tbody tr', (rs) => rs.map((r) => [...r.querySelectorAll('td')].map((t) => t.textContent)));
  check('pairs the two ends of a reaction up atom for atom and says they are ready for a QST2', /6 atoms, in the same order in both/.test(pairing) && /\d\.\d\d Å apart/.test(pairing), pairing);
  check('names the bond that forms and the bond that breaks, biggest change first', bondRows.length === 2 && bondRows[0][0] === 'C1–Cl6' && bondRows[0][3] === 'forms' && bondRows[1][0] === 'C1–Br5' && bondRows[1][3] === 'breaks', JSON.stringify(bondRows));

  // the slider only previews: the view moves, but nothing is edited and nothing lands in the undo stack.
  // the two ends are superposed first, so compare the C-Br distance, which is the same whatever frame they are in
  const cBr = () => page.evaluate(() => { const p = window.clausto.getState().mol.atoms; return Math.hypot(...[0, 1, 2].map((k) => p[0].position[k] - p[4].position[k])); });
  const dBefore = await cBr();
  const undoBefore = await page.evaluate(() => window.clausto.getState().canUndo);
  await page.locator('#ts-t').fill('0.5');
  await page.waitForTimeout(150);
  const dMid = await cBr();
  const undoAfter = await page.evaluate(() => window.clausto.getState().canUndo);
  check('the slider walks between the two ends in the view, without touching the undo history', Math.abs(dBefore - 1.97) < 1e-6 && Math.abs(dMid - (1.97 + 3.1) / 2) < 0.01 && undoBefore === undoAfter, `${dBefore.toFixed(3)} -> ${dMid.toFixed(3)}, undo ${undoBefore}/${undoAfter}`);

  // the QST2 input: one route line, both structures, the same atoms in the same order in each.
  // it is saved and copied rather than opened in a tab, because a tab holds one structure and this holds two or three
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const tabsBefore = await page.evaluate(() => window.clausto.getState().tabs.length);
  const dl2 = page.waitForEvent('download');
  await page.click('#ts-qst2');
  const qst2Name = (await dl2).suggestedFilename();
  const qst2 = await page.evaluate(() => navigator.clipboard.readText());
  const tabsAfter = await page.evaluate(() => window.clausto.getState().tabs.length);
  const elements = [...qst2.matchAll(/^ ([A-Z][a-z]?) /gm)].map((m) => m[1]).join(' ');
  check('writes a QST2 with one route line and both structures, atoms in the same order', (qst2.match(/opt=qst2/g) ?? []).length === 1 && elements === 'C H H H Br Cl C H H H Br Cl' && /ts-reactant: reactant/.test(qst2) && /ts-product: product/.test(qst2) && tabsAfter === tabsBefore && qst2Name === 'ts-reactant-qst2.gjf', `${elements} | tabs ${tabsBefore}->${tabsAfter} | ${qst2Name}`);

  const dl3 = page.waitForEvent('download');
  await page.click('#ts-qst3');
  await dl3;
  const qst3 = await page.evaluate(() => navigator.clipboard.readText());
  check('QST3 adds the geometry on the slider as a third structure', (qst3.match(/opt=qst3/g) ?? []).length === 1 && (qst3.match(/^0 1$/gm) ?? []).length === 3 && /transition-state guess \(50% of the way across\)/.test(qst3), `${(qst3.match(/^0 1$/gm) ?? []).length} blocks | ${(qst3.match(/^.*guess.*$/m) ?? [''])[0]}`);

  // closing without writing anything puts the structure back, so looking at the path was never an edit
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  const dBack = await cBr();
  const unsaved = await page.evaluate(() => window.clausto.getState().unsaved);
  check('closing the transition-state dialog puts the structure back, and looking was not an edit', Math.abs(dBack - 1.97) < 1e-6 && !unsaved, `C-Br ${dBack.toFixed(3)}, unsaved ${unsaved}`);

  // a product whose atoms are written in another order: it is spotted, named, and can be put right
  await openSn2('ts-shuffled.xyz', sn2(3.1, 1.81, [0, 4, 1, 2, 3, 5]));
  await page.evaluate(() => { const s = window.clausto.getState(); s.switchTab(s.tabs.find((t) => t.fileName === 'ts-reactant.xyz').id); });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'ts-reactant.xyz');
  await openTs();
  await page.selectOption('#ts-against', { label: 'ts-shuffled.xyz' });
  await page.waitForTimeout(150);
  const badPairing = await page.locator('#ts-pairing').innerText();
  const hasFix = await page.locator('#ts-fix-order').count();
  await page.click('#ts-fix-order');
  await page.waitForTimeout(200);
  const fixedPairing = await page.locator('#ts-pairing').innerText();
  const fixedBonds = await page.$$eval('#ts-bonds tbody tr', (rs) => rs.map((r) => [...r.querySelectorAll('td')].map((t) => t.textContent)));
  check('spots a product whose atoms are in another order, says how many, and puts it right', /2 of 6 do not line up/.test(badPairing) && hasFix === 1 && /in the same order in both/.test(fixedPairing) && fixedBonds.length === 2 && fixedBonds[0][0] === 'C1–Cl6' && fixedBonds[0][1] === '3.20', `${badPairing.slice(0, 50)} -> ${fixedPairing.slice(0, 40)} | ${JSON.stringify(fixedBonds[0])}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  await page.evaluate((keep) => { const s = window.clausto.getState(); for (const t of s.tabs) if (t.fileName.startsWith('ts-')) s.closeTab(t.id); window.clausto.getState().switchTab(keep); }, back);
  await page.waitForTimeout(200);
}

// Inside a claude.ai preview, saves go through the viewer's downloads capability; .glb/.gjf get zipped
await page.evaluate(() => { window.claude = { use: async () => ({ save: async (r) => { window.__saved = { filename: r.filename, bytes: Array.from(new Uint8Array(await r.data.arrayBuffer())) }; return { status: 'saved' }; } }) }; });
await saveAs(page, 'xyz');
await page.waitForFunction(() => window.__saved);
const saved = await page.evaluate(() => window.__saved);
const { writeFileSync } = await import('node:fs');
const { execFileSync } = await import('node:child_process');
const zpath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'node_modules', '.e2e-save.zip');
writeFileSync(zpath, Buffer.from(saved.bytes));
let unz = '';
try { unz = execFileSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.namelist()[0]); print(z.testzip()); print(z.read(z.namelist()[0]).decode().splitlines()[0])', zpath]).toString(); } catch (e) { unz = String(e); }
check('in the preview, a .xyz save is offered as a valid .zip', saved.filename === 'b.xyz.zip' && /^b\.xyz\nNone\n3\b/.test(unz), `${saved.filename} ${unz.replace(/\n/g, ' | ')}`);

// .mol round trip through the UI and the new render styles
await page.evaluate(() => window.__saved = null);
await saveAs(page, 'mol');
await page.waitForFunction(() => window.__saved);
const molSaved = await page.evaluate(() => window.__saved);
const molZip = Buffer.from(molSaved.bytes);
const molText = molZip.subarray(30 + molZip.readUInt16LE(26), 30 + molZip.readUInt16LE(26) + molZip.readUInt32LE(18)).toString();
check('saves a V2000 .mol', molSaved.filename === 'b.mol.zip' && /V2000/.test(molText) && /M {2}END/.test(molText), molText.split('\n')[3]);
await page.evaluate(() => { delete window.claude; });
await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'again.mol', mimeType: 'text/plain', buffer: Buffer.from(molText) });
await page.waitForFunction(() => window.clausto.getState().fileName === 'again.mol');
check('opens the .mol it saved', (await page.evaluate(() => window.clausto.getState().mol.atoms.length)) === 3);
const molTabs = () => page.getByRole('tablist', { name: 'Open molecules' }).getByRole('tab');
// earlier checks left other tabs open (some with edits): keep just this one for the unsaved checks
await page.evaluate(() => { const s = window.clausto.getState(); for (const t of s.tabs) if (t.id !== s.activeTab) s.closeTab(t.id); });
check('closing tabs from code leaves the shown one', (await molTabs().count()) === 1);
{
  const title0 = await page.title();
  const closing = () => page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return { title: document.title, asks: e.defaultPrevented };
  });
  await page.evaluate(() => window.clausto.getState().setJob({ title: 'edited' }));
  const edited = await closing();
  const dl = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await dl;
  await page.waitForFunction(() => !window.clausto.getState().unsaved);
  const saved = await closing();
  check('title shows the file (• while unsaved); closing asks only with unsaved edits', title0 === 'again.mol – Clausto' && edited.title === '• again.mol – Clausto' && edited.asks && saved.title === title0 && !saved.asks, JSON.stringify({ title0, edited, saved }));
}
{
  await page.evaluate(() => { const s = window.clausto.getState(); s.setJob({ title: 'kept in its tab' }); s.setSelection([1]); });
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'other.xyz', mimeType: 'text/plain', buffer: Buffer.from('3\nw\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n') });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'other.xyz');
  const tabs = await molTabs().evaluateAll((els) => els.map((e) => `${e.title}|${e.getAttribute('aria-selected')}`));
  check('opening a file opens it in a new tab; the edited one stays open, marked unsaved', tabs.length === 2 && tabs[0] === 'again.mol (unsaved edits)|false' && tabs[1] === 'other.xyz|true', tabs.join(', '));
  await page.getByRole('tab', { name: /^again\.mol/ }).click();
  await page.waitForFunction(() => window.clausto.getState().fileName === 'again.mol');
  const back = await page.evaluate(() => { const s = window.clausto.getState(); return { title: s.mol.job.title, n: s.mol.atoms.length, unsaved: s.unsaved, sel: s.selection, doc: document.title, undo: s.canUndo }; });
  check('clicking a tab brings back its molecule, edits, selection and undo', back.title === 'kept in its tab' && back.n === 3 && back.unsaved && back.sel.join() === '1' && back.undo && back.doc === '• again.mol – Clausto', JSON.stringify(back));
  await page.getByRole('button', { name: 'Close again.mol' }).click();
  await page.getByRole('dialog', { name: 'Close again.mol?' }).waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
  check('closing a tab with unsaved edits asks first (Cancel keeps it)', (await molTabs().count()) === 2);
  await page.getByRole('tab', { name: /^other\.xyz/ }).click({ button: 'middle' });
  await page.waitForFunction(() => window.clausto.getState().tabs.length === 1);
  check('middle-click closes a saved tab without asking', (await page.evaluate(() => window.clausto.getState().fileName)) === 'again.mol');
  await page.getByRole('button', { name: 'New tab' }).click();
  await page.locator('#new-tab-3d').click();
  const fresh = await page.evaluate(() => { const s = window.clausto.getState(); return { n: s.mol.atoms.length, name: s.fileName, tabs: s.tabs.length }; });
  check('+ opens an empty molecule in a new tab', fresh.n === 0 && fresh.tabs === 2 && /^untitled/.test(fresh.name), JSON.stringify(fresh));
  await page.evaluate(() => { const s = window.clausto.getState(); s.closeTab(s.activeTab); });
}
{
  // copy and paste atoms between tabs, Shift+D duplicate, and pasting coordinates copied from another program
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => { const s = window.clausto.getState(); s.load({ ...s.mol, atoms: [{ element: 'O', position: [0, 0, 0] }, { element: 'H', position: [0.96, 0, 0] }, { element: 'H', position: [-0.24, 0.93, 0] }], bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }], groups: [] }, 'copy-from.gjf'); s.setSelection([0, 1]); document.activeElement?.blur?.(); });
  await page.keyboard.press('Control+c');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check('Ctrl+C copies the selected atoms (as .xyz text for other programs too)', /^2\n/.test(copied) && /^O /m.test(copied), copied.split('\n').slice(0, 3).join(' | '));
  await page.getByRole('button', { name: 'New tab' }).click();
  await page.locator('#new-tab-3d').click();
  await page.keyboard.press('Control+v');
  let pasted = await page.evaluate(() => { const s = window.clausto.getState(); return { n: s.mol.atoms.length, bonds: s.mol.bonds.length, sel: s.selection.length, tab: s.fileName }; });
  check('Ctrl+V pastes them into another tab, bond included', pasted.n === 2 && pasted.bonds === 1 && pasted.sel === 2 && /^untitled/.test(pasted.tab), JSON.stringify(pasted));
  await page.keyboard.press('Control+v');
  const apart = await page.evaluate(() => { const a = window.clausto.getState().mol.atoms; return Math.min(...[2, 3].flatMap((i) => [0, 1].map((j) => Math.hypot(...a[i].position.map((v, k) => v - a[j].position[k]))))); });
  check('pasting again puts the copy beside, not on top', apart > 1.5, apart.toFixed(2));
  const box = await page.locator('.stage canvas').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.evaluate(() => window.clausto.getState().setSelection([0]));
  await page.keyboard.press('Shift+D');
  const during = await page.evaluate(() => ({ n: window.clausto.getState().mol.atoms.length, moving: !!window.clausto.getState().transform }));
  await page.keyboard.press('Escape');
  const after = await page.evaluate(() => window.clausto.getState().mol.atoms.length);
  check('Shift+D duplicates and moves the copy; Esc takes it back', during.n === 5 && during.moving && after === 4, JSON.stringify({ during, after }));
  await page.evaluate(() => navigator.clipboard.writeText('C   0.000   0.000   5.000\nO   0.000   0.000   6.200\n'));
  await page.keyboard.press('Control+v');
  pasted = await page.evaluate(() => { const s = window.clausto.getState(); return { n: s.mol.atoms.length, last: s.mol.atoms.at(-1).element, bonded: s.mol.bonds.some((b) => b.a === 4 && b.b === 5) }; });
  check('pastes coordinate lines copied from another program', pasted.n === 6 && pasted.last === 'O' && pasted.bonded, JSON.stringify(pasted));
  // Ctrl+M: the mirror image (CHFClBr turns into its other enantiomer, every distance kept)
  await page.evaluate(() => {
    const s = window.clausto.getState();
    const atoms = [['C', [0, 0, 0]], ['H', [0, 0, 1.09]], ['F', [1.3, 0, -0.45]], ['Cl', [-0.9, 1.5, -0.6]], ['Br', [-0.9, -1.6, -0.65]]].map(([element, position]) => ({ element, position }));
    s.load({ ...s.mol, atoms, bonds: [1, 2, 3, 4].map((b) => ({ a: 0, b, order: 1 })), groups: [] }, 'chiral.gjf');
    s.clearSelection();
  });
  const handedness = () => page.evaluate(() => {
    const p = window.clausto.getState().mol.atoms.map((a) => a.position);
    const [u, v, w] = [2, 3, 4].map((i) => p[i].map((x, k) => x - p[0][k]));
    return u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]);
  });
  const before = await handedness();
  await page.keyboard.press('Control+m');
  const mirrored = await handedness();
  check('Ctrl+M makes the mirror image (the other enantiomer)', Math.sign(before) === -Math.sign(mirrored) && Math.abs(Math.abs(before) - Math.abs(mirrored)) < 1e-6, `${before.toFixed(3)} -> ${mirrored.toFixed(3)}`);
  // View > Stereo labels: R / S from the 3D structure, and the mirror image flips it
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+f');
  await page.fill('[cmdk-input]', 'stereo labels');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.documentElement.dataset.stereo === '1R', null, { timeout: 15000 }).catch(() => {});
  const mirroredLabel = await page.evaluate(() => document.documentElement.dataset.stereo);
  await page.keyboard.press('Control+m');
  await page.waitForFunction(() => document.documentElement.dataset.stereo === '1S', null, { timeout: 5000 }).catch(() => {});
  const backLabel = await page.evaluate(() => document.documentElement.dataset.stereo);
  check('stereo labels: R after the mirror, S again after mirroring back', mirroredLabel === '1R' && backLabel === '1S', `${mirroredLabel} / ${backLabel}`);
  await page.keyboard.press('Control+f');
  await page.fill('[cmdk-input]', 'hide stereo labels');
  await page.keyboard.press('Enter');
  // point group, and Symmetrize for a nearly symmetric structure (a slightly bent water: Cs, nearly C2v)
  await page.evaluate(() => {
    const s = window.clausto.getState();
    s.load({ ...s.mol, atoms: [{ element: 'O', position: [0.01, 0, 0.12] }, { element: 'H', position: [0, 0.77, -0.46] }, { element: 'H', position: [0.02, -0.75, -0.48] }], bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }], groups: [] }, 'bent-water.gjf');
    s.clearSelection();
  });
  await tab(page, 'Build');
  await page.waitForFunction(() => document.querySelector('#point-group')?.textContent === 'Cs', null, { timeout: 5000 }).catch(() => {});
  const pg0 = await page.locator('#point-group').textContent().catch(() => '');
  const offer = await page.locator('#symmetrize').textContent().catch(() => '');
  await page.locator('#symmetrize').click();
  await page.waitForFunction(() => document.querySelector('#point-group')?.textContent === 'C2v', null, { timeout: 5000 }).catch(() => {});
  const pg1 = await page.locator('#point-group').textContent().catch(() => '');
  check('shows the point group and symmetrizes a nearly C2v water', pg0 === 'Cs' && /symmetrize to C2v/.test(offer) && pg1 === 'C2v' && !(await page.locator('#symmetrize').count()), `${pg0} | ${offer} | ${pg1}`);
  await page.evaluate(() => { const s = window.clausto.getState(); for (const t of s.tabs) if (t.id !== s.activeTab) s.closeTab(t.id); });
  await page.evaluate(() => { const s = window.clausto.getState(); s.load({ ...s.mol, atoms: [{ element: 'O', position: [0, 0, 0] }, { element: 'H', position: [0.96, 0, 0] }, { element: 'H', position: [-0.24, 0.93, 0] }], bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }], groups: [] }, 'again.mol', { replace: true }); });
}
for (const [key, style] of [['3', 'tube'], ['4', 'wireframe'], ['1', 'ballstick']]) {
  await page.keyboard.press(key);
}
check('3 / 4 switch to tube and wireframe styles and back', (await page.evaluate(() => window.clausto.getState().style)) === 'ballstick');


// Installable app: manifest and offline service worker (served on localhost here)
const pwa = await page.evaluate(async () => {
  const m = await (await fetch(document.querySelector('link[rel=manifest]').href)).json();
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 5000))]);
  return { name: m.name, icons: m.icons.length, handlers: m.file_handlers?.length, sw: !!reg?.active };
});
check('installable: manifest with icons and an active service worker', pwa.name === 'Clausto' && pwa.icons >= 3 && pwa.handlers === 1 && pwa.sw, JSON.stringify(pwa));
{
  // the open tabs come back after a reload (unsaved edits too); the untouched startup sample is not kept
  const again = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  await again.goto(`http://localhost:${port}/`);
  await again.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
  await again.evaluate(() => {
    const s = window.clausto.getState();
    s.load({ ...s.mol, atoms: [{ element: 'N', position: [0, 0, 0] }, { element: 'H', position: [1, 0, 0] }], bonds: [{ a: 0, b: 1, order: 1 }], groups: [] }, 'first.gjf');
    s.setJob({ title: 'not saved yet' });
    s.load({ ...s.mol, atoms: [{ element: 'O', position: [0, 0, 0] }], bonds: [], groups: [] }, 'second.gjf');
  });
  // wait until the tabs are stored, then reload
  await again.waitForFunction(() => document.documentElement.dataset.keptTabs === '2', null, { timeout: 20000 }).catch(() => {});
  await again.reload();
  await again.waitForFunction(() => window.clausto?.getState().tabs.length === 2 && window.clausto.getState().fileName === 'second.gjf', null, { timeout: 10000 }).catch(() => {});
  const back = await again.evaluate(() => { const s = window.clausto.getState(); return s.tabs.map((t) => (t.id === s.activeTab ? `${s.fileName}*` : `${t.fileName}${t.unsaved ? ' (unsaved)' : ''}`)); });
  check('a reload reopens the tabs, keeping unsaved edits', back.join() === 'first.gjf (unsaved),second.gjf*', back.join());
  await again.close();
}
// a Z-matrix: how an input from a textbook or a 1990s paper is written, which Clausto used to refuse
{
  const zmat = ['%chk=zmat.chk', '#p B3LYP/6-31G(d) opt', '', 'hydrogen peroxide, written the old way', '', '0 1', 'O', 'O 1 r1', 'H 1 r2 2 a1', 'H 2 r2 1 a1 3 d1', '', 'Variables:', 'r1 1.452', 'r2 0.965', 'a1 100.0', 'd1 119.5', '', ''].join('\n');
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'peroxide-zmat.gjf', mimeType: 'text/plain', buffer: Buffer.from(zmat) });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'peroxide-zmat.gjf', null, { timeout: 5000 }).catch(() => {});
  const zm = await page.evaluate(() => {
    const s = window.clausto.getState();
    const p = s.mol.atoms.map((a) => a.position);
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const len = (a) => Math.hypot(a[0], a[1], a[2]);
    const unit = (a) => [a[0] / len(a), a[1] / len(a), a[2] / len(a)];
    const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
    const angle = (a, b, c) => (Math.acos(dot(unit(sub(a, b)), unit(sub(c, b)))) * 180) / Math.PI;
    const dihedral = (a, b, c, d) => {
      const b1 = unit(sub(c, b));
      const v = sub(sub(a, b), scale(b1, dot(sub(a, b), b1)));
      const w = sub(sub(d, c), scale(b1, dot(sub(d, c), b1)));
      return (Math.atan2(dot(cross(b1, v), w), dot(v, w)) * 180) / Math.PI;
    };
    return {
      elements: s.mol.atoms.map((a) => a.element).join(''),
      bonds: s.mol.bonds.length,
      oo: len(sub(p[1], p[0])),
      oh: len(sub(p[3], p[1])),
      a: angle(p[3], p[1], p[0]),
      d: dihedral(p[3], p[1], p[0], p[2]),
      route: s.mol.job.route,
      title: s.mol.job.title,
      trailing: s.mol.job.trailing,
      message: s.message ?? '',
    };
  });
  check(
    'opens a Z-matrix input, with the lengths, angles and dihedral it was written with',
    zm.elements === 'OOHH' && zm.bonds === 3 && Math.abs(zm.oo - 1.452) < 1e-6 && Math.abs(zm.oh - 0.965) < 1e-6 && Math.abs(zm.a - 100) < 1e-6 && Math.abs(zm.d - 119.5) < 1e-6,
    `${zm.elements} · O-O ${zm.oo.toFixed(3)} · O-H ${zm.oh.toFixed(3)} · angle ${zm.a.toFixed(1)} · dihedral ${zm.d.toFixed(1)}`,
  );
  check('keeps the route and title, and does not keep the variables block as a trailing section', zm.route === '#p B3LYP/6-31G(d) opt' && zm.title === 'hydrogen peroxide, written the old way' && zm.trailing === '', `${zm.route} | ${zm.title} | trailing "${zm.trailing}"`);
  const zbad = ['#p hf', '', 't', '', '0 1', 'O', 'H 1 r1', 'H 1 r1 2 a1', '', 'r1 0.96', '', ''].join('\n');
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'missing-var.gjf', mimeType: 'text/plain', buffer: Buffer.from(zbad) });
  await page.waitForTimeout(500);
  const said = await page.evaluate(() => window.clausto.getState().message ?? '');
  check('says which variable the Z-matrix never gave a value', /"a1", which is not among its variables/.test(said), said.slice(0, 160));

  // and the other direction: the structure written out as a Z-matrix
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'peroxide.xyz', mimeType: 'text/plain', buffer: Buffer.from('4\nhydrogen peroxide\nO 0.000 0.000 0.000\nO 1.452 0.000 0.000\nH -0.167 0.950 0.000\nH 1.619 -0.467 0.829\n') });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'peroxide.xyz');
  await page.evaluate(() => window.dispatchEvent(new Event('clausto:zmatrix')));
  await page.waitForSelector('#zmat-text');
  const named = await page.textContent('#zmat-text');
  const block = (named.split('Variables:')[1] ?? '').trim().split('\n').filter((l) => l.trim());
  check(
    'writes the structure out as a Z-matrix with every value named',
    /\n O\s+1\s+r2/.test(named) && /\n H\s+\d+\s+r4\s+\d+\s+a4\s+\d+\s+d4/.test(named) && block.length === 6 && /^r2\s+1\.45/.test(block[0].trim()),
    `${block.length} values · ${block.map((l) => l.trim()).join(' | ')}`,
  );
  await page.click('#zmat-numbers');
  await page.waitForTimeout(150);
  const plain = await page.textContent('#zmat-text');
  check('and as plain numbers when that is what you want', !/Variables|r2|d4/.test(plain) && /\n O\s+1\s+1\.45\d+/.test(plain), plain.split('\n').filter((l) => /^ [A-Z]/.test(l)).join(' | '));
  await page.keyboard.press('Escape');

  // a straight line cannot be written as a Z-matrix at all, and saying so is the honest answer
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'co2.xyz', mimeType: 'text/plain', buffer: Buffer.from('3\ncarbon dioxide\nC 0.000 0.000 0.000\nO 1.160 0.000 0.000\nO -1.160 0.000 0.000\n') });
  await page.waitForFunction(() => window.clausto.getState().fileName === 'co2.xyz');
  await page.evaluate(() => window.dispatchEvent(new Event('clausto:zmatrix')));
  await page.waitForSelector('#zmat-problem');
  const stuck = await page.textContent('#zmat-problem');
  check('says a straight-line molecule needs a dummy atom, instead of writing a Z-matrix that is wrong', /atom 3/.test(stuck) && /dummy atom \(X\)/.test(stuck), stuck.slice(0, 140));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
}
// a crystal structure: a box, its symmetry, and half a molecule written down
{
  // written for this test, not taken from a database: ethane on an inversion centre, so the file holds half of it
  const cifFile = [
    'data_written_for_a_test',
    '_cell_length_a 10',
    '_cell_length_b 10',
    '_cell_length_c 10',
    '_cell_angle_alpha 90',
    '_cell_angle_beta 90',
    '_cell_angle_gamma 90',
    "_symmetry_space_group_name_H-M 'P -1'",
    "_chemical_formula_sum 'C1 H3'",
    '_cell_formula_units_Z 2',
    'loop_',
    '_symmetry_equiv_pos_as_xyz',
    "'x, y, z'",
    "'-x, -y, -z'",
    'loop_',
    '_atom_site_label',
    '_atom_site_type_symbol',
    '_atom_site_fract_x',
    '_atom_site_fract_y',
    '_atom_site_fract_z',
    'C1 C 0.0770 0.0000 0.0000',
    'H1 H 0.1133 0.0000 0.1028',
    'H2 H 0.1133 0.9110 0.9486',
    'H3 H 0.1133 0.0890 0.9486',
    '',
  ].join('\n');
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'ethane.cif', mimeType: 'text/plain', buffer: Buffer.from(cifFile) });
  await page.waitForSelector('#crystal-body');
  const opened = await page.evaluate(() => {
    const s = window.clausto.getState();
    return { n: s.mol.atoms.length, bonds: s.mol.bonds.length, title: s.mol.job.title, said: s.message ?? '', notes: !!document.querySelector('#crystal-notes') };
  });
  check(
    'opens a crystal .cif as a whole molecule: the symmetry applied and the halves joined',
    opened.n === 8 && opened.bonds === 7 && /P -1/.test(opened.title) && /One whole molecule/.test(opened.said),
    `${opened.n} atoms, ${opened.bonds} bonds · ${opened.said.slice(0, 90)}`,
  );
  check('and says nothing it did not have to: no notes for a file that needed none', opened.notes === false);
  const carried = await page.evaluate(() => {
    const c = window.clausto.getState().mol.cell;
    return c ? `${c.a},${c.alpha}` : 'none';
  });
  check('carries the cell on the structure, which is what the view draws the box from', carried === '10,90', carried);
  const cellRow = await page.textContent('#crystal-cell');
  const checkLine = await page.textContent('#crystal-check');
  check('shows the cell, the space group and the formula the cell adds up to', /P -1/.test(cellRow) && /10/.test(cellRow) && /C2H6/.test(checkLine) && /what the file says/.test(checkLine), checkLine.slice(0, 120));
  await page.click('#crystal-asymmetric');
  await page.waitForFunction(() => window.clausto.getState().mol.atoms.length === 4);
  check('"what the file lists" gives the half molecule the file actually holds', true);
  await page.click('#crystal-cell-btn');
  await page.waitForFunction(() => window.clausto.getState().mol.atoms.length === 8);
  check('"the unit cell" gives the cell with its molecules whole', true);
  await page.click('#crystal-pack-2');
  await page.waitForFunction(() => window.clausto.getState().mol.atoms.length === 64);
  const packed = await page.evaluate(() => ({ cell: !!window.clausto.getState().mol.cell, title: window.clausto.getState().mol.job.title }));
  check('and 2 × 2 × 2 cells side by side show how the molecules pack', packed.cell && /2×2×2 cells/.test(packed.title), packed.title);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // a framework is not molecules, and saying so beats handing over a lump
  const framework = ['data_written_for_a_test', '_cell_length_a 2.3', '_cell_length_b 2.3', '_cell_length_c 2.3', '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90', 'loop_', '_atom_site_label', '_atom_site_type_symbol', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', 'Si1 Si 0 0 0', ''].join('\n');
  await page.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'framework.cif', mimeType: 'text/plain', buffer: Buffer.from(framework) });
  await page.waitForSelector('#crystal-notes');
  const frame = await page.evaluate(() => ({
    notes: document.querySelector('#crystal-notes')?.textContent ?? '',
    disabled: !!document.querySelector('#crystal-molecule')?.disabled,
    said: window.clausto.getState().message ?? '',
  }));
  check(
    'says a framework is not molecules instead of handing over whatever it reached first',
    /framework or a coordination polymer/.test(frame.notes) && frame.disabled && /never stop connecting/.test(frame.said),
    `${frame.disabled ? 'molecule button off' : 'molecule button still on'} · ${frame.said.slice(0, 80)}`,
  );
  check('and offers the hydrogens an X-ray structure does not have', !!(await page.$('#crystal-hydrogens')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
}
// the potential energy surface: a 2D Gaussian scan as a map, its saddle point, the lowest path, a TS input from it
{
  const pp = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pErrors = [];
  pp.on('pageerror', (e) => pErrors.push(e.message));
  await pp.goto(`http://localhost:${port}/`);
  await pp.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
  const scan2d = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packages', 'io', 'fixtures', 'scan2d-h3-synthetic.log'));
  await pp.setInputFiles('input[type=file]:not([webkitdirectory])', { name: 'h3-scan2d.log', mimeType: 'text/plain', buffer: scan2d });
  await pp.waitForFunction(() => window.clausto.getState().fileName === 'h3-scan2d.log');
  await tab(pp, 'Results');
  await pp.waitForSelector('#pes-entry');
  const entry = (await pp.locator('#pes-entry').innerText()).replace(/\s+/g, ' ');
  await pp.click('#pes-open');
  await pp.waitForSelector('#pes-window .pes-chart');
  const rows = await pp.$$eval('#pes-points tr', (rs) => rs.map((r) => `${r.dataset.label}:${r.dataset.kind}`));
  const barrier = await pp.locator('#pes-barrier').innerText();
  // clicking the map shows that step's geometry
  const box = await pp.locator('#pes-map-chart').boundingBox();
  await pp.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.45);
  const picked = await pp.evaluate(() => window.clausto.getState().frame);
  check(
    'a 2D scan opens as an energy map: two minima, the saddle point between them, the lowest path and its barrier; a click shows that step',
    /A 2D scan: 9 × 9 points/.test(entry) && rows.filter((r) => r.endsWith(':minimum')).length === 2 && rows.includes('TS1:saddle') && /From A to B the path climbs/.test(barrier) && picked > 0,
    `${entry} | ${rows.join(' ')} | ${barrier.slice(0, 90)} | frame ${picked}`,
  );
  await pp.click('#pes-view-3d');
  const has3d = await pp.waitForSelector('#pes-3d canvas', { timeout: 15000 }).then(() => true).catch(() => false);
  await pp.click('#pes-view-map');
  await pp.click('#pes-points tr[data-kind="saddle"] button[data-action="input"]');
  await pp.waitForFunction(() => /-ts1\.gjf$/.test(window.clausto.getState().fileName), null, { timeout: 5000 }).catch(() => {});
  const ts = await pp.evaluate(() => {
    const s = window.clausto.getState();
    return `${s.fileName} | ${s.mol.job.route} | ${s.mol.atoms.length} atoms, multiplicity ${s.mol.job.multiplicity}`;
  });
  check("the 3D landscape draws, and the saddle point becomes a TS search with the scan's method", has3d && /opt=\(ts,calcfc,noeigentest\) freq hf\/sto-3g/i.test(ts) && /3 atoms, multiplicity 2/.test(ts), `3D ${has3d} | ${ts}`);
  check('energy surface: no page errors', pErrors.length === 0, pErrors.join(' | '));
  await pp.close();
}
// the tutorials: a window with one card per feature and a few seconds of it; a card plays that lesson alone
{
  const tp = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const tErrors = [];
  tp.on('pageerror', (e) => tErrors.push(e.message));
  await tp.goto(`http://localhost:${port}/`);
  await tp.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
  await tp.locator('[data-tour="tutorial-button"]').click();
  await tp.waitForSelector('.tutorials .lesson-card');
  const gallery = await tp.evaluate(() => ({
    cards: document.querySelectorAll('.lesson-card').length,
    videos: document.querySelectorAll('.lesson-card video').length,
    sections: document.querySelectorAll('.tutorials-body section').length,
  }));
  // the first clip loads (its first frame and length), and none fell back to the placeholder
  const clipOk = await tp
    .waitForFunction(() => { const v = document.querySelector('.lesson-card video'); return v && v.readyState >= 1 && v.duration >= 2 && v.duration <= 6; }, null, { timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  const clipLength = await tp.evaluate(() => document.querySelector('.lesson-card video')?.duration ?? 0);
  const placeholders = await tp.locator('.lesson-clip-none').count();
  await tp.fill('#tutorials-search', 'hydrogen');
  const found = await tp.$$eval('.lesson-card', (els) => els.map((e) => e.dataset.lesson));
  await tp.fill('#tutorials-search', '');
  check(
    'tutorials: the button opens a window of short lessons, each with a clip of the app doing it, and a search',
    gallery.cards >= 40 && gallery.videos === gallery.cards && gallery.sections >= 12 && clipOk && placeholders === 0 && found.includes('protein-hbonds') && found.length < gallery.cards,
    `${gallery.cards} lessons in ${gallery.sections} sections, ${gallery.videos} clips, first ${clipLength.toFixed(1)} s, ${placeholders} placeholders · "hydrogen" finds ${found.join(', ')}`,
  );
  // a card plays its lesson: the first step lights up the + for an empty tab, and Do it for me builds benzene
  await tp.click('.lesson-card[data-lesson="build-benzene"]');
  await tp.waitForSelector('#tour-card[data-lesson="build-benzene"]');
  const title = () => tp.locator('#tour-title').textContent();
  const galleryClosed = (await tp.locator('.tutorials').count()) === 0;
  const head = await tp.locator('.tour-chapter').innerText();
  const emptyStep = await title();
  // the spot follows its target frame by frame and glides there, so on a slow machine it can take a moment to arrive
  const spotOnPlus = await tp
    .waitForFunction(() => {
      const s = document.querySelector('.tour-spot')?.getBoundingClientRect();
      const t = document.querySelector('button[aria-label="New tab"]')?.getBoundingClientRect();
      return !!s && !!t && s.left <= t.left && s.right >= t.right && s.top <= t.top && s.bottom >= t.bottom;
    }, null, { timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  const titles = [];
  for (let k = 0; k < 4; k++) {
    const before = await title();
    await tp.click('#tour-doit');
    await tp.waitForFunction((t) => document.querySelector('#tour-title')?.textContent !== t, before, { timeout: 8000 }).catch(() => {});
    titles.push(await title());
  }
  const built = await tp.evaluate(() => { const s = window.clausto.getState(); return `${s.tabs.length} tabs, ${s.mol.atoms.filter((a) => a.element === 'C').length} C ${s.mol.atoms.filter((a) => a.element === 'H').length} H`; });
  // picking benzene for you goes through the builder the way a user would, so the builder closes and the view is free
  const builderOpen = await tp.evaluate(() => [...document.querySelectorAll('[aria-label="Builder: elements, geometries and fragments"]')].some((e) => e.getBoundingClientRect().width > 0));
  check(
    'tutorials: a card plays just its lesson, lighting up the + for an empty tab, and Do it for me builds benzene step by step',
    galleryClosed && /^Build a molecule · 1 of 6$/i.test(head.trim()) && emptyStep === 'Start with an empty sheet' && spotOnPlus && titles.join('|') === 'Open the builder|Pick the benzene ring|Put it in the view|Look at it from every side' && built === '2 tabs, 6 C 6 H' && !builderOpen,
    `${head.trim()}: ${emptyStep}, spot on + ${spotOnPlus}, ${titles.join(' → ')}, ${built}, builder ${builderOpen ? 'still open' : 'closed'}`,
  );
  // the last step offers the next tutorial; the grid button brings the window back, with a tick on the lesson gone through
  await tp.click('#tour-next');
  const lastLabel = (await tp.locator('#tour-next').innerText()).trim();
  const nextLesson = (await tp.locator('#tour-next-lesson').innerText().catch(() => '')).trim();
  await tp.click('#tour-next-lesson');
  await tp.waitForSelector('#tour-card[data-lesson="build-panel"]', { timeout: 5000 }).catch(() => {});
  const nowLesson = await tp.evaluate(() => document.querySelector('#tour-card')?.dataset.lesson ?? '');
  await tp.click('#tour-all');
  await tp.waitForSelector('.tutorials .lesson-card');
  const ticked = await tp.$$eval('.lesson-card:has(.lesson-done)', (els) => els.map((e) => e.dataset.lesson));
  // a lesson about results opens its sample and plays from there
  await tp.click('.lesson-card[data-lesson="anim-opt"]');
  await tp.waitForFunction(() => document.querySelector('#tour-title')?.textContent === 'Animate an optimization');
  await tp.waitForFunction(() => window.clausto.getState().fileName === 'n-methylaniline-opt-freq.log', null, { timeout: 15000 }).catch(() => {});
  await tp.waitForSelector('#tour-doit:not([disabled])', { timeout: 15000 }).catch(() => {});
  await tp.click('#tour-doit');
  await tp.waitForFunction(() => document.querySelector('#tour-title')?.textContent !== 'Animate an optimization', null, { timeout: 8000 }).catch(() => {});
  const animTitle = await title();
  const panelTab = await tp.evaluate(() => `${document.querySelector('[data-tour="side-panel"] [role="tab"][aria-selected="true"]')?.textContent?.trim()} ${document.querySelector('#anim-source')?.value}`);
  await tp.click('#tour-close');
  const closed = (await tp.locator('#tour-card').count()) === 0;
  await tp.locator('[data-tour="tutorial-button"]').click();
  const reopened = await tp.waitForSelector('.tutorials .lesson-card', { timeout: 5000 }).then(() => true).catch(() => false);
  // a lesson about a window: closing the window offers to show it again
  await tp.click('.lesson-card[data-lesson="orca"]');
  await tp.waitForSelector('#orca-body', { timeout: 10000 }).catch(() => {});
  await tp.keyboard.press('Escape');
  const offered = await tp.waitForSelector('#tour-show', { timeout: 3000 }).then(() => true).catch(() => false);
  if (offered) await tp.click('#tour-show');
  const shownAgain = await tp.waitForSelector('#orca-body', { timeout: 5000 }).then(() => true).catch(() => false);
  await tp.click('#tour-close');
  check(
    'tutorials: the last step offers the next tutorial, the window ticks the lesson gone through, a results lesson opens its sample and plays, and a closed window can be shown again',
    lastLabel === 'Finish' && /The Build panel/.test(nextLesson) && nowLesson === 'build-panel' && ticked.join(',') === 'build-benzene' && animTitle !== 'Animate an optimization' && /Animate optimisation$/.test(panelTab) && closed && reopened && offered && shownAgain && tErrors.length === 0,
    `${lastLabel} + ${nextLesson} → ${nowLesson} | ticked ${ticked.join(',')} | ${animTitle} on ${panelTab} | closed ${closed}, window again ${reopened} | ORCA window closed: Show it again ${offered}, back ${shownAgain} | ${tErrors.join(' ')}`,
  );
  await tp.close();
}
// a phone gets the phone layout by the device itself: upright, on its side, and not a tablet; Settings can override it
{
  const look = async (dev) => {
    const ctx = await browser.newContext(dev);
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', (e) => errs.push(e.message));
    await pg.goto(`http://localhost:${port}/`);
    await pg.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
    await pg.waitForTimeout(300);
    const at = () =>
      pg.evaluate(() => {
        const box = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && r.width > 0 ? { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } : null; };
        return { phone: document.documentElement.hasAttribute('data-phone'), wide: document.documentElement.scrollWidth - innerWidth, W: innerWidth, side: !!box('aside[data-tour="side-panel"]'), panels: box('button[aria-label="Panels"]'), rail: box('nav[aria-label="Tools"]'), stage: box('.stage') };
      });
    return { ctx, pg, errs, at };
  };
  const up = await look(devices['iPhone 13']);
  const u = await up.at();
  // the panel opens from the bottom
  await up.pg.locator('button[aria-label="Panels"]').tap();
  const drawer = await up.pg.waitForSelector('[role="dialog"] [role="tab"]', { timeout: 5000 }).then(() => true).catch(() => false);
  check(
    'phone: an upright phone gets the phone layout with nothing sticking out sideways, and the panel opens from the bottom',
    u.phone && u.wide <= 0 && !u.side && !!u.panels && u.panels.x + u.panels.w <= u.W && u.stage?.w === u.W && drawer && up.errs.length === 0,
    JSON.stringify(u) + ` · drawer ${drawer} ${up.errs.join(' ')}`,
  );
  // Settings › Layout › Computer turns the phone layout off (this phone is narrow, so the width rules keep it phone-like), Automatic brings it back
  await up.pg.keyboard.press('Escape');
  await up.pg.waitForTimeout(300);
  await up.pg.locator('#settings-button').tap();
  await up.pg.locator('#layout-choice [aria-label="Computer layout"]').tap();
  const off = await up.pg.evaluate(() => document.documentElement.hasAttribute('data-phone'));
  await up.pg.locator('#layout-choice [aria-label="Automatic layout"]').tap();
  const on = await up.pg.evaluate(() => document.documentElement.hasAttribute('data-phone'));
  await up.ctx.close();
  const side = await look(devices['iPhone 13 landscape']);
  const l = await side.at();
  await side.ctx.close();
  const tab = await look(devices['iPad Pro 11']);
  const t = await tab.at();
  await tab.ctx.close();
  check(
    'phone: on its side it keeps the phone layout (tools down the left, no side panel), a tablet keeps the computer one, and Settings can turn it off',
    l.phone && l.wide <= 0 && !l.side && !!l.panels && l.rail && l.rail.h > l.rail.w && l.stage && l.stage.h > 240 && !t.phone && t.side && !off && on,
    `side: ${JSON.stringify(l)} · tablet: ${JSON.stringify(t)} · Computer ${off ? 'still phone' : 'off'}, Automatic ${on ? 'phone again' : 'off'}`,
  );
}
// A synthesis route (as Claude would show one), from the search bar's example: the scheme, its two views, the .zip
{
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+f');
  await page.fill('[cmdk-input]', 'example synthesis route');
  await page.locator('.palette [cmdk-item]', { hasText: 'Show an example synthesis route' }).first().click();
  await page.locator('#retro-scheme .retro-svg > svg').waitFor({ timeout: 20000 });
  const forward = await page.evaluate(() => {
    const svg = document.querySelector('#retro-scheme .retro-svg > svg');
    return { numbers: [...svg.querySelectorAll('text[font-weight="bold"]')].map((t) => t.textContent).filter((t) => /^\d+$/.test(t)), arrows: svg.querySelectorAll('path[fill="#000"]').length, caption: /Synthesis of lidocaine \(6\)/.test(svg.textContent) };
  });
  await page.locator('#retro-view').getByText('Retrosynthesis', { exact: true }).click();
  await page.waitForFunction(() => /Retrosynthetic analysis of lidocaine/.test(document.querySelector('#retro-scheme svg')?.textContent ?? ''), null, { timeout: 10000 });
  const open = await page.locator('#retro-scheme .retro-svg > svg path[stroke-linejoin="miter"]').count();
  await page.waitForFunction(() => /structures/.test(document.querySelector('#retro-what')?.textContent ?? ''), null, { timeout: 30000 });
  const what = await page.locator('#retro-what').innerText();
  const [zip] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#retro-save')]);
  check(
    'synthesis route: numbered scheme with reagents on the arrows, the retrosynthetic view with open arrows, files written and saved as one .zip',
    forward.numbers.join() === '1,2,3,4,5,6' && forward.arrows === 3 && forward.caption && open === 3 && /9 structures/.test(what) && /the two ends of 2 steps for a transition-state search/.test(what) && zip.suggestedFilename() === 'lidocaine-route.zip',
    `${JSON.stringify(forward)} · ${open} open arrows · ${what.replace(/\s+/g, ' ').slice(0, 160)} · ${zip.suggestedFilename()}`,
  );
  if (outDir) await page.screenshot({ path: join(outDir, 'retrosynthesis.png') });
  await page.keyboard.press('Escape');
  await page.locator('#retro-window').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
}
// Retrosynthesis from the File menu, for whatever is open: the target's SMILES, the questions answered here, and a new
// chat in the Claude app with the request written in
{
  await page.evaluate(() => {
    window.__claudeLinks = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith('claude:')) return void window.__claudeLinks.push(this.href);
      return click.call(this);
    };
  });
  await page.locator('[data-tour="file-menu"]').click();
  await page.click('#file-retro');
  await page.locator('#retro-start-smiles').waitFor({ timeout: 60000 });
  const target = await page.locator('#retro-start-smiles').innerText();
  await page.fill('#retro-start-name', 'my target');
  await page.click('#retro-start-ask');
  await page.locator('#retro-start-steps').waitFor();
  const link = await page.evaluate(() => decodeURIComponent((window.__claudeLinks[0] ?? '').split('q=')[1] ?? ''));
  const on = await page.evaluate(() => localStorage.getItem('clausto.claude.v1'));
  check(
    'File › Retrosynthesis: the open molecule as the target, and a new Claude chat with the request and the answers written in',
    target.length > 2 && !target.includes('.') && link.includes(`my target, SMILES ${target}`) && /don't ask again/.test(link) && on === 'on',
    `${target} | ${link.slice(0, 120)} | claude ${on}`,
  );
  await page.click('#retro-start-close');
  // the connector is not running here: turn the link off again
  await page.getByRole('button', { name: 'Claude', exact: true }).click();
  await page.getByRole('switch', { name: 'Let Claude use Clausto' }).click();
  await page.keyboard.press('Escape');
}
// The website has no connector: the request (coordinates included) goes to a claude.ai chat, and the answer is pasted back
{
  const web = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  web.on('pageerror', (e) => errors.push(`website: ${e.message}`));
  await web.addInitScript(() => {
    window.__opened = [];
    window.open = (url) => (window.__opened.push(String(url)), null);
  });
  await web.goto(`http://localhost:${port}/?website`);
  await web.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
  const claudeButton = await web.getByRole('button', { name: 'Claude', exact: true }).count();
  await web.click('#top-retro');
  await web.locator('#retro-start-smiles').waitFor({ timeout: 60000 });
  await web.click('#retro-start-ask');
  await web.locator('#retro-start-reply').waitFor();
  const opened = await web.evaluate(() => window.__opened[0] ?? '');
  const request = await web.locator('#retro-start-prompt').textContent();
  await web.fill('#retro-start-reply', 'Nothing useful here');
  await web.click('#retro-start-show');
  const err = await web.locator('#retro-start-reply-error').innerText();
  const route = {
    target: { smiles: 'CC(=O)Oc1ccccc1C(=O)O', name: 'aspirin' },
    steps: [{ reactants: [{ smiles: 'Oc1ccccc1C(=O)O', name: 'salicylic acid' }, { smiles: 'CC(=O)OC(C)=O', name: 'acetic anhydride' }], products: [{ smiles: 'CC(=O)Oc1ccccc1C(=O)O' }, { smiles: 'CC(=O)O' }], reagents: 'H2SO4 (cat.)', conditions: '85 °C', literature: { found: false, note: 'test' } }],
  };
  await web.fill('#retro-start-reply', `Here is the route.\n\n\`\`\`json\n${JSON.stringify(route, null, 2)}\n\`\`\`\nStep 1 is a Fischer-type acetylation.`);
  await web.click('#retro-start-show');
  await web.locator('#retro-scheme .retro-svg > svg').waitFor({ timeout: 30000 });
  const title = await web.locator('#retro-window [role="heading"], #retro-window h2').first().innerText();
  const lit = await web.locator('#retro-literature').innerText();
  const dagger = await web.evaluate(() => /†No literature precedent found for step 1/.test(document.querySelector('#retro-scheme svg')?.textContent ?? ''));
  check(
    'website: no Claude connector button; Retrosynthesis opens claude.ai with the structure, its coordinates and the answer format, and the pasted answer becomes the route',
    claudeButton === 0 && opened.startsWith('https://claude.ai/new?q=') && /SMILES/.test(request) && /\.xyz/.test(request) && /```json/.test(request) && /No route found/.test(err) && /aspirin/.test(title) && /Check the literature/.test(request) && /no literature precedent found/.test(lit) && dagger,
    `button ${claudeButton} | ${opened.slice(0, 40)} | ${err.slice(0, 40)} | ${title} | ${lit} | dagger ${dagger}`,
  );
  if (outDir) await web.screenshot({ path: join(outDir, 'retrosynthesis-website.png') });
  await web.close();
}
{
  // the 2D drawing side: a drawing tab from the + menu, a ring, the SVG export, and building it in 3D
  const dp = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  dp.on('pageerror', (e) => errors.push(`2D: ${e.message}`));
  await dp.goto(`http://localhost:${port}/`);
  await dp.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
  await dp.getByRole('button', { name: 'New tab' }).click();
  await dp.locator('#new-tab-2d').click();
  await dp.waitForSelector('[data-tour="draw-canvas"]');
  await dp.click('#draw-tool-ring');
  const c = await dp.locator('[data-tour="draw-canvas"]').boundingBox();
  await dp.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
  await dp.waitForFunction(() => window.claustoDraw.getState().doc.atoms.length === 6);
  const formula = await dp.evaluate(() => document.querySelector('[data-formula]')?.textContent ?? '');
  const tab = await dp.evaluate(() => { const s = window.clausto.getState(); return { drawing: s.drawing != null, name: s.fileName }; });
  check('2D: the + menu opens a drawing tab and the ring tool draws benzene', tab.drawing && /\.c2d$/.test(tab.name) && /C6H6|C₆H₆/.test(formula), `${JSON.stringify(tab)} ${formula}`);
  await dp.click('#draw-export');
  const [svgDl] = await Promise.all([dp.waitForEvent('download'), dp.click('#draw-export-svg')]);
  const svg = readFileSync(await svgDl.path(), 'utf8');
  check('2D: exports the drawing as an SVG sized in points', /\.svg$/.test(svgDl.suggestedFilename()) && /<svg[^>]*width="[\d.]+pt"/.test(svg) && (svg.match(/<line|<path/g) ?? []).length >= 6, `${svgDl.suggestedFilename()} ${svg.slice(0, 120)}`);
  // a new reaction arrow asks for what goes over and under it; the picks go where they belong
  await dp.click('#draw-tool-arrow');
  await dp.mouse.click(c.x + c.width / 2 + 120, c.y + c.height / 2);
  await dp.waitForSelector('#draw-arrow-editor', { timeout: 3000 }).catch(() => {});
  await dp.keyboard.type('NaBH4');
  await dp.locator('#draw-arrow-editor [data-chip="MeOH"]').click();
  await dp.locator('#draw-arrow-editor [data-chip="0 °C"]').click();
  await dp.click('#draw-arrow-editor-ok');
  const arrowText = await dp.evaluate(() => window.claustoDraw.getState().doc.arrows.map((a) => `${a.above}|${a.below}`).join(';'));
  check('2D: a new arrow opens its reagents and conditions box; picks go over or under it', arrowText === 'NaBH4|MeOH, 0 °C', arrowText);
  await dp.click('#draw-tool-select');
  await dp.click('#draw-clean');
  await dp.waitForFunction(() => /Tidied the page/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  const swept = await dp.evaluate(() => { const a = window.claustoDraw.getState().doc.arrows[0]; return { flat: Math.abs(a.y1 - a.y2) < 1e-9, len: Math.abs(a.x2 - a.x1) }; });
  check('2D: the broom tidies the page (arrow level and long enough for its text)', swept.flat && swept.len >= 2.6, JSON.stringify(swept));
  // the reaction table of the step: masses from the scale and the equivalents
  await dp.click('#draw-rx-button');
  await dp.waitForSelector('#rx-table', { timeout: 5000 });
  await dp.fill('#rx-mmol', '2');
  await dp.press('#rx-mmol', 'Enter');
  await dp.waitForTimeout(300);
  const rx = await dp.evaluate(() =>
    [...document.querySelectorAll('#rx-grid tbody tr')].map((r) => ({
      role: r.dataset.role,
      cells: [...r.cells].slice(0, 6).map((c) => (c.querySelector('select,input') ? (c.querySelector('select,input').value ?? '') : c.textContent.trim())),
    })),
  );
  check(
    '2D: the reaction table works out the masses of the step from its reagents',
    rx.length === 3 && rx.map((r) => r.role).join() === 'reactant,reagent,solvent' && /^78\.11/.test(rx[0].cells[2]) && rx[0].cells[4] === '2.00' && /^156/.test(rx[0].cells[5]) && /^75\.[67]/.test(rx[1].cells[5]),
    JSON.stringify(rx),
  );
  await dp.click('#rx-done');
  await dp.waitForSelector('#rx-table', { state: 'detached', timeout: 5000 }).catch(() => {});
  // (R)/(S) labels, and the red box on an atom with a bond too many
  const stereo = await dp.evaluate(async () => {
    const s = window.claustoDraw.getState();
    const d = structuredClone(s.doc);
    const c0 = d.atoms[0];
    for (let k = 0; k < 3; k++) {
      d.atoms.push({ id: 90001 + k, x: c0.x + 1 + k * 0.1, y: c0.y + 0.4 + k * 0.6, el: 'C' });
      d.bonds.push({ id: 90010 + k, a: c0.id, b: 90001 + k, order: 1, style: 'plain' });
    }
    s.commit(d);
    return new Promise((r) => setTimeout(() => r(document.querySelectorAll('[data-valence]').length), 400));
  });
  check('2D: an atom with more bonds than it can make gets a red box', stereo === 1, String(stereo));
  await dp.evaluate(() => window.claustoDraw.getState().undo());
  await dp.evaluate(() => window.dispatchEvent(new Event('clausto:draw-stereo')));
  await dp.waitForFunction(() => window.claustoDraw.getState().doc.style.stereoLabels === true, null, { timeout: 10000 }).catch(() => {});
  const labels = await dp.evaluate(() => ({ on: window.claustoDraw.getState().doc.style.stereoLabels === true, n: document.querySelectorAll('[data-valence]').length }));
  check('2D: the (R)/(S) labels can be switched on and the red box goes with the undo', labels.on && labels.n === 0, JSON.stringify(labels));
  await dp.evaluate(() => window.dispatchEvent(new Event('clausto:draw-stereo')));
  await dp.click('#draw-3d-view');
  const pane3d = await dp.waitForSelector('#draw-3d-pane canvas', { timeout: 20000 }).then(() => true).catch(() => false);
  check('2D: the 3D view shows the drawing in 3D beside the paper', pane3d);
  await dp.click('#draw-3d-view');
  await dp.click('#draw-animate-button');
  await dp.waitForSelector('#draw-animate-canvas');
  await dp.waitForTimeout(600);
  const anim = await dp.evaluate(() => ({ w: document.querySelector('#draw-animate-canvas').width, steps: document.querySelector('#draw-animate')?.textContent.match(/(\d+) steps?/)?.[1] }));
  check('2D: Animate builds the scheme up step by step', anim.w > 100 && Number(anim.steps) === 2, JSON.stringify(anim));
  await dp.keyboard.press('Escape');
  await dp.waitForSelector('#draw-animate', { state: 'detached', timeout: 5000 }).catch(() => {});
  await dp.click('#draw-to-3d');
  await dp.waitForFunction(() => { const s = window.clausto.getState(); return s.drawing == null && s.mol.atoms.length === 12; }, null, { timeout: 30000 }).catch(() => {});
  const built = await dp.evaluate(() => { const s = window.clausto.getState(); return { drawing: s.drawing != null, n: s.mol.atoms.length, tabs: s.tabs.filter((t) => t.drawing).length }; });
  check('2D: To 3D builds the drawing as a 3D molecule in a new tab, the drawing kept', !built.drawing && built.n === 12 && built.tabs === 1, JSON.stringify(built));
  await dp.locator('[data-tour="view-menu"]').click();
  await dp.locator('#view-flat-2d').click();
  const flat = await dp.waitForSelector('#flat-2d-pane svg', { timeout: 20000 }).then(() => true).catch(() => false);
  check('2D: View shows the 2D structure beside the 3D molecule', flat);
  await dp.locator('#flat-2d-close').click();
  await dp.locator('[data-tour="tutorial-button"]').click();
  await dp.waitForSelector('#tutorials-list');
  const on3d = await dp.locator('.lesson-card[data-lesson="draw-start"]').isVisible();
  await dp.locator('#tutorials-page-2d').click();
  const on2d = await dp.locator('.lesson-card[data-lesson="draw-start"]').isVisible();
  check('2D: the Tutorials window has a page of its own for the 2D drawings', !on3d && on2d, `on 3D page ${on3d}, on 2D page ${on2d}`);
  await dp.close();
}
// Embed mode for iframes
const embedPage = await browser.newPage();
await embedPage.goto(`http://localhost:${port}/?embed&sample=caffeine&style=tube&spin&bg=ffffff`);
await embedPage.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
const emb = await embedPage.evaluate(() => ({ n: window.clausto.getState().mol.atoms.length, style: window.clausto.getState().style, side: !!document.querySelector('.side'), open: document.querySelector('.embed-open')?.getAttribute('href') }));
check('?embed shows a compact viewer with the chosen sample and style', emb.n === 24 && emb.style === 'tube' && !emb.side && /\?sample=caffeine&style=tube$/.test(emb.open), JSON.stringify(emb));
await embedPage.close();
// Desktop app (Tauri): a fake bridge stands in for the native side
const desk = await browser.newPage({ viewport: { width: 1000, height: 700 } });
// the fake bridge runs the real ClaustoAPI package for run_script, the way the Rust side does
const { execFileSync: execPy } = await import('node:child_process');
const { mkdtempSync: mkd2, copyFileSync, readdirSync } = await import('node:fs');
const { tmpdir: tmp2 } = await import('node:os');
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const deskDir = join(mkd2(join(tmp2(), 'clausto-desk-')), 'runs');
(await import('node:fs')).mkdirSync(deskDir);
copyFileSync(join(repoRoot, 'packages', 'io', 'fixtures', 'water-opt-freq.log'), join(deskDir, 'water.log'));
const readDesk = () => ({ dir: deskDir, name: 'runs', files: readdirSync(deskDir).filter((f) => /\.(log|gjf|xyz)$/.test(f)).map((f) => ({ path: f, text: readFileSync(join(deskDir, f), 'utf8') })) });
await desk.exposeFunction('__deskNative', (cmd, script) => {
  if (cmd === 'folder') return readDesk();
  if (cmd === 'templates') return readdirSync(join(repoRoot, 'python', 'clausto_api', 'templates')).filter((f) => f.endsWith('.py') && !f.startsWith('_')).map((f) => f.replace(/\.py$/, ''));
  try {
    const stdout = execPy('python3', ['-m', 'clausto_api', 'run', script, deskDir], { env: { ...process.env, PYTHONPATH: join(repoRoot, 'python') }, encoding: 'utf8' });
    return { ok: true, stdout, stderr: '' };
  } catch (e) {
    return { ok: false, stdout: e.stdout ?? '', stderr: e.stderr ?? String(e) };
  }
});
await desk.addInitScript(() => {
  const calls = [];
  const listeners = {};
  window.__deskCalls = calls;
  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args) => {
        calls.push({ cmd, name: args?.name, size: args?.data?.length, title: args?.title, unsaved: args?.unsaved, path: args?.path });
        if (cmd === 'take_opened_files') return calls.filter((c) => c.cmd === cmd).length === 1 ? [{ name: 'opened.xyz', text: '3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n' }] : [];
        if (cmd === 'save_file') return `/home/me/Downloads/${args.name}`;
        if (cmd === 'open_folder' || cmd === 'reread_folder') return window.__deskNative('folder');
        if (cmd === 'python_info') return { version: 'Python 3 (test)', templates: await window.__deskNative('templates') };
        if (cmd === 'run_script') return window.__deskNative('run', args.script);
        if (cmd === 'set_document' || cmd === 'show_in_folder') return null;
        throw new Error(`unknown ${cmd}`);
      },
    },
    event: { listen: async (e, fn) => ((listeners[e] = fn), () => {}) },
  };
});
await desk.goto(`http://localhost:${port}/`);
await desk.waitForFunction(() => window.clausto?.getState().fileName === 'opened.xyz');
check('desktop: opens the file the app was started with', (await desk.evaluate(() => window.clausto.getState().mol.atoms.length)) === 3);
await desk.evaluate(() => window.clausto.getState().setJob({ title: 'edited' }));
await desk.waitForFunction(() => window.__deskCalls.some((c) => c.cmd === 'set_document' && c.unsaved));
const docCalls = await desk.evaluate(() => window.__deskCalls.filter((c) => c.cmd === 'set_document').map((c) => `${c.title}|${c.unsaved}`));
check('desktop: tells the window its title and when there are unsaved edits', docCalls.includes('opened.xyz – Clausto|false') && docCalls.at(-1) === '• opened.xyz – Clausto|true', docCalls.join(', '));
await saveAs(desk, 'xyz');
await desk.waitForFunction(() => window.__deskCalls.some((c) => c.cmd === 'save_file'));
const deskSave = await desk.evaluate(() => ({ call: window.__deskCalls.find((c) => c.cmd === 'save_file'), msg: document.querySelector('.status')?.textContent ?? '', sw: navigator.serviceWorker?.controller ? 'yes' : 'no', install: !!document.querySelector('button[title*="Install"]') }));
check('desktop: saves straight to Downloads, no service worker or install button', deskSave.call.name === 'opened.xyz' && deskSave.call.size > 20 && deskSave.msg.includes('Saved to /home/me/Downloads/opened.xyz') && !deskSave.install, JSON.stringify(deskSave));
await desk.getByRole('button', { name: 'Show in folder' }).click();
await desk.waitForFunction(() => window.__deskCalls.some((c) => c.cmd === 'show_in_folder'));
const shown = await desk.evaluate(() => window.__deskCalls.find((c) => c.cmd === 'show_in_folder').path);
check('desktop: the save toast shows the file in its folder', shown === '/home/me/Downloads/opened.xyz', shown);
await desk.getByRole('button', { name: 'Open folder' }).first().click();
await desk.waitForSelector('#run-script:not([disabled])');
const scripts = await desk.$$eval('#script-choice option', (o) => o.map((x) => x.value));
await desk.selectOption('#script-choice', 'bond_lengths');
await desk.click('#run-script');
await desk.waitForSelector('.script-output', { timeout: 30000 });
const runOut = await desk.textContent('.script-output');
const reports = readdirSync(deskDir).filter((f) => f.startsWith('bond_lengths-report'));
check('desktop: runs a ClaustoAPI script on the open folder and saves its report there', scripts.includes('energies') && scripts.includes('__custom') && /1 rows/.test(runOut) && reports.length === 1, `${scripts.join(' ')} | ${runOut.slice(-80)} | ${reports}`);
await desk.close();
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
server.close();
process.exit(failures ? 1 : 0);
