import { type Session, sessionSnapshot, useEditor } from '@clausto/viewport';

/**
 * The open tabs survive a reload, a closed window or a crash: they are kept in this browser (IndexedDB, which
 * holds big Gaussian outputs that localStorage can't) and reopened on the next visit. Undo history is not kept.
 */
const DB = 'clausto';
const STORE = 'session';
const KEY = 'tabs';

/** One connection, kept open: a save when the page is closing must start without waiting for it. */
let connection: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  const open = (version?: number) =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB, version);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  connection ??= open().then((d) => {
    if (d.objectStoreNames.contains(STORE)) return d;
    // the database exists without our store (made by something else): add it
    const next = d.version + 1;
    d.close();
    return open(next);
  });
  connection.catch(() => (connection = null));
  return connection;
}

async function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise<T>((resolve, reject) => {
    const req = op(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadSession(): Promise<Session | null> {
  try {
    const s = (await run('readonly', (st) => st.get(KEY))) as Session | undefined;
    return s?.version === 1 && Array.isArray(s.tabs) ? s : null;
  } catch {
    return null; // storage blocked (private window, some iframes): start fresh
  }
}

async function saveSession(s: Session): Promise<void> {
  try {
    if (s.tabs.length) await run('readwrite', (st) => st.put(s, KEY));
    else await run('readwrite', (st) => st.delete(KEY));
    // how many tabs are kept for next time (tests wait for it)
    document.documentElement.dataset.keptTabs = String(s.tabs.length);
  } catch (e) {
    // storage blocked or full: the session just isn't kept
    console.warn('Clausto could not keep the open tabs for next time:', e);
  }
}

/** Has anything worth saving changed since the last save? (Compares by reference: edits make new objects.) */
function signature(s: Session): unknown[] {
  return [s.active, ...s.tabs.flatMap((t) => [t.fileName, t.mol, t.saved, t.log, t.frame, t.keyframes, t.selection, t.drawing])];
}
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Save the session a moment after each change, and when the page is hidden or closed (that also keeps the camera). */
export function watchSession(): () => void {
  let last: unknown[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = (force = false) => {
    clearTimeout(timer);
    const s = sessionSnapshot();
    const sig = signature(s);
    if (!force && same(sig, last)) return;
    last = sig;
    void saveSession(s);
  };
  const stop = useEditor.subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(save, 800);
  });
  // edits made while the last session was being read count too
  timer = setTimeout(save, 800);
  const onHide = () => document.visibilityState === 'hidden' && save(true);
  const onLeave = () => save(true);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onLeave);
  return () => {
    stop();
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', onLeave);
  };
}
