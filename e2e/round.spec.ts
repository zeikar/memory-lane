import { type Page, expect, test } from '@playwright/test';
import { HALF, type Pt } from '../src/geo';
import { CENTER, STREETS, tileDataUrl } from './town';

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => {
    throw err;
  });
  // Nothing leaves the machine: the map and the search are canned, anything else (fonts) is dropped.
  await page.route(/^https:/, (route) => route.abort());
  await page.route('https://nominatim.openstreetmap.org/search?**', (route) =>
    route.fulfill({
      json: [
        {
          lat: String(CENTER.lat),
          lon: String(CENTER.lon),
          display_name: 'Testville, Testland',
          address: { suburb: 'Testville', country: 'Testland' },
        },
      ],
    }),
  );
  await page.route('https://tiles.openfreemap.org/planet', (route) =>
    route.fulfill({ json: { tiles: [tileDataUrl()] } }),
  );
  await page.goto('./');
});

async function start(page: Page, level: string): Promise<void> {
  await page.getByLabel('Place', { exact: true }).fill('Testville');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('radio', { name: new RegExp(`^${level} `) }).check();
  await page.getByRole('button', { name: 'Start drawing Testville, Testland' }).click();
  await expect(page.getByRole('toolbar')).toBeVisible();
}

async function drag(page: Page, [from, to]: [Pt, Pt]): Promise<void> {
  const sheet = page.locator('#sheet');
  await sheet.scrollIntoViewIfNeeded();
  const box = (await sheet.boundingBox())!;
  const at = (p: Pt) =>
    [box.x + ((p.x + HALF) / (2 * HALF)) * box.width, box.y + ((HALF - p.y) / (2 * HALF)) * box.height] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at(to), { steps: 10 });
  await page.mouse.up();
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('a round of one street at a time', async ({ page }) => {
  await start(page, 'One street at a time');
  const count = Object.keys(STREETS).length;

  for (let n = 1; n <= count; n++) {
    await expect(page.locator('#prompt-count')).toHaveText(`${n} / ${count}`);
    const name = (await page.locator('#prompt-text').innerText()).replace('Draw ', '');
    // The last one is skipped.
    if (n < count) await drag(page, STREETS[name]!);
    // The button ignores a second press within half a second (STEP_GUARD in main.ts).
    await page.waitForTimeout(600);
    await button(page, n < count ? 'Check' : 'Skip').click();
    await expect(page.locator('.prompt-line')).toHaveText(n < count ? 'Spot on.' : 'Skipped.');
    await page.waitForTimeout(600);
    await button(page, n < count ? 'Next street' : 'See how you did').click();
  }

  await expect(page.getByRole('complementary', { name: 'Result' })).toBeVisible();
  // The score counts up, so a higher one would pass through 75; the announcement comes at the end.
  await expect(page.locator('#announce')).toContainText('Score 75 out of 100.');
  await expect(page.locator('#score')).toHaveText('75');
  await expect(page.getByRole('list', { name: 'Your streets' }).getByRole('listitem')).toHaveCount(count);
  await expect(page.getByText('skipped', { exact: true })).toHaveCount(1);

  await button(page, 'Play again').click();
  await expect(page.locator('#prompt-count')).toHaveText(`1 / ${count}`);

  // Nothing drawn yet, so Back leaves without asking, with the place still picked.
  await page.goBack();
  await expect(button(page, 'Start drawing Testville, Testland')).toBeEnabled();
});

test('drawing every street at once', async ({ page }) => {
  await start(page, 'Landmarks');
  const reveal = button(page, 'Reveal the real map');
  await expect(reveal).toBeDisabled();

  const wrong: [Pt, Pt] = [{ x: -400, y: -400 }, { x: 400, y: 400 }];
  await drag(page, wrong);
  await button(page, 'Undo').click();
  await expect(reveal).toBeDisabled();

  await drag(page, wrong);
  await button(page, 'Eraser').click();
  await drag(page, [{ x: -50, y: 50 }, { x: 50, y: -50 }]);
  await expect(reveal).toBeDisabled();

  await button(page, 'Pen').click();
  for (const street of Object.values(STREETS)) await drag(page, street);
  await reveal.click();

  await expect(page.locator('#score')).toHaveText('100');
  await expect(page.locator('#best li')).toHaveCount(4);
  await expect(page.locator('#forgot-wrap')).toBeHidden();

  const download = page.waitForEvent('download');
  await button(page, 'Save image').click();
  expect((await download).suggestedFilename()).toBe('memory-lane-100.png');
});

test('leaving an unrevealed drawing asks first', async ({ page }) => {
  await start(page, 'Landmarks');
  await drag(page, STREETS['North Road']!);

  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('button', { name: 'Change place or help level' }).click();
  await expect(button(page, 'Undo')).toBeEnabled();

  const asked = page.waitForEvent('dialog').then((d) => d.accept());
  await page.goBack();
  await asked;
  await expect(button(page, 'Start drawing Testville, Testland')).toBeVisible();
});
