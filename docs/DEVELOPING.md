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
| `packages/io` | `.xyz` and Gaussian `.gjf`/`.com` readers and writers. |
| `packages/viewport` | React Three Fiber scene, editor store, mouse and keyboard controller (Blender-style transforms). |
| `apps/web` | The web app: toolbar, side panel, file open/save. |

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
