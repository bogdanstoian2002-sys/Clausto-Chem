# Developing Clausto

Requirements: Node.js 20+ and pnpm 10 (`corepack enable` installs it).

```bash
pnpm install
pnpm dev          # web app at http://localhost:5173
pnpm test         # unit tests (Vitest)
pnpm typecheck
pnpm build        # static build in apps/web/dist, works from any folder or iframe
pnpm e2e          # browser smoke test against the build (first time: npx playwright install chromium)
```

## Layout

| Path | What it holds |
| --- | --- |
| `packages/core` | Molecule model, element data, geometry, transforms, undo/redo. No React or Three.js. |
| `packages/io` | `.xyz`, MOL/SDF and Gaussian `.gjf`/`.com`/`.log` readers and writers. |
| `packages/chem` | The broom: force-field clean-up (OpenChemLib MMFF94s, UFF for metals and frozen atoms). |
| `packages/viewport` | React Three Fiber scene, editor store, mouse and keyboard controller (Blender-style transforms). |
| `packages/ai` | The tools Claude can call in Clausto and the guide it reads (shared by the connector and the app). |
| `apps/web` | The web app: toolbar, side panel, file open/save, exports, the Claude panel. |
| `apps/mcp` | The Clausto connector for the Claude app: an MCP server that relays tool calls to Clausto over a local WebSocket. |
| `apps/desktop/src-tauri` | The desktop app (Tauri): native window, file associations, saving to Downloads, running ClaustoAPI scripts. |
| `python` | ClaustoAPI: batch scripts over folders of Gaussian outputs. |

In the browser console, `clausto.getState()` gives the editor state (molecule, selection, actions), which is handy for debugging and quick scripting.

## Embedding the web app

Add `?embed` to the app URL for a compact viewer without the side panel or editing tools, for an iframe:

```html
<iframe src="https://YOUR-SITE.netlify.app/?embed&sample=caffeine&style=tube&spin"
        width="640" height="420" style="border:0;border-radius:12px" loading="lazy"></iframe>
```

| Parameter | Effect |
| --- | --- |
| `embed` | Compact viewer: molecule and style pickers, "Open in Clausto" link |
| `sample=<name>` | First molecule: water, ethanol, benzene, aspirin, caffeine (works without `embed` too) |
| `style=<style>` | `ballstick`, `spacefill`, `tube` or `wireframe` |
| `spin` | Turns slowly (stops while recording a video) |
| `bg=<hex>` | Background colour without `#`, e.g. `bg=ffffff` |

`netlify.toml` builds the app and allows embedding from any site (`frame-ancestors *`).

## Installing as an app

When the web app is served over https (for example from Netlify), Chrome and Edge show an "Install app" button in the toolbar (and an install icon in the address bar). The installed app:

* opens in its own window with the Clausto icon;
* works offline after the first visit (a small service worker in `apps/web/public/sw.js` caches the build);
* can be chosen to open `.gjf`, `.com`, `.log`, `.out`, `.xyz`, `.mol` and `.sdf` files (Chrome/Edge on Windows, macOS, Linux and ChromeOS).

The service worker only registers in production builds on a top-level page, never in `pnpm dev`, an iframe or the `?embed` viewer.

## Desktop app (Tauri)

`apps/desktop/src-tauri` wraps the same web build in a native window (Windows, macOS, Linux). The Rust side is
small: it hands the page any file the app was opened with (double-clicking a `.gjf`, `.log`, `.xyz`, `.mol` or `.sdf`
once Clausto is the handler) and saves exports straight into the Downloads folder without overwriting anything (the
save toast has *Show in folder*). It also asks before closing a window with unsaved edits (the page reports them
with `set_document`, which also sets the window title) and reopens the window where it was left. The
page talks to it through `window.__TAURI__` (see `apps/web/src/desktop.ts`); in a browser that code does nothing.

**Python scripts:** in the desktop app, *Open folder* uses the system dialog, so the folder panel knows the real
path and offers *Run a Python script on this folder*: a built-in template or any `.py` file. The installer ships the
`python/clausto_api` package (as a bundle resource) and runs `python -m clausto_api run <script> <folder>` with the
user's own Python 3 (`$CLAUSTO_PYTHON`, else `py -3` on Windows, `python3`, `python`), with the bundled package on
`PYTHONPATH`. Reports land in the folder and the table re-reads it.

**Installers without a local Rust setup:** on GitHub, open **Actions → Desktop app → Run workflow**. When it finishes,
the run page has `clausto-windows` (.msi and .exe), `clausto-macos` (.dmg, Apple silicon and Intel) and
`clausto-linux` (.deb, .rpm, .AppImage). Pushing a tag such as `v0.1.0` does the same and also drafts a GitHub
release with the installers attached. (GitHub only shows **Run workflow** once this workflow is on the default
branch; before that, a tag is the way to start it.)

The installers aren't code-signed yet, so Windows shows a SmartScreen warning ("More info → Run anyway") and macOS
needs a right-click → **Open** the first time.

**Building locally:** install Rust (https://rustup.rs) and, on Linux, `libwebkit2gtk-4.1-dev librsvg2-dev`. Then

```sh
cd apps/desktop
npx @tauri-apps/cli@2.12.6 dev     # live-reloading window on the Vite dev server
npx @tauri-apps/cli@2.12.6 build   # installers in src-tauri/target/release/bundle/
cd src-tauri && cargo test         # the Rust helpers
```
