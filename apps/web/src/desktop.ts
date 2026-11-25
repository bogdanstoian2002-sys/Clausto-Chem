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
