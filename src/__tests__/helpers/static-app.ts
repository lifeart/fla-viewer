// Node-side helpers for the *.node.test.ts end-to-end tests: build the app for
// production and serve a build directory the way a static host does.
import { build, type Plugin } from 'vite';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));

const contentTypes: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json',
};

/** Build the app into a new temp directory. `base` is Vite's base: '/fla-viewer/' as deployed, './' for build:relative. */
export async function buildApp(base: string, name: string, plugins: Plugin[] = []): Promise<string> {
  const outDir = mkdtempSync(join(tmpdir(), `fla-viewer-${name}-`));
  // Vitest runs with NODE_ENV=test; build as production, as deploy.yml does
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build({ root, base, mode: 'production', logLevel: 'error', plugins, build: { outDir, emptyOutDir: true } });
  } finally {
    process.env.NODE_ENV = nodeEnv;
  }
  return outDir;
}

/**
 * A static server: the deployed directory is served under `mount` with the given
 * Cache-Control (GitHub Pages sends max-age=600), and the directory can be
 * swapped (a re-deploy) or the server stopped (offline) and started again.
 * Tests that check the service worker serves files offline pass 'no-store', so
 * the browser's HTTP cache can't answer in its place.
 */
export function staticServer(mount: string, cacheControl = 'max-age=600') {
  let dir = '';
  let server: Server | null = null;
  const handler = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (!path.startsWith(mount)) { res.writeHead(404).end(); return; }
    let file: string;
    try {
      file = normalize(join(dir, decodeURIComponent(path.slice(mount.length))));
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (file !== dir && !file.startsWith(dir + sep)) { res.writeHead(403).end(); return; }
    try {
      if (statSync(file).isDirectory()) file = join(file, 'index.html');
      const body = readFileSync(file);
      res.writeHead(200, { 'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream', 'Cache-Control': cacheControl });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  };
  return {
    deploy(outDir: string) { dir = normalize(outDir); },
    /** Start (or start again, on a free port) and resolve to the app's URL. */
    async listen(): Promise<string> {
      const s = createServer(handler);
      await new Promise<void>((resolve, reject) => {
        s.once('error', reject);
        s.listen(0, '127.0.0.1', () => { s.off('error', reject); resolve(); });
      });
      server = s;
      return `http://127.0.0.1:${(s.address() as { port: number }).port}${mount}`;
    },
    async close(): Promise<void> {
      const s = server;
      server = null;
      if (!s) return;
      s.closeAllConnections();
      await new Promise<void>(resolve => s.close(() => resolve()));
    },
  };
}

/** Resolve once the page has an active service worker. */
export async function waitForActiveWorker(page: import('playwright').Page): Promise<void> {
  await page.evaluate(async () => {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('no service worker became active')), 30_000)),
    ]);
    if (!registration.active) throw new Error('no active service worker');
  });
}

export const launchOptions = () => (process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
