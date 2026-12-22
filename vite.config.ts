import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function pdfjsStaticAssets(): Plugin {
  const pdfjsDir = path.resolve('node_modules/pdfjs-dist');
  const folders = ['cmaps', 'standard_fonts'] as const;
  return {
    name: 'qingtu-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const clean = (req.url ?? '').split('?')[0].replace(/^\/+/, '');
        const [folder, ...rest] = clean.split('/');
        if (!folders.includes(folder as (typeof folders)[number]) || !rest.length || rest.some(p => p === '..' || p === '.')) {
          next();
          return;
        }
        const target = path.join(pdfjsDir, folder, ...rest);
        if (!target.startsWith(path.join(pdfjsDir, folder)) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
          next();
          return;
        }
        res.setHeader('Content-Type', target.endsWith('.bcmap') ? 'application/octet-stream' : 'font/otf');
        fs.createReadStream(target).pipe(res);
      });
    },
    closeBundle() {
      const outRoot = path.resolve('dist/pdfjs');
      for (const folder of folders) {
        const src = path.join(pdfjsDir, folder);
        if (fs.existsSync(src)) {
          fs.cpSync(src, path.join(outRoot, folder), { recursive: true });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsStaticAssets()],
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/.tooling/**','**/tmp/**','**/output/**','**/test-results/**','**/playwright-report/**'] } }, optimizeDeps: { include: ['@tiptap/core','@tiptap/react','@tiptap/starter-kit'] },
  clearScreen: false,
  build: { target: 'es2022', chunkSizeWarningLimit: 650 },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
