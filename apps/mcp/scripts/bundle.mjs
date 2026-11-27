// Builds the Clausto connector: one JavaScript file plus a Claude Desktop extension (.mcpb, one click to install).
// Output: apps/mcp/dist/ and a copy in apps/web/public/downloads/ so the app can offer them for download.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(here, 'dist');
const ext = join(out, 'clausto-connector');
const pub = join(here, '..', 'web', 'public', 'downloads');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(ext, 'server'), { recursive: true });

await build({
  entryPoints: [join(here, 'src', 'server.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: join(ext, 'server', 'index.js'),
  external: ['bufferutil', 'utf-8-validate'],
  legalComments: 'none',
  logLevel: 'warning',
});

const { TOOLS } = await import('../../../packages/ai/src/tools.ts').catch(async () => {
  // Node without TypeScript support: read the names from the bundle instead
  const { createRequire } = await import('node:module');
  process.env.CLAUSTO_MCP_NO_MAIN = '1';
  return createRequire(import.meta.url)(join(ext, 'server', 'index.js'));
});

const pkg = JSON.parse((await import('node:fs')).readFileSync(join(here, 'package.json'), 'utf8'));
const manifest = {
  manifest_version: '0.3',
  name: 'clausto',
  display_name: 'Clausto',
  version: pkg.version,
  description: 'Build, animate and export molecules in Clausto: Claude works in the Clausto window you have open.',
  long_description:
    'Connects Claude to Clausto, the 3D molecule builder, Gaussian viewer and animator. Claude can build and clean up molecules, set up Gaussian jobs, read results, animate vibrations, optimisation steps and keyframes, and save pictures, videos and 3D models for PowerPoint. Open Clausto (desktop app or website), click the Claude button and turn on "Let Claude use Clausto". Everything stays on your computer: the connection is local (127.0.0.1).',
  author: { name: 'Clausto' },
  homepage: 'https://github.com/bogdanstoian2002-sys/Clausto-Chem',
  icon: 'icon.png',
  server: {
    type: 'node',
    entry_point: 'server/index.js',
    mcp_config: { command: 'node', args: ['${__dirname}/server/index.js'], env: { CLAUSTO_ORIGINS: '${user_config.extra_origins}' } },
  },
  tools: TOOLS.map((t) => ({ name: t.name, description: t.title })),
  prompts: [{ name: 'clausto_guide', description: 'How to build, animate and export in Clausto', text: 'Read the Clausto guide (clausto://guide) and follow it.' }],
  keywords: ['chemistry', 'molecules', 'gaussian', '3d', 'animation'],
  license: 'MIT',
  compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: '>=18.0.0' } },
  user_config: {
    extra_origins: {
      type: 'string',
      title: 'Other Clausto websites',
      description: 'Only if you host Clausto somewhere else: its address, e.g. https://example.com (comma separated). The desktop app and the official site always work.',
      required: false,
      default: '',
    },
  },
};
writeFileSync(join(ext, 'manifest.json'), JSON.stringify(manifest, null, 2));
// the bundle is CommonJS whatever folder it lands in
writeFileSync(join(ext, 'server', 'package.json'), JSON.stringify({ type: 'commonjs' }) + '\n');
copyFileSync(join(here, '..', 'web', 'public', 'icon-512.png'), join(ext, 'icon.png'));

const mcpb = join(here, 'node_modules', '.bin', process.platform === 'win32' ? 'mcpb.cmd' : 'mcpb');
execFileSync(mcpb, ['validate', join(ext, 'manifest.json')], { stdio: 'inherit', shell: process.platform === 'win32' });
execFileSync(mcpb, ['pack', ext, join(out, 'clausto.mcpb')], { stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' });
copyFileSync(join(ext, 'server', 'index.js'), join(out, 'clausto-connector.cjs'));

mkdirSync(pub, { recursive: true });
copyFileSync(join(out, 'clausto.mcpb'), join(pub, 'clausto.mcpb'));
copyFileSync(join(out, 'clausto-connector.cjs'), join(pub, 'clausto-connector.cjs'));
console.log('Clausto connector: apps/mcp/dist/clausto.mcpb and clausto-connector.cjs');
