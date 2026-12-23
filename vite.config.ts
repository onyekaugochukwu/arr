import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Engine files:
 *  - webr/  R compiled to WebAssembly, with base R and its recommended packages (from the webr npm package)
 *  - repo/  the CRAN packages that ship with arr (see scripts/fetch-packages.mjs), laid out like a CRAN repository
 * Both are served by the dev server and copied into dist/.
 */
const WEBR = 'node_modules/webr/dist';
const REPO = 'vendor/repo';
const SKIP = /^(tests|repl|esbuild\.d\.ts|webr\.cjs.*|webr\.mjs.*|webr\.js|webR)(\/|$)|\.map$/;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function engineFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of walk(WEBR)) {
    const rel = relative(WEBR, p).split('\\').join('/');
    if (!SKIP.test(rel)) out[`webr/${rel}`] = p;
  }
  for (const p of walk(REPO)) out[`repo/${relative(REPO, p).split('\\').join('/')}`] = p;
  return out;
}

const VIRTUAL = 'virtual:arr-packages';

function engineAssets(): Plugin {
  const files = engineFiles();
  const manifestPath = join(REPO, 'manifest.json');
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { r: '', packages: [] };
  return {
    name: 'arr-engine-assets',
    resolveId(id) {
      if (id === VIRTUAL) return '\0' + VIRTUAL;
    },
    load(id) {
      if (id === '\0' + VIRTUAL) return `export default ${JSON.stringify({ r: manifest.r, packages: manifest.packages })};`;
    },
    generateBundle() {
      for (const [name, path] of Object.entries(files)) this.emitFile({ type: 'asset', fileName: name, source: readFileSync(resolve(path)) });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\//, '');
        const file = files[path];
        if (!file) return next();
        res.setHeader('Content-Type', path.endsWith('.wasm') ? 'application/wasm' : path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.end(readFileSync(resolve(file)));
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [svelte(), engineAssets()],
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 8000,
  },
  server: {
    // webR runs fastest (and can interrupt R) on cross-origin-isolated pages.
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
  },
  optimizeDeps: { exclude: ['webr'] },
});
