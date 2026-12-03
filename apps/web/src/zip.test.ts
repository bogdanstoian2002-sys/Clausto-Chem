import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipFiles, zipOne, cannotSaveHere } from './save';

/**
 * The .zip is written by hand, so the only test worth having is whether a real unzip reads it. A zip with a
 * wrong offset or a wrong CRC often opens in one tool and not another, and a batch of inputs that will not
 * unzip on the cluster is worse than no download at all.
 */
const unzip = (bytes: Uint8Array, args: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), 'clausto-zip-'));
  const path = join(dir, 'out.zip');
  writeFileSync(path, bytes);
  return { dir, path, out: execFileSync('unzip', [...args, path], { cwd: dir, encoding: 'utf8' }) };
};

describe('the .zip Clausto writes by hand', () => {
  it('passes the real unzip integrity check, with every file in it', () => {
    const enc = new TextEncoder();
    const bytes = zipFiles([
      { name: 'a.gjf', data: enc.encode('%chk=a.chk\n#p B3LYP/6-31G(d) opt\n') },
      { name: 'b.gjf', data: enc.encode('%chk=b.chk\n#p B3LYP/6-31G(d) opt\n') },
      { name: 'batch.jobs.txt', data: enc.encode('a.gjf\nb.gjf\n') },
      { name: 'batch.sh', data: enc.encode('#!/bin/bash\n#SBATCH --array=1-2\n') },
    ]);
    const { out } = unzip(bytes, ['-t']);
    expect(out).toMatch(/No errors detected in compressed data/);
    expect(out).toMatch(/testing: a\.gjf/);
    expect(out).toMatch(/testing: batch\.sh/);
  });

  it('unpacks to exactly what went in, bytes and names', () => {
    const enc = new TextEncoder();
    const text = '%chk=conformer-1.chk\n#p opt freq\n\nconformer-1\n\n0 1\n O   0.0  0.0  0.0\n\n';
    const { dir } = unzip(zipFiles([{ name: 'conformer-1.gjf', data: enc.encode(text) }, { name: 'jobs.txt', data: enc.encode('conformer-1.gjf\n') }]), ['-q']);
    expect(readdirSync(dir).sort()).toEqual(['conformer-1.gjf', 'jobs.txt', 'out.zip']);
    expect(readFileSync(join(dir, 'conformer-1.gjf'), 'utf8')).toBe(text);
  });

  it('keeps a name with a non-ASCII character, which is why the UTF-8 flag is set', () => {
    const { out } = unzip(zipFiles([{ name: 'phenylalanine-α.gjf', data: new TextEncoder().encode('x') }]), ['-l']);
    expect(out).toMatch(/phenylalanine-α\.gjf/);
  });

  it('still writes a one-file zip, which is how a single .gjf gets out of a preview', () => {
    const { out } = unzip(zipOne('aspirin.gjf', new TextEncoder().encode('#p opt\n')), ['-t']);
    expect(out).toMatch(/No errors detected/);
  });

  it('is a stored archive, not a compressed one: nothing here has a compressor', () => {
    const data = new TextEncoder().encode('x'.repeat(500));
    const { out } = unzip(zipFiles([{ name: 'big.txt', data }]), ['-v']);
    expect(out).toMatch(/Stored/);
    expect(out).toMatch(/\b0%/);
  });
});

describe('saving from a preview that cannot save', () => {
  it('tells a phone app that cannot save to update or use the browser, and names the file', () => {
    const said = cannotSaveHere('formaldehyde-orbital-show.gif', 'host_unavailable');
    expect(said).toContain('formaldehyde-orbital-show.gif');
    expect(said).toMatch(/update the Claude app/);
    expect(said).toMatch(/browser/);
    expect(cannotSaveHere('a.gif', undefined)).toMatch(/\(unavailable\).*browser/);
  });
});
