import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// OpenChemLib's force-field tables are not in its package exports, so point an alias at the file.
const require = createRequire(join(__dirname, '../../packages/chem/package.json'));
const oclResources = join(dirname(require.resolve('openchemlib')), 'resources.json');

// base './' so the build works from any folder or iframe host
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  resolve: { alias: [{ find: /^ocl-resources\.json/, replacement: oclResources }] },
  build: { chunkSizeWarningLimit: 1600 },
});
