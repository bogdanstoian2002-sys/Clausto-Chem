/**
 * The desktop app (Tauri) runs this same page in a native window and exposes `window.__TAURI__`
 * (withGlobalTauri). Everything here is a no-op in the browser.
 */

interface TauriGlobal {
  core: { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen(event: string, handler: () => void): Promise<() => void> };
}

export const tauri = (): TauriGlobal | null => (typeof window === 'undefined' ? null : ((window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__ ?? null));

/** True inside the Clausto desktop app. */
export const isDesktop = () => tauri() !== null;

/** Save into the Downloads folder (never overwriting); returns the full path it was written to. */
export function saveToDownloads(name: string, bytes: Uint8Array): Promise<string> {
  return tauri()!.core.invoke<string>('save_file', { name, data: Array.from(bytes) });
}

/** Show a file saved in Downloads in Explorer / Finder / the file manager. */
export function showInFolder(path: string): Promise<void> {
  return tauri()!.core.invoke('show_in_folder', { path });
}

/** Save clausto.mcpb to Downloads and open it, so the Claude desktop app installs it. */
export function installClaudeConnector(bytes: Uint8Array): Promise<{ path: string; opened: boolean }> {
  return tauri()!.core.invoke('install_claude_connector', { data: Array.from(bytes) });
}

/**
 * Open files the app was started with (double-click in Explorer/Finder), now and whenever macOS
 * hands the running app another one. `open` gets each file's name and text.
 */
export async function receiveOpenedFiles(open: (name: string, text: string) => void): Promise<void> {
  const t = tauri();
  if (!t) return;
  const take = async () => {
    const files = await t.core.invoke<{ name: string; text: string }[]>('take_opened_files');
    for (const f of files) open(f.name, f.text);
  };
  await t.event.listen('files-opened', () => void take());
  await take();
}

export interface NativeFolder {
  dir: string;
  name: string;
  files: { path: string; text: string }[];
}

/** Ask for a folder with the system dialog and read its chemistry files (null if cancelled). */
export const openNativeFolder = () => tauri()!.core.invoke<NativeFolder | null>('open_folder');
/** Read a folder again, e.g. after a script wrote a report into it. */
export const rereadFolder = (dir: string) => tauri()!.core.invoke<NativeFolder | null>('reread_folder', { dir });
/** Ask for a .py script (null if cancelled). */
export const pickScript = () => tauri()!.core.invoke<string | null>('pick_script');
/** The Python 3 the app will use (null version if none) and the built-in ClaustoAPI templates. */
export const pythonInfo = () => tauri()!.core.invoke<{ version: string | null; templates: string[] }>('python_info');
/** Run a ClaustoAPI script (a template name or a .py path) over a folder. */
export const runScript = (script: string, folder: string) => tauri()!.core.invoke<{ ok: boolean; stdout: string; stderr: string }>('run_script', { script, folder });

/** Turn a folder read by the desktop app into File objects shaped like a browser folder pick. */
export function folderFiles(f: NativeFolder): File[] {
  return f.files.map((x) => {
    const file = new File([x.text], x.path.split('/').pop() ?? x.path, { type: 'text/plain' });
    Object.defineProperty(file, 'webkitRelativePath', { value: `${f.name}/${x.path}` });
    return file;
  });
}

/**
 * Whether the Claude connector is offered: in the desktop app, and on this computer while developing (the tests
 * drive it there). A browser cannot reliably reach the connector from a website (local network rules), so the
 * website leaves it out and works with Claude through the chat instead. `?website` shows the website's way locally.
 */
export function connectorOffered(): boolean {
  if (isDesktop()) return true;
  if (typeof location === 'undefined') return false;
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  return local && !new URLSearchParams(location.search).has('website');
}
