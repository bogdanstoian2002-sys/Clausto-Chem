/**
 * Clausto connector for Claude (an MCP server over stdio).
 *
 * The Claude app starts this process. It listens on a local WebSocket (127.0.0.1 only) and Clausto, the desktop
 * app or the website, connects to it when the user turns on "Let Claude use Clausto". Tool calls from Claude are
 * passed to Clausto, which runs them on the open molecule and sends back text and pictures.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { WebSocketServer, type WebSocket } from 'ws';
import { BRIDGE_PORTS, BRIDGE_VERSION, GUIDE, SERVER_INSTRUCTIONS, TOOLS, originAllowed, type BridgeReply, type ToolContent } from '@clausto/ai';

export { TOOLS };
const VERSION = '0.1.0';
const log = (...a: unknown[]) => console.error('[clausto]', ...a); // stdout belongs to the MCP protocol

const NOT_CONNECTED = `Clausto is not connected yet. Ask the user to open Clausto (the desktop app, or the Clausto website in Chrome or Edge), click the Claude button in the top bar and turn on "Let Claude use Clausto". On the website the browser may ask to connect to devices on the local network: they should click Allow. Then try again.`;

type Pending = { resolve: (r: { content: ToolContent[]; isError?: boolean }) => void; timer: NodeJS.Timeout; ws: WebSocket };

export class Bridge {
  private wss: WebSocketServer | null = null;
  private app: WebSocket | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private waiters: (() => void)[] = [];
  port = 0;
  platform: 'desktop' | 'web' | null = null;

  constructor(private extraOrigins: string[] = []) {}

  /** Listen on the first free bridge port (a second Claude app running the connector takes the next one). */
  async listen(ports: readonly number[] = BRIDGE_PORTS): Promise<number> {
    for (const port of ports) {
      try {
        this.wss = await new Promise<WebSocketServer>((resolve, reject) => {
          const wss = new WebSocketServer({ host: '127.0.0.1', port, maxPayload: 64 * 1024 * 1024 });
          wss.once('listening', () => resolve(wss));
          wss.once('error', reject);
        });
        this.port = port;
        this.wss.on('connection', (ws, req) => this.onConnection(ws, req.headers.origin));
        log(`waiting for Clausto on ws://127.0.0.1:${port}`);
        return port;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
      }
    }
    throw new Error(`All Clausto ports (${ports.join(', ')}) are in use`);
  }

  get connected() {
    return !!this.app && this.app.readyState === this.app.OPEN;
  }

  private onConnection(ws: WebSocket, origin: string | undefined) {
    if (!originAllowed(origin, this.extraOrigins)) {
      log(`refused a connection from ${origin}`);
      ws.close(1008, 'This website may not use the Clausto connector');
      return;
    }
    // the newest Clausto window wins
    if (this.app && this.app !== ws) this.app.close(4000, 'Another Clausto window connected');
    this.app = ws;
    ws.send(JSON.stringify({ type: 'welcome', version: BRIDGE_VERSION, client: 'claude' }));
    ws.on('message', (raw) => {
      let msg: BridgeReply;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        this.platform = msg.platform;
        log(`Clausto connected (${msg.platform})`);
        this.waiters.splice(0).forEach((w) => w());
      } else if (msg.type === 'result') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(msg.id);
        p.resolve({ content: msg.content, isError: msg.isError });
      }
    });
    ws.on('close', () => {
      // calls this window was running can't answer any more (also when a newer window took over)
      for (const [id, p] of this.pending) {
        if (p.ws !== ws) continue;
        clearTimeout(p.timer);
        p.resolve({ content: [{ type: 'text', text: 'Clausto disconnected before finishing (the window was closed, reloaded or replaced). Call get_scene to see the state.' }], isError: true });
        this.pending.delete(id);
      }
      if (this.app !== ws) return;
      this.app = null;
      this.platform = null;
    });
  }

  /** Wait a few seconds for Clausto to (re)connect: it retries every few seconds. */
  private waitForApp(ms: number) {
    if (this.connected) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const done = () => resolve(this.connected);
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        done();
      }, ms);
      this.waiters.push(() => {
        clearTimeout(t);
        done();
      });
    });
  }

  async call(tool: string, args: Record<string, unknown>, timeoutMs: number): Promise<{ content: ToolContent[]; isError?: boolean }> {
    if (!(await this.waitForApp(8000))) return { content: [{ type: 'text', text: NOT_CONNECTED }], isError: true };
    const app = this.app;
    if (!app) return { content: [{ type: 'text', text: NOT_CONNECTED }], isError: true };
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ content: [{ type: 'text', text: `Clausto did not answer within ${Math.round(timeoutMs / 1000)} s. It may still be working (check the status bar); call get_scene to see the state.` }], isError: true });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer, ws: app });
      app.send(JSON.stringify({ type: 'call', id, tool, args }));
    });
  }

  close() {
    this.wss?.close();
  }
}

export function createServer(bridge: Bridge) {
  const server = new Server({ name: 'clausto', title: 'Clausto', version: VERSION }, { capabilities: { tools: {}, resources: {}, prompts: {} }, instructions: SERVER_INSTRUCTIONS });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: false, idempotentHint: !!t.readOnly, openWorldHint: false },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const def = TOOLS.find((t) => t.name === req.params.name);
    if (!def) return { content: [{ type: 'text', text: `Unknown tool ${req.params.name}` }], isError: true };
    if (def.name === 'get_guide') return { content: [{ type: 'text', text: GUIDE }] };
    const r = await bridge.call(def.name, (req.params.arguments ?? {}) as Record<string, unknown>, def.slow ? 15 * 60_000 : 60_000);
    return { content: r.content, isError: r.isError };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri: 'clausto://guide', name: 'clausto-guide', title: 'How to work in Clausto', description: 'Recipes for building, Gaussian jobs, animations and exports', mimeType: 'text/markdown' }],
  }));
  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    if (req.params.uri !== 'clausto://guide') throw new Error(`Unknown resource ${req.params.uri}`);
    return { contents: [{ uri: 'clausto://guide', mimeType: 'text/markdown', text: GUIDE }] };
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: [{ name: 'clausto_guide', title: 'Work in Clausto', description: 'Load the Clausto guide before building or animating' }],
  }));
  server.setRequestHandler(GetPromptRequestSchema, async (req) => {
    if (req.params.name !== 'clausto_guide') throw new Error(`Unknown prompt ${req.params.name}`);
    return { description: 'How to work in Clausto', messages: [{ role: 'user', content: { type: 'text', text: GUIDE } }] };
  });
  return server;
}

async function main() {
  const extra = (process.env.CLAUSTO_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const bridge = new Bridge(extra);
  try {
    await bridge.listen();
  } catch (e) {
    log((e as Error).message);
  }
  const server = createServer(bridge);
  await server.connect(new StdioServerTransport());
  const stop = () => {
    bridge.close();
    process.exit(0);
  };
  process.stdin.on('close', stop);
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (process.env.CLAUSTO_MCP_NO_MAIN !== '1') void main();
