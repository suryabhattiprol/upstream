import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { marked } from 'marked';
import { defineConfig, type Plugin } from 'vite';
import { fillNumbers } from './src/table/numbers.ts';

const root = import.meta.dirname;
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

/** Put METHOD.md and the numbers from public/data into the static pages. */
function staticContent(): Plugin {
  return {
    name: 'upstream-static-content',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const results = JSON.parse(read('public/data/results.json'));
        const gauges = JSON.parse(read('public/data/gauges.json'));
        const filled = fillNumbers(html, results, gauges);
        return filled.replace('<!--method-->', () => marked.parse(read('METHOD.md')) as string);
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [staticContent()],
  worker: { format: 'es' },
  server: { port: 5183, strictPort: true },
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: { main: resolve(root, 'index.html'), method: resolve(root, 'method.html') },
    },
  },
});
