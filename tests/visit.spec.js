import { expect, test } from '@playwright/test';

test('visitors can move from the index to a photograph, inspect the work in 3D and return', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + response.url());
  });

  await page.goto('/#galerie');
  await expect(page).toHaveURL(/#gallery$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('body')).toHaveClass(/scene-ready/);
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await page.getByRole('button', { name: /A change of worlds/i }).click();
  const details = page.getByRole('dialog', { name: 'A change of worlds' });
  await expect(details).toBeVisible();
  await expect(details.getByText('Materials', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Installation view', exact: true }).click();
  await page.getByRole('button', { name: 'Enlarge photograph' }).click();
  const zoom = page.getByRole('dialog', { name: 'Enlarged photograph' });
  const photograph = zoom.getByRole('img', { name: /Installation view of A change of worlds/ });
  await expect(photograph).toBeVisible();
  await expect.poll(() => photograph.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
  await zoom.getByRole('button', { name: 'Close' }).click();
  await details.getByRole('button', { name: 'View in 3D' }).click();
  await expect(page.locator('#room')).toHaveAttribute('data-inspected', '03');
  await expect(page.getByRole('heading', { name: 'A change of worlds' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to the tour' }).click();
  await expect(page.getByRole('heading', { name: 'Artwork index' })).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe('mobile photo catalogue', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('visitors without WebGL can search an original title and open its English record', async ({ page }) => {
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === 'webgl' || type === 'webgl2') return null;
        return getContext.call(this, type, ...args);
      };
    });
    await page.goto('/');
    await expect(page.getByText('You can explore the exhibition in photographs on this device.')).toBeVisible();
    await page.getByRole('button', { name: 'Search artworks' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Search artworks' });
    const search = dialog.getByRole('searchbox');
    await search.fill('no-such-title');
    await expect(page.getByText('No works match your search.')).toBeVisible();
    await search.fill('Cambio de mundo');
    await dialog.getByRole('button', { name: /A change of worlds/i }).tap();
    await expect(page).toHaveURL(/#work\/03$/);
    await expect(page.getByRole('heading', { name: 'A change of worlds' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'View in 3D' })).toBeHidden();
    await expect(page.locator('#work-photo')).toHaveAttribute('alt', /pale green oval/);
  });
});
