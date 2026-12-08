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

test('each animal panel fills the centre of its arrow stop and opens its own photograph', async ({ page }) => {
  const panels = [
    ['30b', 'Two rabbits'], ['30d', 'Three birds'], ['30f', 'Four spotted animals'],
    ['30c', 'Two armadillos'], ['30a', 'Two violet birds'], ['30e', 'Two deer'], ['30g', 'Two bears'],
  ];
  await page.goto('/#gallery');
  await expect(page.locator('body')).toHaveClass(/scene-ready/);
  const title = page.locator('#walk-title');
  const next = page.locator('#walk-next');
  const canvas = page.locator('#room');
  await next.evaluate((button, firstTitle) => {
    for (let i = 0; i < 22 && document.querySelector('#walk-title').textContent !== firstTitle; i++) {
      button.click();
    }
  }, panels[0][1]);
  const bounds = await canvas.boundingBox();
  // On the former fixed-distance rail this point landed on blank plaster.
  const clickPanel = () => canvas.click({ position: { x: bounds.width / 2, y: bounds.height * 0.32 } });
  for (const [id, name] of panels) {
    await expect(title).toHaveText(name);
    await clickPanel();
    await expect(page.getByRole('dialog', { name, exact: true })).toHaveAttribute('data-work', id);
    await page.locator('#close-work').click();
    await next.click();
  }
  await page.goto('/#relief/30b');
  await expect(canvas).toHaveAttribute('data-inspected', '30b');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#closeup-title')).toHaveText('Three birds');
  await clickPanel();
  await expect(page.getByRole('dialog', { name: 'Three birds', exact: true })).toHaveAttribute('data-work', '30d');
});

test('View in 3D lifts the sculpture, supports turning and moving it, and restores the mount', async ({ page }) => {
  await page.addInitScript(() => {
    const hooks = window.__THREE_DEVTOOLS__ = new EventTarget();
    hooks.addEventListener('observe', ({ detail }) => {
      if (!detail.isWebGLRenderer) return;
      const render = detail.render;
      detail.render = function (scene, camera) {
        const pivot = scene.getObjectByName('Inspection pivot 08');
        if (pivot) window.testInspectionPivot = pivot;
        return render.call(this, scene, camera);
      };
    });
  });
  await page.goto('/#gallery');
  await page.waitForFunction(() => window.testInspectionPivot);
  const rest = await page.evaluate(() => window.testInspectionPivot.position.z);
  await page.goto('/#work/08');
  await page.getByRole('button', { name: 'View in 3D' }).click();
  await expect.poll(() => page.evaluate(() => window.testInspectionPivot.position.z - 0.30)).toBeCloseTo(rest, 4);
  const canvas = page.locator('#room');
  const box = await canvas.boundingBox();
  const x = box.x + box.width * .32, y = box.y + box.height * .46;
  async function drag(dx, dy) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  }
  await drag(350, 0);
  await expect.poll(() => page.evaluate(() => Math.abs(window.testInspectionPivot.quaternion.y))).toBeGreaterThan(.98);
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await drag(70, 40);
  await expect.poll(() => page.evaluate(() => window.testInspectionPivot.position.x)).toBeGreaterThan(.03);
  await page.getByRole('button', { name: 'Back to the tour' }).click();
  await expect.poll(() => page.evaluate(() => window.testInspectionPivot.position.toArray())).toEqual([0, 0, rest]);
  await expect.poll(() => page.evaluate(() => window.testInspectionPivot.quaternion.w)).toBe(1);
});
