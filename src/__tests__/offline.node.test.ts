// End-to-end offline check: build the app as it is deployed (GitHub Pages base
// path) and as `npm run build:relative` makes it (served from an arbitrary
// folder), load it once online, shut the server down, and use it again.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp, launchOptions, staticServer, waitForActiveWorker } from './helpers/static-app';

const builds = [
  { name: 'GitHub Pages build', base: '/fla-viewer/', mount: '/fla-viewer/' },
  { name: 'relative build', base: './', mount: '/any/folder/' },
];

describe.each(builds)('offline support ($name)', ({ base, mount }) => {
  let outDir: string;
  let server: ReturnType<typeof staticServer>;
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let appUrl: string;
  const offsiteRequests: string[] = [];

  beforeAll(async () => {
    outDir = await buildApp(base, 'offline');
    server = staticServer(mount, 'no-store');
    server.deploy(outDir);
    appUrl = await server.listen();

    browser = await chromium.launch(launchOptions());
    context = await browser.newContext();
    const origin = new URL(appUrl).origin;
    context.on('request', request => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.origin !== origin) offsiteRequests.push(request.url());
    });
    page = await context.newPage();

    // First visit, online: the service worker installs and precaches the app
    await page.goto(appUrl);
    await waitForActiveWorker(page);

    // Go offline for real: nothing serves the app any more
    await server.close();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  it('reloads with the server gone', async () => {
    const response = await page.reload();
    expect(response?.ok()).toBe(true);
    expect(response?.fromServiceWorker()).toBe(true);
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    expect(await page.title()).toContain('FLA Viewer');
    await expect(page.locator('#drop-zone').isVisible()).resolves.toBe(true);
  });

  it('opens index.html by name offline', async () => {
    const tab = await context.newPage();
    const response = await tab.goto(`${appUrl}index.html`);
    expect(response?.ok()).toBe(true);
    await expect(tab.locator('#drop-zone').isVisible()).resolves.toBe(true);
    await tab.close();
  });

  it('opens a URL with a query string (embed mode) offline', async () => {
    const embed = await context.newPage();
    const response = await embed.goto(`${appUrl}?embed=true`);
    expect(response?.ok()).toBe(true);
    await expect(embed.evaluate(() => document.body.classList.contains('embed-mode'))).resolves.toBe(true);
    await embed.close();
  });

  it('opens the built-in sample and plays it offline', async () => {
    await page.locator('#load-sample-btn').click();
    await page.waitForFunction(() => document.getElementById('viewer')?.classList.contains('active'), undefined, { timeout: 30_000 });
    // The stage has drawn something (any pixel that is not fully transparent)
    const drewSomething = await page.waitForFunction(() => {
      const canvas = document.getElementById('stage') as HTMLCanvasElement;
      if (!canvas.width || !canvas.height) return false;
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true;
      return false;
    }, undefined, { timeout: 10_000 }).then(() => true);
    expect(drewSomething).toBe(true);
  });

  it('serves every built file from the cache, including lazily loaded export chunks and fonts', async () => {
    const files = readdirSync(join(outDir, 'assets'))
      .filter(name => /\.(js|css|woff2)$/.test(name))
      .map(name => `${mount}assets/${name}`);
    expect(files.some(name => name.includes('mp4-muxer'))).toBe(true);
    expect(files.some(name => name.endsWith('.woff2'))).toBe(true);

    const failed = await page.evaluate(async urls => {
      const results = await Promise.all(urls.map(async url => {
        try {
          return (await fetch(url)).ok ? null : url;
        } catch {
          return url;
        }
      }));
      return results.filter(Boolean);
    }, files);
    expect(failed).toEqual([]);
  });

  it('loads the export libraries offline', async () => {
    const muxer = readdirSync(join(outDir, 'assets')).find(name => name.startsWith('mp4-muxer') && name.endsWith('.js'))!;
    // A string, so Vitest doesn't rewrite the import() for Node
    const exported = await page.evaluate(`import(${JSON.stringify(`${mount}assets/${muxer}`)}).then(m => Object.keys(m).length)`);
    expect(exported).toBeGreaterThan(0);
  });

  it('draws text in the bundled font offline', async () => {
    // load() resolves to the faces it loaded; an empty list would mean no @font-face is registered
    const loaded = await page.evaluate(async () => {
      const faces = await document.fonts.load('16px "Press Start 2P"', 'Hello Привет');
      return faces.map(face => face.status);
    });
    expect(loaded.length).toBeGreaterThanOrEqual(2);
    expect(loaded.every(status => status === 'loaded')).toBe(true);
  });

  it('is installable: the manifest and its icons are cached', async () => {
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(manifestHref).toBe(`${base}manifest.webmanifest`);
    expect(new URL(manifestHref!, appUrl).pathname).toBe(`${mount}manifest.webmanifest`);
    const manifest = await page.evaluate(async href => (await fetch(href)).json(), manifestHref!);
    expect(manifest.display).toBe('standalone');
    // start_url and scope resolve (against the manifest) to the folder the app is served from
    const manifestUrl = new URL(manifestHref!, appUrl);
    expect(new URL(manifest.start_url, manifestUrl).pathname).toBe(mount);
    expect(new URL(manifest.scope, manifestUrl).pathname).toBe(mount);
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    const iconsOk = await page.evaluate(async ({ icons, href }) => Promise.all(
      icons.map(async (icon: { src: string }) => (await fetch(new URL(icon.src, new URL(href, location.href)))).ok),
    ), { icons: manifest.icons, href: manifestHref! });
    expect(iconsOk.every(Boolean)).toBe(true);
  });

  it('does not answer a missing file with the app', async () => {
    const tab = await context.newPage();
    // Not precached (the social preview image) and the server is gone: a network error, not index.html
    const response = await tab.goto(`${appUrl}og-image.png`).catch(() => null);
    expect(response?.ok() ?? false).toBe(false);
    await tab.close();
  });

  it('never contacts another origin (no font CDN or other network dependency)', () => {
    expect(offsiteRequests).toEqual([]);
  });

  it('precaches the app but not the large social preview image', () => {
    const sw = readFileSync(join(outDir, 'sw.js'), 'utf8');
    expect(sw).toContain('index.html');
    expect(sw).not.toContain('og-image.png');
  });
});
