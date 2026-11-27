# Clausto connector for Claude

Lets Claude (the Claude desktop app, or Claude Code) work in the Clausto window you have open: build and clean up molecules, set up Gaussian jobs, read results, animate vibrations, optimisation steps and keyframes, and save pictures, videos and 3D models.

## How it works

The Claude app starts the connector (an MCP server over stdio). The connector listens on `ws://127.0.0.1:47833` (or 47834, 47835 if taken). Clausto, the desktop app or the website in Chrome or Edge, connects to it when you turn on **Let Claude use Clausto** in the Claude menu of the top bar. Tool calls run on the open molecule, so you see every change and can undo it.

Only the desktop app, `localhost` and the Clausto website may connect. Add another address in the extension's settings (`CLAUSTO_ORIGINS`, comma separated) if you host Clausto elsewhere.

## Install

- **Claude desktop app:** in the Clausto desktop app, open the Claude menu and click **Add to Claude**, then **Install** in the Claude app. On the website, download `clausto.mcpb` from the same menu and open the file.
- **Claude Code:** download `clausto-connector.cjs` from the same menu and run `claude mcp add clausto -- node ~/Downloads/clausto-connector.cjs` (Windows PowerShell: `node "$HOME\Downloads\clausto-connector.cjs"`).

## Develop

- `pnpm --filter @clausto/mcp bundle` builds `dist/clausto.mcpb` and `dist/clausto-connector.cjs` (the web build runs it too and copies both to `apps/web/public/downloads/`).
- The tools and the guide Claude reads live in `packages/ai`; Clausto's side of each tool is `apps/web/src/ai/tools.ts`.
- `node apps/mcp/e2e/claude-e2e.mjs` drives the connector as Claude would, with Clausto open in a headless browser.
