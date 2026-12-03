/**
 * The Claude connector (an MCP server that the Claude app starts) and Clausto talk over a WebSocket on this
 * computer only. The connector listens; Clausto (desktop app or website) connects when the user turns on
 * "Let Claude use Clausto". Each Claude app that runs the connector takes the next free port.
 */
export const BRIDGE_PORTS = [47833, 47834, 47835] as const;
export const BRIDGE_VERSION = 1;

export type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

/** Connector -> Clausto */
export type BridgeRequest =
  | { type: 'call'; id: number; tool: string; args: Record<string, unknown> }
  | { type: 'welcome'; version: number; client: string };

/** Clausto -> connector */
export type BridgeReply =
  | { type: 'hello'; app: 'clausto'; version: number; platform: 'desktop' | 'web' }
  | { type: 'result'; id: number; content: ToolContent[]; isError?: boolean };

/** Websites allowed to connect besides the desktop app and localhost (where Clausto is published). */
export const DEFAULT_ALLOWED_ORIGINS = [
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'https://bogdan-stoian-andrei.com',
  'https://www.bogdan-stoian-andrei.com',
];

/** Whether a browser Origin may drive Clausto through the connector. */
export function originAllowed(origin: string | undefined, extra: string[] = []): boolean {
  if (!origin) return true; // not a browser (e.g. a local script)
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra].some((o) => o.replace(/\/+$/, '') === origin);
}
