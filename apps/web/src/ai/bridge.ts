/**
 * Clausto's side of the Claude connector: when "Let Claude use Clausto" is on, connect to the connector the
 * Claude app runs on this computer (ws://127.0.0.1, a few fixed ports) and run the tool calls it sends.
 */
import { create } from 'zustand';
import { BRIDGE_PORTS, BRIDGE_VERSION, TOOLS, type BridgeReply, type BridgeRequest } from '@clausto/ai';
import { useEditor } from '@clausto/viewport';
import { connectorOffered, isDesktop } from '../desktop';
import { runTool } from './tools';

export type ClaudeStatus = 'off' | 'searching' | 'connected';
export interface Activity {
  at: number;
  title: string;
  ok: boolean;
  note: string;
}

interface ClaudeState {
  enabled: boolean;
  status: ClaudeStatus;
  /** A tool call is running. */
  working: string | null;
  activity: Activity[];
  setEnabled: (on: boolean) => void;
}

const KEY = 'clausto.claude.v1';
const readEnabled = () => {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
};

export const useClaude = create<ClaudeState>((set) => ({
  enabled: false,
  status: 'off',
  working: null,
  activity: [],
  setEnabled: (on) => {
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      /* private mode */
    }
    set({ enabled: on });
    if (on) start();
    else stop();
  },
}));

const sockets = new Map<number, WebSocket>();
const retry = new Map<number, { timer: ReturnType<typeof setTimeout>; wait: number }>();
let running = false;
let queue: Promise<unknown> = Promise.resolve();

const titleOf = (tool: string) => TOOLS.find((t) => t.name === tool)?.title ?? tool;
const refresh = () => {
  const any = [...sockets.values()].some((s) => s.readyState === WebSocket.OPEN && (s as WebSocket & { ready?: boolean }).ready);
  useClaude.setState({ status: !running ? 'off' : any ? 'connected' : 'searching' });
};

function connect(port: number) {
  if (!running || sockets.has(port)) return;
  let ws: WebSocket & { ready?: boolean };
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}`);
  } catch {
    return schedule(port);
  }
  sockets.set(port, ws);
  ws.onopen = () => {
    const hello: BridgeReply = { type: 'hello', app: 'clausto', version: BRIDGE_VERSION, platform: isDesktop() ? 'desktop' : 'web' };
    ws.send(JSON.stringify(hello));
  };
  ws.onmessage = (ev) => {
    let msg: BridgeRequest;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.type === 'welcome') {
      ws.ready = true;
      retry.delete(port);
      const was = useClaude.getState().status;
      refresh();
      if (was !== 'connected') useEditor.getState().say('Claude is connected: ask Claude to work in Clausto');
      return;
    }
    if (msg.type !== 'call') return;
    // one call at a time, in order, so edits never interleave
    queue = queue.then(async () => {
      const title = titleOf(msg.tool);
      useClaude.setState({ working: title });
      const atomsBefore = useEditor.getState().mol.atoms.length;
      const r = await runTool(msg.tool, msg.args);
      useClaude.setState({ working: null });
      // keep what Claude builds in view: atoms added or removed re-frame the camera (same direction)
      if (!r.isError && useEditor.getState().mol.atoms.length !== atomsBefore) useEditor.getState().requestFrame();
      const text = r.content.find((c) => c.type === 'text');
      const note = text && text.type === 'text' ? text.text.split('\n')[0].slice(0, 140) : '';
      useClaude.setState((s) => ({ activity: [{ at: Date.now(), title, ok: !r.isError, note }, ...s.activity].slice(0, 30) }));
      if (r.isError) useEditor.getState().say(`Claude: ${title} failed: ${note}`);
      if (ws.readyState === WebSocket.OPEN) {
        const reply: BridgeReply = { type: 'result', id: msg.id, content: r.content, isError: r.isError };
        ws.send(JSON.stringify(reply));
      }
    }).catch(() => {
      // never let one failed call stop the calls queued after it
      useClaude.setState({ working: null });
    });
  };
  ws.onclose = (ev) => {
    sockets.delete(port);
    refresh();
    if (ev.code === 1008) return useEditor.getState().say('The Claude connector does not accept this website: in the Claude app, add its address to the Clausto extension settings');
    // another Clausto window took over: don't fight over the connection
    if (ev.code === 4000) return useEditor.getState().say('Claude is now working in another Clausto window');
    schedule(port);
  };
}

/** Try again later: soon at first, then every 15 s, so an idle page stays quiet. */
function schedule(port: number) {
  if (!running) return;
  const prev = retry.get(port);
  const wait = prev ? Math.min(prev.wait * 1.6, 15000) : 3000;
  if (prev) clearTimeout(prev.timer);
  retry.set(port, { wait, timer: setTimeout(() => connect(port), wait) });
}

/** Coming back to Clausto: try the waiting ports now (timers run slowly while the page is hidden). */
function retryNow() {
  if (!running) return;
  for (const [port, r] of [...retry]) {
    clearTimeout(r.timer);
    retry.delete(port);
    connect(port);
  }
}

function start() {
  if (running) return;
  running = true;
  refresh();
  for (const p of BRIDGE_PORTS) connect(p);
}

function stop() {
  running = false;
  for (const r of retry.values()) clearTimeout(r.timer);
  retry.clear();
  for (const s of sockets.values()) s.close();
  sockets.clear();
  refresh();
}

/** Reconnect on page load when the user turned it on before. */
export function initClaude() {
  if (connectorOffered() && readEnabled()) useClaude.getState().setEnabled(true);
  document.addEventListener('visibilitychange', () => !document.hidden && retryNow());
  window.addEventListener('focus', retryNow);
}
