import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

process.env.CLAUSTO_MCP_NO_MAIN = '1';
let Bridge: typeof import('./server').Bridge;
beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); // the connector logs to stderr
  ({ Bridge } = await import('./server'));
});

const PORTS = [47911, 47912];
const open: { close(): void }[] = [];
afterEach(() => open.splice(0).forEach((x) => x.close()));

/** A pretend Clausto window: connects, says hello and answers calls with `answer`. */
function app(port: number, origin = 'http://localhost:5173', answer?: (msg: { id: number; tool: string; args: unknown }) => unknown) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin });
  open.push(ws);
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === 'welcome') ws.send(JSON.stringify({ type: 'hello', app: 'clausto', version: 1, platform: 'web' }));
    if (msg.type === 'call' && answer) {
      const reply = answer(msg);
      if (reply) ws.send(JSON.stringify({ type: 'result', id: msg.id, ...(reply as object) }));
    }
  });
  return ws;
}
const closed = (ws: WebSocket) => new Promise<number>((r) => ws.once('close', (code) => r(code)));
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};

describe('connector bridge', () => {
  it('takes the next port when the first is busy', async () => {
    const busy = new WebSocketServer({ host: '127.0.0.1', port: PORTS[0] });
    open.push(busy);
    await new Promise((r) => busy.once('listening', r));
    const b = new Bridge();
    open.push(b);
    expect(await b.listen(PORTS)).toBe(PORTS[1]);
  });

  it('refuses websites that are not Clausto', async () => {
    const b = new Bridge();
    open.push(b);
    const port = await b.listen(PORTS);
    expect(await closed(app(port, 'https://evil.example'))).toBe(1008);
    expect(b.connected).toBe(false);
  });

  it('accepts extra origins from the settings', async () => {
    const b = new Bridge(['https://example.org']);
    open.push(b);
    const port = await b.listen(PORTS);
    app(port, 'https://example.org');
    await until(() => b.platform !== null);
    expect(b.platform).toBe('web');
  });

  it('passes a call to Clausto and returns its answer', async () => {
    const b = new Bridge();
    open.push(b);
    const port = await b.listen(PORTS);
    app(port, undefined, (m) => ({ content: [{ type: 'text', text: `${m.tool} ${JSON.stringify(m.args)}` }] }));
    const r = await b.call('measure', { atoms: [1, 2] }, 2000);
    expect(r.isError).toBeFalsy();
    expect(r.content).toEqual([{ type: 'text', text: 'measure {"atoms":[1,2]}' }]);
  });

  it('the newest Clausto window takes over', async () => {
    const b = new Bridge();
    open.push(b);
    const port = await b.listen(PORTS);
    const first = app(port);
    await until(() => b.connected);
    const gone = closed(first);
    app(port, undefined, () => ({ content: [{ type: 'text', text: 'second' }] }));
    expect(await gone).toBe(4000);
    expect((await b.call('get_scene', {}, 2000)).content[0]).toEqual({ type: 'text', text: 'second' });
  });

  it('a call to a window that gets replaced fails at once instead of waiting', async () => {
    const b = new Bridge();
    open.push(b);
    const port = await b.listen(PORTS);
    app(port, undefined, () => null); // never answers
    await until(() => b.connected);
    const pending = b.call('export', {}, 5000);
    await new Promise((r) => setTimeout(r, 50));
    app(port); // a newer window connects
    const t0 = Date.now();
    const r = await pending;
    expect(r.isError).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect((r.content[0] as { text: string }).text).toMatch(/replaced/);
  });

  it('reports a timeout and a closed window as readable errors', async () => {
    const b = new Bridge();
    open.push(b);
    const port = await b.listen(PORTS);
    const ws = app(port, undefined, () => null); // never answers
    await until(() => b.connected);
    const slow = await b.call('export', {}, 100);
    expect(slow.isError).toBe(true);
    expect((slow.content[0] as { text: string }).text).toMatch(/did not answer/);
    const pending = b.call('export', {}, 5000);
    await new Promise((r) => setTimeout(r, 50));
    ws.close();
    const r = await pending;
    expect(r.isError).toBe(true);
    expect((r.content[0] as { text: string }).text).toMatch(/disconnected/);
  });
});
