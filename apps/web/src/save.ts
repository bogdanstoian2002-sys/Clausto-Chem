import { useEditor } from '@clausto/viewport';
import { writeByFormat, type WriteFormat } from '@clausto/io';
import { isDesktop, saveToDownloads } from './desktop';

/**
 * Saving files from the web app.
 *
 * In the desktop app, files go straight into the Downloads folder (with "name (1).ext" instead of overwriting).
 * A normal page uses an <a download> link. Inside a claude.ai preview, links can't download, so we use the
 * viewer's `downloads` capability instead; it only accepts some extensions, so other files (.glb, .gjf, .xyz)
 * are wrapped in a .zip (stored, no compression) that the viewer unzips.
 */

const ALLOWED = /\.(gif|png|jpe?g|webp|mp4|webm|txt|json|md|csv|html|svg|pdf|xlsx|zip|docx|pptx)$/i;

interface DownloadsApi {
  save(req: { filename: string; data: Blob | ArrayBuffer | string }): Promise<unknown>;
}
type ClaudeHost = { use(name: string): Promise<DownloadsApi | null> };

let downloadsApi: Promise<DownloadsApi | null> | null = null;
function getDownloads(): Promise<DownloadsApi | null> {
  const host = (window as unknown as { claude?: ClaudeHost }).claude;
  if (!host?.use) return Promise.resolve(null);
  downloadsApi ??= host.use('downloads').catch(() => null);
  return downloadsApi;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** One file on its way into a .zip. */
export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/**
 * A .zip holding these files, stored without compression.
 *
 * Stored rather than deflated on purpose: there is no compressor here, the files are small, and a stored
 * entry is a plain copy that every unzip tool reads. Written by hand because a batch of inputs plus its
 * submission script is one download, and pulling in a zip library for 200 lines of header is not worth it.
 */
export function zipFiles(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  let centralSize = 0;
  for (const e of entries) {
    const fname = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint32(14, crc, true);
    local.setUint32(18, e.data.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, fname.length, true);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, e.data.length, true);
    dir.setUint32(24, e.data.length, true);
    dir.setUint16(28, fname.length, true);
    dir.setUint32(42, offset, true); // where this entry's local header is
    parts.push(new Uint8Array(local.buffer), fname, e.data);
    central.push(new Uint8Array(dir.buffer), fname);
    offset += 30 + fname.length + e.data.length;
    centralSize += 46 + fname.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const part of all) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

/** A .zip holding one file, stored without compression. */
export function zipOne(name: string, data: Uint8Array): Uint8Array {
  return zipFiles([{ name, data }]);
}

/** Save several files as one .zip; returns a short note for the status bar. */
export async function saveZip(name: string, entries: { name: string; text: string }[]): Promise<string> {
  const enc = new TextEncoder();
  const zip = zipFiles(entries.map((e) => ({ name: e.name, data: enc.encode(e.text) })));
  const said = await saveFile(name, zip.buffer as ArrayBuffer);
  return said.startsWith('Saved') ? `${said} \u2014 ${entries.length} files` : said;
}

/** Running inside a claude.ai preview (the viewer offers capabilities to the page). */
const inPreview = () => !!(window as unknown as { claude?: ClaudeHost }).claude?.use;

/**
 * Why a preview could not save, and what to do about it. Some Claude phone apps cannot save files from a
 * preview at all (`host_unavailable`); a newer app, or the same preview opened in the phone's browser, can.
 */
export function cannotSaveHere(name: string, code: string | undefined): string {
  if (code === 'host_unavailable') return `This Claude app can't save files from a preview. To save ${name}, update the Claude app, or open this preview's link in your phone's browser (paste it into the address bar).`;
  if (code === 'too_large') return `${name} is too big to save here. Try a smaller size.`;
  if (code === 'rate_limited') return `A save is already waiting for you to confirm. Try ${name} again in a moment.`;
  return `Could not save ${name} here (${code ?? 'unavailable'}). Open this preview's link in a browser to save files.`;
}

/** Save a file; returns a short note for the status bar. */
export async function saveFile(name: string, data: string | ArrayBuffer): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  if (isDesktop()) {
    try {
      return `Saved to ${await saveToDownloads(name, bytes)}`;
    } catch (e) {
      return `Could not save ${name}: ${String(e)}`;
    }
  }
  const api = await getDownloads();
  if (api) {
    const zipped = !ALLOWED.test(name);
    const filename = zipped ? `${name}.zip` : name;
    const payload = zipped ? zipOne(name, bytes) : bytes;
    try {
      await api.save({ filename, data: new Blob([payload as BlobPart]) });
      return zipped ? `Saved ${filename} (unzip it to get ${name})` : `Saved ${filename}`;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'declined') return 'Save cancelled';
      return cannotSaveHere(name, code);
    }
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  // a claude.ai preview that offers no saving may drop the link without a word, so don't promise it worked
  if (inPreview()) return `Tried to save ${name}. If nothing was saved, open this preview's link in a browser to save files.`;
  return `Saved ${name}`;
}

/** The open file's name without its extension. */
export const baseName = (f: string) => f.replace(/\.[^.]+$/, '') || 'molecule';

/** Save the molecule as a structure file named after the open file; after that it counts as saved. */
export async function saveMolecule(fmt: WriteFormat): Promise<string> {
  const s = useEditor.getState();
  const mol = s.mol;
  const note = await saveFile(`${baseName(s.fileName)}.${fmt}`, writeByFormat(mol, fmt));
  if (note.startsWith('Saved')) useEditor.getState().markSaved(mol);
  return note;
}
