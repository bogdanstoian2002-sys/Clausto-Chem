// Records the clip of each tutorial lesson from the app itself: the lesson is started from the Tutorials window and
// played the way a user would (a pointer moves to what the lesson lights up and presses "Do it for me"), and the
// screen is captured. Waiting (a sample loading, a search running) is cut out, and the clip is sped up to at most
// about five seconds. It also reports any lesson that does not start on its own (a step whose part of the screen is
// missing, a task that never finishes).
//
// Usage (after `pnpm build`): node apps/web/e2e/record-tutorials.mjs [lesson-id ...]
// Writes apps/web/public/tutorials/<id>.mp4 (needs ffmpeg with libx264).
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const out = join(here, '..', 'public', 'tutorials');
mkdirSync(out, { recursive: true });
// the clip is sped up to fit MAX_SECONDS, then its last frame is held for HOLD seconds
const MAX_SECONDS = 4.4;
const HOLD = 0.6;
const MAX_SPEED = 3;

// the lessons and which of their steps have "Do it for me", read from the sources
const tutorial = join(here, '..', 'src', 'tutorial');
const lessonsText = readFileSync(join(tutorial, 'lessons.ts'), 'utf8');
const lessons = [...lessonsText.matchAll(/id: '([^']+)',[\s\S]*?steps: \[([^\]]*)\](?:[^}]*?clip: \[([^\]]*)\])?/g)].map((m) => ({
  id: m[1],
  steps: [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]),
  clip: m[3] ? [...m[3].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null,
}));
const stepsText = readFileSync(join(tutorial, 'steps.ts'), 'utf8');
const stepBodies = new Map(stepsText.split(/\n  \{\n {4}id: '/).slice(1).map((b) => [b.slice(0, b.indexOf("'")), b.split(/\n  \},?\n/)[0]]));
const hasDoIt = new Set([...stepBodies].filter(([, b]) => /\n {4}doIt:/.test(b)).map(([id]) => id));
const hasEnter = new Set([...stepBodies].filter(([, b]) => /\n {4}enter:/.test(b)).map(([id]) => id));
const targetOf = new Map([...stepBodies].map(([id, b]) => [id, (b.match(/\n {4}target: '([^']*)'/) ?? [])[1] ?? '']));
const wanted = process.argv.slice(2);
const todo = wanted.length ? lessons.filter((l) => wanted.includes(l.id)) : lessons;

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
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

// a pointer that glides to what is pressed, and a ring when it presses
const CSS = `
#tour-card { opacity: 0 !important; pointer-events: none !important; }
.tour-spot { box-shadow: 0 0 0 9999px rgba(0,0,0,.2) !important; }
#rec-cursor { position: fixed; left: 640px; top: 420px; z-index: 2147483647; width: 26px; height: 26px; pointer-events: none; transition: left .45s cubic-bezier(.3,.7,.3,1), top .45s cubic-bezier(.3,.7,.3,1); filter: drop-shadow(0 2px 3px rgba(0,0,0,.5)); }
#rec-ring { position: fixed; z-index: 2147483646; width: 34px; height: 34px; margin: -17px 0 0 -17px; border-radius: 50%; border: 3px solid #f59e0b; pointer-events: none; opacity: 0; }
#rec-ring.on { animation: rec-ring .45s ease-out; }
@keyframes rec-ring { from { opacity: 1; transform: scale(.4); } to { opacity: 0; transform: scale(1.6); } }
`;
const CURSOR = `<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2 L4 20 L9 15.5 L12.5 22.5 L15.5 21 L12 14 L19 14 Z" fill="white" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/></svg>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;

/** Move the real mouse and the drawn pointer along path(k), k from 0 to 1 over ms. */
async function glide(page, ms, path) {
  const t0 = Date.now();
  for (;;) {
    const k = Math.min(1, (Date.now() - t0) / ms);
    const { x, y } = path(k);
    await page.mouse.move(x, y);
    await page.evaluate(({ x, y }) => {
      const c = document.getElementById('rec-cursor');
      c.style.transition = 'none';
      c.style.left = `${x - 4}px`;
      c.style.top = `${y - 2}px`;
    }, { x, y });
    if (k >= 1) return;
    await sleep(15);
  }
}

/** Moving the drawn pointer, and pressing or dragging with the real mouse under it. */
function pointer(page) {
  const ui = {
    async to(x, y, ms = 550) {
      await page.evaluate(({ x, y }) => {
        const c = document.getElementById('rec-cursor');
        c.style.transition = '';
        c.style.left = `${x - 4}px`;
        c.style.top = `${y - 2}px`;
      }, { x, y });
      await page.mouse.move(x, y);
      await sleep(ms);
    },
    async ring(x, y) {
      await page.evaluate(({ x, y }) => {
        const r = document.getElementById('rec-ring');
        r.style.left = `${x}px`;
        r.style.top = `${y}px`;
        r.classList.remove('on');
        void r.offsetWidth;
        r.classList.add('on');
      }, { x, y });
      await sleep(120);
    },
    /** The box of the first match of a selector that is on screen. */
    box: (sel) =>
      page.evaluate((sel) => {
        for (const el of document.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) return { x: r.left, y: r.top, w: r.width, h: r.height };
        }
        return null;
      }, sel),
    async click(sel, options) {
      const b = await ui.box(sel);
      if (!b) return false;
      const x = b.x + b.w / 2;
      const y = b.y + b.h / 2;
      await ui.to(x, y);
      await ui.ring(x, y);
      await page.mouse.click(x, y, options);
      return true;
    },
    async drag(x0, y0, x1, y1, ms = 800) {
      await ui.to(x0, y0, 450);
      await page.mouse.down();
      // as many moves as fit in ms (each one waits for the page, which is slow while the view redraws)
      await glide(page, ms, (k) => {
        const e = 0.5 - Math.cos(Math.PI * k) / 2;
        return { x: x0 + (x1 - x0) * e, y: y0 + (y1 - y0) * e };
      });
      await page.mouse.up();
    },
    /** Point at the first menu item whose text matches. */
    async item(re) {
      const b = await page.evaluate((src) => {
        const re = new RegExp(src, 'i');
        const el = [...document.querySelectorAll('[role="menuitem"]')].find((e) => re.test(e.textContent?.trim() ?? '') && e.getBoundingClientRect().width > 0);
        const r = el?.getBoundingClientRect();
        return r ? { x: r.left + Math.min(r.width / 2, 90), y: r.top + r.height / 2 } : null;
      }, re.source);
      if (b) await ui.to(b.x, b.y, 800);
      return !!b;
    },
  };
  return ui;
}

const escape = (page) => page.keyboard.press('Escape');
const stageMenu = async (ui, page) => {
  const st = await ui.box('.stage');
  await ui.to(st.x + 130, st.y + 90);
  await ui.ring(st.x + 130, st.y + 90);
  await page.mouse.click(st.x + 130, st.y + 90, { button: 'right' });
  await page.waitForSelector('[aria-label="View menu"]', { timeout: 3000 }).catch(() => {});
  await sleep(300);
};

/**
 * What a step that only explains shows in its clip: the feature used for a moment, the way a user would. A function
 * returns what to undo afterwards (left out of the clip).
 */
const DEMOS = {
  'move-menu': async (ui, page) => {
    await stageMenu(ui, page);
    const g = await ui.box('#view-menu-grip');
    if (g) await ui.drag(g.x + 30, g.y + g.h / 2, g.x + 330, g.y + g.h / 2 + 150, 900);
    await sleep(700);
    return () => escape(page);
  },
  'side-by-side': async (ui, page) => {
    await stageMenu(ui, page);
    await ui.item(/side by side/);
    await sleep(300);
    return () => escape(page);
  },
  'pes-map': async (ui, page) => {
    // the pointer runs across the map reading the energy, then the same surface turns up as a landscape in 3D
    const r = await page.locator('#pes-map-chart').boundingBox();
    if (r) {
      await ui.to(r.x + r.width * 0.25, r.y + r.height * 0.3, 450);
      await glide(page, 1200, (k) => ({ x: r.x + r.width * (0.25 + 0.4 * k), y: r.y + r.height * (0.3 + 0.4 * k) }));
    }
    await ui.click('#pes-view-3d');
    await sleep(1600);
    await ui.click('#pes-view-map');
    await sleep(500);
  },
  'retro-route': async (ui) => {
    await sleep(500);
    await ui.click('#retro-view-retro');
    await sleep(1100);
    await ui.click('#retro-view-synthesis');
    await sleep(600);
  },
  panel: async (ui) => {
    await ui.click('#hide-panel');
    await sleep(800);
    await ui.click('#show-panel');
    await sleep(600);
  },
};
// ---------- the 2D drawing lessons ----------
/** Where a drawing atom is on screen (window.claustoDraw is the drawing store). */
const atomOnScreen = (page, pick = 0) =>
  page.evaluate((pick) => {
    const s = window.claustoDraw.getState();
    const r = document.querySelector('.draw-canvas').getBoundingClientRect();
    const a = s.doc.atoms[pick];
    const L = s.doc.style.bondLength;
    return a ? { x: r.left + s.panX + a.x * L * s.zoom, y: r.top + s.panY + a.y * L * s.zoom, unit: L * s.zoom } : null;
  }, pick);
/** The middle of everything drawn, on screen. */
const drawingMiddle = (page) =>
  page.evaluate(() => {
    const s = window.claustoDraw.getState();
    const r = document.querySelector('.draw-canvas').getBoundingClientRect();
    const L = s.doc.style.bondLength;
    const xs = s.doc.atoms.map((a) => a.x);
    const ys = s.doc.atoms.map((a) => a.y);
    if (!xs.length) return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: 0, h: 0 };
    const k = L * s.zoom;
    return { x: r.left + s.panX + ((Math.min(...xs) + Math.max(...xs)) / 2) * k, y: r.top + s.panY + ((Math.min(...ys) + Math.max(...ys)) / 2) * k, w: (Math.max(...xs) - Math.min(...xs)) * k, h: (Math.max(...ys) - Math.min(...ys)) * k };
  });
/** Press the first thing a Playwright locator finds. */
async function pressLocator(ui, page, locator) {
  const b = await locator.first().boundingBox();
  if (!b) return false;
  await ui.to(b.x + b.width / 2, b.y + b.height / 2);
  await ui.ring(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  return true;
}
Object.assign(DEMOS, {
  'draw-rail': async (ui) => {
    const top = await ui.box('#draw-tool-select');
    const bottom = await ui.box('#draw-tool-erase');
    if (top && bottom) {
      await ui.to(top.x + top.w / 2, top.y + top.h / 2, 450);
      for (const id of ['bond', 'ring', 'atom', 'arrow', 'text']) {
        const b = await ui.box(`#draw-tool-${id}`);
        if (b) await ui.to(b.x + b.w / 2, b.y + b.h / 2, 420);
      }
    }
    await sleep(300);
  },
  'draw-atoms': async (ui, page) => {
    await ui.click('#draw-tool-atom');
    await sleep(300);
    await ui.click('#draw-tool-atom');
    await page.waitForSelector('#draw-atom-picker', { timeout: 3000 }).catch(() => {});
    await sleep(500);
    const n = await page.locator('#draw-atom-picker button', { hasText: /^N$/ }).first().boundingBox();
    if (n) await ui.to(n.x + n.width / 2, n.y + n.height / 2, 600);
    const d = await page.locator('#draw-atom-picker button', { hasText: /^D$/ }).first().boundingBox();
    if (d) await ui.to(d.x + d.width / 2, d.y + d.height / 2, 700);
    await sleep(400);
    return () => escape(page);
  },
  'draw-clean': async (ui, page) => {
    // pull an atom out of place, then the wand puts everything back in order
    await page.evaluate(() => window.claustoDraw.getState().setTool('select'));
    const a = await atomOnScreen(page, 0);
    if (a) await ui.drag(a.x, a.y, a.x + a.unit * 0.7, a.y - a.unit * 0.6, 700);
    await sleep(400);
    await ui.click('#draw-clean');
    await sleep(1200);
  },
  'draw-geometry': async (ui, page) => {
    const f = await ui.box('#draw-bond-length');
    if (!f) return;
    await ui.click('#draw-bond-length');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('1.8', { delay: 90 });
    await page.keyboard.press('Enter');
    await sleep(1200);
  },
  'draw-text': async (ui, page) => {
    await ui.click('#draw-tool-text');
    const r = await ui.box('.draw-canvas');
    // below the structure, clear of it and of the hint at the bottom
    const m = await drawingMiddle(page);
    const x = Math.max(r.x + 40, m.x - 150);
    const y = Math.min(r.y + r.h - 90, m.y + m.h / 2 + 90);
    await ui.to(x, y);
    await ui.ring(x, y);
    await page.mouse.click(x, y);
    await sleep(250);
    await page.keyboard.type('Scheme 1. K_2CO_3, CH_2Cl_2', { delay: 45 });
    await page.keyboard.press('Control+Enter');
    await sleep(900);
  },
  'draw-brackets': async (ui, page) => {
    await ui.click('#draw-tool-shape');
    await page.evaluate(() => window.claustoDraw.getState().setTool('shape', { shape: 'ts' }));
    await sleep(300);
    const m = await drawingMiddle(page);
    await ui.to(m.x, m.y);
    await ui.ring(m.x, m.y);
    await page.mouse.click(m.x, m.y);
    await sleep(1100);
  },
  'draw-arrange': async (ui, page) => {
    const h = await ui.box('[data-handle="rotate"]');
    if (!h) return;
    const m = await drawingMiddle(page);
    const x0 = h.x + h.w / 2;
    const y0 = h.y + h.h / 2;
    const rad = Math.hypot(x0 - m.x, y0 - m.y);
    const a0 = Math.atan2(y0 - m.y, x0 - m.x);
    await ui.to(x0, y0, 450);
    await page.mouse.down();
    await glide(page, 1100, (k) => {
      const a = a0 + (Math.PI / 6) * (0.5 - Math.cos(Math.PI * k) / 2);
      return { x: m.x + rad * Math.cos(a), y: m.y + rad * Math.sin(a) };
    });
    await page.mouse.up();
    await sleep(500);
    await ui.click('#draw-arrange button[aria-label="Flip left to right"]');
    await sleep(900);
  },
  'draw-style': async (ui, page) => {
    await pressLocator(ui, page, page.locator('#draw-style button', { hasText: /^Colour$/ }));
    await sleep(900);
    await pressLocator(ui, page, page.locator('#draw-style button', { hasText: /^ACS 1996$/ }));
    await sleep(500);
    const f = await ui.box('#draw-font');
    if (f) {
      await ui.to(f.x + f.w / 2, f.y + f.h / 2);
      await ui.ring(f.x + f.w / 2, f.y + f.h / 2);
      await page.selectOption('#draw-font', { index: 2 });
      await sleep(900);
    }
  },
  'draw-export': async (ui, page) => {
    await ui.click('#draw-export');
    await page.waitForSelector('[role="menu"]', { timeout: 2000 }).catch(() => {});
    await sleep(300);
    await ui.item(/SVG/);
    await sleep(300);
    await ui.item(/ChemDraw/);
    await sleep(400);
    return () => escape(page);
  },
  'draw-3d': async (ui, page) => {
    await ui.click('#draw-to-3d');
    await page.waitForFunction(() => window.clausto.getState().drawing == null && window.clausto.getState().mol.atoms.length > 0, null, { timeout: 15000 }).catch(() => {});
    await sleep(1500);
  },
  'draw-route': async (ui, page) => {
    const r = await ui.box('.draw-canvas');
    await ui.to(r.x + r.w * 0.2, r.y + r.h * 0.45, 400);
    await glide(page, 1600, (k) => ({ x: r.x + r.w * (0.2 + 0.6 * k), y: r.y + r.h * 0.45 }));
    await sleep(300);
  },
});

/** Steps that point at the File menu: open it and point at the item they are about. */
const MENU_ITEM = { 'save-run': /^Save Gaussian input/, crystal: /^Open file/, trajectory: /^Open file/, zmatrix: /^Open file/ };

/** The generic clip of a step that only explains: open its menu, scroll its list, or run the pointer along its graph. */
async function explore(ui, page, id, at) {
  if (DEMOS[id]) return DEMOS[id](ui, page);
  const target = targetOf.get(id);
  if (target === '[data-tour="file-menu"]') {
    await ui.click(target);
    // a busy page can miss the press: press again if no menu came up
    const opened = await page.waitForSelector('[role="menu"]', { timeout: 1500 }).then(() => true).catch(() => false);
    if (!opened) await page.locator(target).click();
    await sleep(250);
    await ui.item(MENU_ITEM[id] ?? /^Open file/);
    await sleep(400);
    return () => escape(page);
  }
  const kind = await page.evaluate((sel) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0);
    if (!el) return null;
    // something in it (or the dialog around it) that scrolls
    const all = [el, ...el.querySelectorAll('*')];
    let sc = all.find((e) => e.scrollHeight > e.clientHeight + 60 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.clientHeight > 80);
    if (!sc) {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement)
        if (p.scrollHeight > p.clientHeight + 60 && /auto|scroll/.test(getComputedStyle(p).overflowY) && p.closest('[role="dialog"]')) {
          sc = p;
          break;
        }
    }
    if (sc) {
      sc.dataset.recScroll = '';
      const r = sc.getBoundingClientRect();
      return { kind: 'scroll', x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 200) };
    }
    const g = el.querySelector('svg.recharts-surface, canvas, svg');
    const r = (g ?? el).getBoundingClientRect();
    if (g && r.width > 220 && r.height > 80) return { kind: 'graph', x: r.left, y: r.top + r.height * 0.55, w: r.width };
    return null;
  }, target);
  if (kind?.kind === 'scroll') {
    await ui.to(kind.x, kind.y, 450);
    // scroll down smoothly, as a wheel would
    await page.evaluate(
      () =>
        new Promise((done) => {
          const sc = document.querySelector('[data-rec-scroll]');
          const to = Math.min(sc.scrollHeight - sc.clientHeight, 420);
          const t0 = performance.now();
          const step = (t) => {
            const k = Math.min(1, (t - t0) / 1400);
            sc.scrollTop = to * (0.5 - Math.cos(Math.PI * k) / 2);
            if (k < 1) requestAnimationFrame(step);
            else done();
          };
          requestAnimationFrame(step);
        }),
    );
    await sleep(400);
    return;
  }
  if (kind?.kind === 'graph') {
    await ui.to(kind.x + kind.w * 0.15, kind.y, 450);
    await glide(page, 1300, (k) => ({ x: kind.x + kind.w * (0.15 + 0.7 * k), y: kind.y }));
    await sleep(400);
    return;
  }
  await ui.to(at.x, at.y, 600);
  await sleep(700);
}

async function record(browser, lesson) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.clausto?.getState().mol.atoms.length > 0);
  await page.addStyleTag({ content: CSS });
  await page.evaluate((svg) => {
    const c = document.createElement('div');
    c.id = 'rec-cursor';
    c.innerHTML = svg;
    const r = document.createElement('div');
    r.id = 'rec-ring';
    document.body.append(c, r);
  }, CURSOR);
  await page.locator('[data-tour="tutorial-button"]').click();
  // the 2D lessons are on the second page of the window
  const card = page.locator(`.lesson-card[data-lesson="${lesson.id}"]`);
  await page.waitForSelector('#tutorials-list');
  if (!(await card.isVisible())) await page.locator('#tutorials-page-2d').click();
  await card.click();
  await page.waitForSelector('#tour-card');
  await page.waitForFunction(() => !document.querySelector('.tutorials'));

  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', (f) => {
    frames.push({ t: f.metadata.timestamp, data: f.data });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  const cuts = [];
  const report = [];
  /** What the steps that only explain showed (their part of the screen, the menus and windows they opened). */
  const boxes = [];
  const ready = () => page.waitForFunction(() => !/Getting it ready/.test(document.querySelector('#tour-card')?.textContent ?? ''), null, { timeout: 60000 }).catch(() => {});
  const title = () => page.evaluate(() => document.querySelector('#tour-title')?.textContent ?? '');
  const showAll = !lesson.clip && !lesson.steps.some((s) => hasDoIt.has(s));
  const inClip = (s) => (lesson.clip ? lesson.clip.includes(s) : showAll || hasDoIt.has(s));

  // the lesson's setup and first step: cut, the clip starts on a ready screen
  let cutFrom = now();
  let start = null;
  let last = null;
  await ready();
  await sleep(400);
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1280, maxHeight: 800 });
  await sleep(200);
  cuts.push([0, now()]);

  for (let k = 0; k < lesson.steps.length; k++) {
    const id = lesson.steps[k];
    await ready();
    const name = await title();
    const shown = inClip(id);
    // its part of the screen can take a moment (a protein drawing); missing only if it never shows
    const missing = !(await page
      .waitForFunction(() => !/not showing right now/.test(document.querySelector('#tour-card')?.textContent ?? ''), null, { timeout: 5000 })
      .then(() => true)
      .catch(() => false));
    const doit = await page.$('#tour-doit');
    let finished = null;
    let hasTask = false;
    if (!shown) cutFrom = now();
    let undo = null;
    if (shown && start === null) {
      // the clip begins here: whatever came before (opening a tab, a sample loading) is left out
      const ui = pointer(page);
      // a lesson about a window: close it first, so the clip shows it opening
      const reopen = !doit && hasEnter.has(id) && (await page.evaluate((sel) => !!document.querySelector(sel)?.closest('[role="dialog"]'), targetOf.get(id) || '#none'));
      if (reopen) {
        await escape(page);
        await page.waitForSelector('#tour-show', { timeout: 3000 }).catch(() => {});
      }
      await sleep(250);
      start = now();
      if (reopen && (await page.$('#tour-show'))) {
        const t0 = now();
        await page.evaluate(() => document.querySelector('#tour-show')?.click());
        await page.waitForSelector('.tour-spot', { timeout: 10000 }).catch(() => {});
        await ready();
        // waiting for the window is left out
        if (now() - t0 > 0.6) cuts.push([t0 + 0.25, now() - 0.1]);
        await sleep(350);
      }
    }
    if (shown) {
      const ui = pointer(page);
      const spot = await page.evaluate(() => {
        const r = document.querySelector('.tour-spot')?.getBoundingClientRect();
        if (!r) return null;
        // a big target (the whole view, a panel): aim at its upper middle rather than its centre
        const big = r.width * r.height > 300 * 300;
        return { x: r.left + r.width / 2, y: big ? r.top + Math.min(r.height / 2, 160) : r.top + r.height / 2 };
      });
      const at = spot ?? { x: 640, y: 400 };
      if (doit) {
        await ui.to(at.x, at.y, 600);
        await ui.ring(at.x, at.y);
      } else {
        undo = await explore(ui, page, id, at);
        boxes.push(...(await shownBoxes(page)));
      }
    }
    if (doit) {
      const t0 = now();
      await page.evaluate(() => document.querySelector('#tour-doit')?.click());
      hasTask = await page.evaluate(() => !!document.querySelector('.tour-task-text'));
      finished = hasTask
        ? await page
            .waitForFunction((t) => document.querySelector('.tour-task.done') || (document.querySelector('#tour-title')?.textContent ?? '') !== t, name, { timeout: 60000 })
            .then(() => true)
            .catch(() => false)
        : (await sleep(1500), true);
      const waited = now() - t0;
      if (shown && waited > 1.4) cuts.push([t0 + 0.5, now() - 0.3]);
      if (shown) await sleep(900);
    }
    if (!shown) cuts.push([cutFrom, now()]);
    if (shown) last = now();
    if (typeof undo === 'function') {
      await undo();
      await sleep(300);
    }
    report.push(`${id}${shown ? '*' : ''}: ${missing ? 'TARGET MISSING ' : ''}${doit ? (finished ? 'done' : 'NOT DONE') : 'read'}`);
    // next step (a finished task moves on by itself)
    if (k < lesson.steps.length - 1) {
      const moved = await page.waitForFunction((t) => (document.querySelector('#tour-title')?.textContent ?? '') !== t, name, { timeout: doit && finished && hasTask ? 5000 : 10 }).then(() => true).catch(() => false);
      if (!moved) {
        if (shown) cutFrom = now();
        await page.evaluate(() => document.querySelector('#tour-next')?.click());
        await page.waitForFunction((t) => (document.querySelector('#tour-title')?.textContent ?? '') !== t, name, { timeout: 5000 }).catch(() => {});
      }
    }
  }
  await sleep(500);
  await cdp.send('Page.stopScreencast');
  await sleep(150);
  // the clip ends on the result of the last step it shows
  const end = last ?? now();
  await page.close();
  // a lesson that only explains is cropped to what it showed, so it reads on a small card
  const crop = !NO_CROP.has(lesson.id) && !lesson.steps.some((s) => inClip(s) && hasDoIt.has(s)) ? cropOf(boxes) : null;
  return { frames, cuts, start, end, report, errors, crop };
}

/** The parts of the screen a step showed: its highlight, and any menu or window open (not the hidden tutorial card). */
const shownBoxes = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.tour-spot, [role="menu"], [role="dialog"]:not(#tour-card)')]
      .map((e) => e.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height })),
  );

/** Lessons whose clip is about the whole window (cropping would hide what changes). */
const NO_CROP = new Set(['panel', 'build-panel', 'draw-geometry', 'draw-brackets', 'draw-style', 'draw-3d', 'draw-route']);

/** A 16:10 box around all the boxes (at least 640 wide), or null when that is nearly the whole screen. */
function cropOf(boxes, W = 1280, H = 800) {
  if (!boxes.length) return null;
  const pad = 40;
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
  const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
  const x1 = Math.min(W, Math.max(...boxes.map((b) => b.x + b.w)) + pad);
  const y1 = Math.min(H, Math.max(...boxes.map((b) => b.y + b.h)) + pad);
  const w = Math.max(x1 - x0, (y1 - y0) * 1.6, 640);
  if (w > W * 0.85) return null;
  const h = w / 1.6;
  const even = (v) => Math.round(v / 2) * 2;
  const x = Math.min(Math.max(0, (x0 + x1) / 2 - w / 2), W - w);
  const y = Math.min(Math.max(0, (y0 + y1) / 2 - h / 2), H - h);
  return { x: even(x), y: even(y), w: even(w), h: even(h) };
}

/** Kept stretches of [start, end] once the cuts are taken out. */
function kept(start, end, cuts) {
  let parts = [[start, end]];
  for (const [a, b] of cuts) {
    if (b <= a) continue;
    parts = parts.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [...(a > x ? [[x, a]] : []), ...(b < y ? [[b, y]] : [])]));
  }
  return parts.filter(([x, y]) => y - x > 0.01);
}

function encode(lesson, { frames, cuts, start, end, crop }) {
  if (!frames.length) throw new Error('no frames');
  frames.sort((a, b) => a.t - b.t);
  const dir = mkdtempSync(join(tmpdir(), `clip-${lesson.id}-`));
  const keep = kept(start ?? frames[0].t, end, cuts);
  const list = [];
  let total = 0;
  frames.forEach((f, i) => {
    const from = f.t;
    const to = i + 1 < frames.length ? frames[i + 1].t : end;
    // how much of [from, to) is kept, with a still screen held at most 0.7 s
    let d = 0;
    for (const [a, b] of keep) d += Math.max(0, Math.min(b, to) - Math.max(a, from));
    d = Math.min(d, 0.7);
    if (d < 0.004) return;
    const file = join(dir, `f${String(i).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(f.data, 'base64'));
    list.push(`file '${file}'\nduration ${d.toFixed(4)}`);
    total += d;
  });
  if (!list.length) throw new Error('nothing kept');
  const lastFile = list.at(-1).split('\n')[0];
  list.push(lastFile);
  writeFileSync(join(dir, 'list.txt'), list.join('\n') + '\n');
  const speed = Math.min(MAX_SPEED, Math.max(1, total / MAX_SECONDS));
  const target = join(out, `${lesson.id}.mp4`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', `${crop ? `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},` : ''}setpts=PTS/${speed.toFixed(3)},tpad=stop_mode=clone:stop_duration=${HOLD},fps=24,scale=800:-2:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '30', '-tune', 'animation', '-movflags', '+faststart', '-an', target]);
  rmSync(dir, { recursive: true, force: true });
  return { crop, seconds: total / speed + HOLD, speed, kb: Math.round(statSync(target).size / 1024) };
}

const browser = await chromium.launch();
let bad = 0;
const queue = [...todo];
const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
  while (queue.length) {
    const lesson = queue.shift();
    try {
      const rec = await record(browser, lesson);
      const clip = encode(lesson, rec);
      const problems = rec.report.filter((r) => /MISSING|NOT DONE/.test(r)).length + rec.errors.length;
      if (problems) bad++;
      console.log(`${problems ? 'WARN' : 'OK  '} ${lesson.id}: ${clip.seconds.toFixed(1)} s (×${clip.speed.toFixed(2)}${clip.crop ? `, ${clip.crop.w}×${clip.crop.h} crop` : ''}), ${clip.kb} kB · ${rec.report.join(' | ')}${rec.errors.length ? ' · errors: ' + rec.errors.join(' ; ') : ''}`);
    } catch (e) {
      bad++;
      console.log(`FAIL ${lesson.id}: ${e.message}`);
    }
  }
});
await Promise.all(workers);
await browser.close();
server.close();
console.log(`${todo.length - bad} of ${todo.length} lessons recorded cleanly`);
