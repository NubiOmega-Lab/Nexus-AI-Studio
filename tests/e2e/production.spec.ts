import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.skip(process.env.NEXUS_PREVIEW !== '1', 'Production build verification only');

test('production build contains no invented demo fixtures and passes axe', async ({ page }) => {
  await page.goto('/#dashboard');
  await expect(page.getByRole('region', { name: 'Recent projects' })).toContainText('No projects yet');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  const results = await new AxeBuilder({ page: page as never }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations).toHaveLength(0);
  await page.screenshot({ path: 'docs/screenshots/dashboard-production-empty.png' });

  await page.goto('/#editor');
  await expect(page.getByRole('region', { name: 'Multitrack timeline' })).toContainText('Timeline is empty');
  const editorResults = await new AxeBuilder({ page: page as never }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(editorResults.violations).toHaveLength(0);
});
