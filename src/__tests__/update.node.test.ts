// End-to-end re-deploy check: serve one build the way GitHub Pages does
// (base path, Cache-Control: max-age=600), replace it with a newer build, and
// check that tabs which already cached the app pick up the new version.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type Plugin } from 'vite';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { rmSync } from 'node:fs';
import { buildApp, launchOptions, staticServer, waitForActiveWorker } from './helpers/static-app';

/** Stamp a build so a page can tell which one it runs: in the HTML and in the app chunk. */
function buildStamp(id: string): Plugin {
  return {
    name: 'test-build-stamp',
    transformIndexHtml: html => html.replace('</head>', `<meta name="build-id" content="${id}"></head>`),
    transform(code, moduleId) {
      if (moduleId.endsWith('/src/main.ts')) return `${code}\nwindow.__buildId = ${JSON.stringify(id)};\n`;
    },
  };
}

const builds = [
  { name: 'GitHub Pages build', base: '/fla-viewer/', mount: '/fla-viewer/' },
  { name: 'relative build', base: './', mount: '/any/folder/' },
];

const buildIdOf = (page: Page) => page.evaluate(() => (window as unknown as { __buildId?: string }).__buildId);
const noticeOf = (page: Page) => page.locator('.pwa-notice');

describe.each(builds)('re-deploy updates ($name)', ({ base, mount }) => {
  let v1: string;
  let v2: string;
  let server: ReturnType<typeof staticServer>;
  let appUrl: string;
  let browser: Browser;

  beforeAll(async () => {
    v1 = await buildApp(base, 'v1', [buildStamp('v1')]);
    v2 = await buildApp(base, 'v2', [buildStamp('v2')]);
    server = staticServer(mount);
    server.deploy(v1);
    appUrl = await server.listen();
    browser = await chromium.launch(launchOptions());
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
    for (const dir of [v1, v2]) if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('offers the new version, switches the tab that accepts it, and leaves the other tabs alone', async () => {
    server.deploy(v1);
    const context: BrowserContext = await browser.newContext();
    const tabA = await context.newPage();
    await tabA.goto(appUrl);
    await waitForActiveWorker(tabA);
    expect(await buildIdOf(tabA)).toBe('v1');
    const tabB = await context.newPage();
    await tabB.goto(appUrl);
    expect(await buildIdOf(tabB)).toBe('v1');

    server.deploy(v2);

    // The next visit still opens the cached v1 instantly, then finds v2 and asks
    await tabA.reload();
    expect(await buildIdOf(tabA)).toBe('v1');
    await expect(noticeOf(tabA).textContent({ timeout: 30_000 })).resolves.toContain('new version');

    await tabA.locator('.pwa-notice button', { hasText: 'Reload' }).click();
    await tabA.waitForFunction(() => (window as unknown as { __buildId?: string }).__buildId === 'v2', undefined, { timeout: 30_000 });
    expect(await tabA.locator('meta[name="build-id"]').getAttribute('content')).toBe('v2');

    // The other tab keeps its file and its version, and is told about the update
    expect(await buildIdOf(tabB)).toBe('v1');
    await expect(noticeOf(tabB).textContent({ timeout: 30_000 })).resolves.toContain('updated in another tab');

    // v2 is what the cache now serves, with the server gone too
    await server.close();
    await tabA.reload();
    expect(await buildIdOf(tabA)).toBe('v2');
    await context.close();
    appUrl = await server.listen();
  }, 120_000);

  it('switches to the new version on the next visit after "Later" once every tab is closed', async () => {
    server.deploy(v1);
    const context = await browser.newContext();
    const tab = await context.newPage();
    await tab.goto(appUrl);
    await waitForActiveWorker(tab);

    server.deploy(v2);
    await tab.reload();
    await expect(noticeOf(tab).textContent({ timeout: 30_000 })).resolves.toContain('new version');
    await tab.locator('.pwa-notice button', { hasText: 'Later' }).click();
    expect(await buildIdOf(tab)).toBe('v1');
    await tab.close();

    // With no tab left on v1, the waiting worker activates; the next visit is v2
    let next = await context.newPage();
    for (let attempt = 0; attempt < 20; attempt++) {
      await next.goto(appUrl);
      if (await buildIdOf(next) === 'v2') break;
      await next.close();
      await new Promise(resolve => setTimeout(resolve, 250));
      next = await context.newPage();
    }
    expect(await buildIdOf(next)).toBe('v2');
    await context.close();
  }, 120_000);
});
