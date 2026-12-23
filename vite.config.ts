import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { marked } from 'marked';
import { defineConfig, type Plugin } from 'vite';
import { resultsHtml } from './src/results.ts';

const root = import.meta.dirname;
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

/** Put METHOD.md and the test results into the method page. */
function methodPage(): Plugin {
  return {
    name: 'upstream-method-page',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (!html.includes('<!--method-->')) return html;
        const results = JSON.parse(read('pipeline/v2/out/results.json'));
        const method = marked.parse(read('METHOD.md')) as string;
        return html
          .replace('<!--method-->', () => method
            .replaceAll('<table>', '<div class="scroll"><table>')
            .replaceAll('</table>', '</table></div>')
            // The results sit right under the page's title.
            .replace('</h1>', () => `</h1>${resultsHtml(results)}`));
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [methodPage()],
  server: { port: 5183, strictPort: true },
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: { main: resolve(root, 'index.html'), method: resolve(root, 'method.html') },
    },
  },
});
