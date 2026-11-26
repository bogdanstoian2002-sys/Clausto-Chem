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
