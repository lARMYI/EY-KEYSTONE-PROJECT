/* The sweep. Every page the site serves, at phone width, checked for the four
   things that should never be true of any of them. */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const H = require('./helpers');

const REPO = path.join(__dirname, '..');

test('the page list matches what the repo actually serves', () => {
  const onDisk = fs.readdirSync(REPO).filter(f => f.endsWith('.html')).sort();
  const studioOnDisk = fs.readdirSync(path.join(REPO, 'studio'))
    .filter(f => f.endsWith('.html'))
    .filter(f => f !== 'preview.html')      /* framed, swept by preview.spec.js */
    .map(f => 'studio/' + f).sort();

  /* A page added to the repo but not to this list would never be swept — which
     is exactly how two non-existent pages once passed as "verified". */
  expect(H.SITE_PAGES.slice().sort()).toEqual(onDisk);
  expect(H.STUDIO_PAGES.slice().sort()).toEqual(studioOnDisk);
});

for (const pagePath of H.ALL_PAGES) {
  test(`${pagePath} loads clean at 390px`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await H.watchCSP(page);
    await H.seed(page);
    const seen = H.watch(page);

    const response = await page.goto('/' + pagePath, { waitUntil: 'networkidle' });
    expect(response.status(), 'page must exist').toBe(200);
    await page.waitForTimeout(800);
    await H.unlockGate(page);
    await page.waitForTimeout(900);

    /* Sweeping a page whose content is hidden proves nothing, so prove it is
       showing before judging it. The long briefing pages are held to a real
       word count because hiding them is exactly what the gate does; the studio
       pages only have to be non-empty, since build.html legitimately opens on
       a single Commission question. */
    const shown = await page.evaluate(() => ({
      locked: document.body.classList.contains('ks-locked'),
      text: document.body.innerText.replace(/\s+/g, ' ').trim().length,
      blocks: document.querySelectorAll('section, main > *').length
    }));
    expect(shown.locked, 'the page is still locked').toBe(false);
    expect(shown.blocks, 'the page rendered blocks').toBeGreaterThan(0);
    expect(shown.text, 'the page is blank').toBeGreaterThan(120);
    if (H.GATED_PAGES.indexOf(pagePath) !== -1) {
      expect(shown.text, 'a gated page swept while still hidden').toBeGreaterThan(2000);
    }

    expect(seen.errors, 'console and page errors').toEqual([]);
    expect(seen.external, 'external requests').toEqual([]);
    expect(await H.readCSP(page), 'CSP violations').toEqual([]);

    expect(seen.failedRequests, 'failed same-origin requests').toEqual([]);

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, 'horizontal overflow at 390px').toBeLessThanOrEqual(391);
  });
}

test('the briefing pages are gated, and the studio pages are not', async ({ page }) => {
  /* The gate is a real property of the deployed service: these pages must not
     render their content to someone who has not been let in. */
  for (const pagePath of H.GATED_PAGES) {
    await page.goto('/' + pagePath, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    const state = await page.evaluate(() => ({
      locked: document.body.classList.contains('ks-locked'),
      gate: !!document.getElementById('ks-access'),
      visible: document.body.innerText.replace(/\s+/g, ' ').trim().length
    }));
    expect(state.locked, `${pagePath} must start locked`).toBe(true);
    expect(state.gate, `${pagePath} must present the access gate`).toBe(true);
    expect(state.visible, `${pagePath} leaks content while locked`).toBeLessThan(600);
  }

  /* The studio is a separate app and carries no gate of its own. Stating it
     here means a change in either direction gets noticed. */
  await page.goto('/studio/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const studio = await page.evaluate(() => ({
    locked: document.body.classList.contains('ks-locked'),
    gate: !!document.getElementById('ks-access')
  }));
  expect(studio.locked).toBe(false);
  expect(studio.gate).toBe(false);
});

test('every section reveals after a full scroll', async ({ page }) => {
  /* Reveal starvation shipped once: sections scrolled past faster than
     IntersectionObserver could notify stayed permanently invisible. */
  for (const pagePath of H.STUDIO_PAGES) {
    await H.seed(page);
    await page.goto('/' + pagePath, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: 'html{scroll-behavior:auto !important}' });
    await page.evaluate(async () => {
      const step = window.innerHeight;
      for (let y = 0; y < document.body.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise(r => requestAnimationFrame(r));
      }
      window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(600);
    const hidden = await page.evaluate(() =>
      document.querySelectorAll('.reveal:not(.in)').length);
    expect(hidden, `${pagePath} has unrevealed sections`).toBe(0);
  }
});
