import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SHOT_DIR = join(process.cwd(), 'docs', 'screenshots');
mkdirSync(SHOT_DIR, { recursive: true });

const MODULES = [
  { id: 'dashboard', label: 'Dashboard', heading: 'Dashboard' },
  { id: 'editor', label: 'Editor', heading: 'Editor' },
  { id: 'templates', label: 'Template Studio', heading: 'Template Studio' },
  { id: 'clipper', label: 'AI Video Clipper', heading: 'AI Video Clipper' },
  { id: 'voice', label: 'Voice Studio', heading: 'Voice Studio' },
  { id: 'agents', label: 'Agent Office', heading: 'Agent Office' },
  { id: 'skills', label: 'Skills Hub', heading: 'Skills Hub' },
  { id: 'render', label: 'Render Center', heading: 'Render Center' },
  { id: 'settings', label: 'Settings', heading: 'Settings' },
];

async function openModule(page: Page, label: string) {
  await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: label }).click();
  await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
}

for (const mod of MODULES) {
  test(`screenshots: ${mod.label} at 1440x900`, async ({ page }) => {
    await page.goto(`/#${mod.id}`);
    await expect(page.getByRole('heading', { level: 1, name: mod.heading })).toBeVisible();
    await page.screenshot({ path: join(SHOT_DIR, `${mod.id}-1440x900.png`), fullPage: false });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test(`accessibility (axe WCAG AA): ${mod.label}`, async ({ page }) => {
    await page.goto(`/#${mod.id}`);
    await expect(page.getByRole('heading', { level: 1, name: mod.heading })).toBeVisible();
    // @axe-core/playwright bundles an older playwright-core type; runtime page is compatible.
    const results = await new AxeBuilder({ page: page as never }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations, JSON.stringify(results.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.html) })), null, 2)).toHaveLength(0);
  });
}

test('responsive: 1280x800 and 1920x1080 without clipping across modules', async ({ page }) => {
  for (const [width, height] of [[1280, 800], [1920, 1080]] as const) {
    await page.setViewportSize({ width, height });
    for (const mod of MODULES) {
      await page.goto(`/#${mod.id}`);
      await expect(page.getByRole('heading', { level: 1, name: mod.heading })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow, `${mod.label} overflows at ${width}x${height}`).toBe(false);
      if (width === 1280 && (mod.id === 'dashboard' || mod.id === 'editor')) {
        await page.screenshot({ path: join(SHOT_DIR, `${mod.id}-1280x800.png`) });
      }
      if (width === 1920 && (mod.id === 'dashboard' || mod.id === 'editor')) {
        await page.screenshot({ path: join(SHOT_DIR, `${mod.id}-1920x1080.png`) });
      }
    }
  }
});

test('interaction: core workflows remain usable in the running app', async ({ page }) => {
  await page.goto('/#dashboard');
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project name').fill('Windows QA Cut');
  await page.getByRole('dialog', { name: 'Create project' }).getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('region', { name: 'Recent projects' })).toContainText('Windows QA Cut');

  await openModule(page, 'Editor');
  await expect(page.getByRole('region', { name: 'Multitrack timeline' })).toBeVisible();
  await openModule(page, 'Template Studio');
  await page.getByRole('button', { name: 'Use Template' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Editor' })).toBeVisible();

  await openModule(page, 'Skills Hub');
  await page.getByLabel('Repository URL').fill('github.com/qa/unreviewed-skill');
  await page.getByRole('button', { name: 'Inspect source' }).click();
  await expect(page.getByRole('region', { name: 'Skill registry' })).toContainText('Pending review — cannot execute');

  await openModule(page, 'Render Center');
  await page.getByRole('button', { name: 'Start render' }).click();
  await expect(page.getByRole('region', { name: 'Render queue' })).toContainText('Pending verification');
});

test('visual review regressions: dashboard actions visible, ruler shows MM:SS', async ({ page }) => {
  await page.goto('/#dashboard');
  const firstRow = page.getByRole('row', { name: /Launch Cut — Product Promo/ });
  await expect(firstRow.getByRole('button', { name: 'Delete Launch Cut — Product Promo' })).toBeVisible();
  await expect(firstRow.getByRole('button', { name: 'Duplicate Launch Cut — Product Promo' })).toBeVisible();

  await page.goto('/#editor');
  const ruler = page.getByRole('slider', { name: 'Playhead position' });
  await expect(ruler.locator('em').first()).toHaveText('00:00');
  await expect(ruler.locator('em').nth(1)).toHaveText('00:05');
});

test('keyboard navigation: focus ring visible and tabs navigable', async ({ page }) => {
  await page.goto('/#editor');
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el ? getComputedStyle(el).outlineStyle : 'none';
  });
  expect(['solid', 'auto']).toContain(outline);
  const mediaTab = page.getByRole('tab', { name: 'Media' });
  await mediaTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Effects' })).toHaveAttribute('aria-selected', 'true');
});
