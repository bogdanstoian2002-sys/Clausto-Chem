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

/** A .zip holding one file, stored without compression. */
export function zipOne(name: string, data: Uint8Array): Uint8Array {
  const fname = new TextEncoder().encode(name);
  const crc = crc32(data);
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true);
  local.setUint16(4, 20, true);
  local.setUint16(6, 0x0800, true); // UTF-8 names
  local.setUint32(14, crc, true);
  local.setUint32(18, data.length, true);
  local.setUint32(22, data.length, true);
  local.setUint16(26, fname.length, true);
  const central = new DataView(new ArrayBuffer(46));
  central.setUint32(0, 0x02014b50, true);
  central.setUint16(4, 20, true);
  central.setUint16(6, 20, true);
  central.setUint16(8, 0x0800, true);
  central.setUint32(16, crc, true);
  central.setUint32(20, data.length, true);
  central.setUint32(24, data.length, true);
  central.setUint16(28, fname.length, true);
  const centralOffset = 30 + fname.length + data.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 1, true);
  end.setUint16(10, 1, true);
  end.setUint32(12, 46 + fname.length, true);
  end.setUint32(16, centralOffset, true);
  const out = new Uint8Array(centralOffset + 46 + fname.length + 22);
  let o = 0;
  for (const part of [new Uint8Array(local.buffer), fname, data, new Uint8Array(central.buffer), fname, new Uint8Array(end.buffer)]) {
    out.set(part, o);
    o += part.length;
  }
  return out;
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
      return `Could not save here (${code ?? 'unavailable'}). Run Clausto locally to save files.`;
    }
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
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
