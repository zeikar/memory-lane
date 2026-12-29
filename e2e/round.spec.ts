import { type Page, expect, test } from '@playwright/test';
import { encodeChallenge, roundCenter } from '../src/challenge';
import { HALF, type Pt, makeProjection } from '../src/geo';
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
          name: 'Testville',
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
  await page.getByRole('radio', { name: level }).check();
  await page.getByRole('button', { name: 'Start drawing Testville' }).click();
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

  // Only the skipped street comes round again. Drawn right this time, it would be a new best.
  await button(page, 'Retry missed').click();
  await expect(page.locator('#prompt-count')).toHaveText('1 / 1');
  await drag(page, STREETS[(await page.locator('#prompt-text').innerText()).replace('Draw ', '')]!);
  await page.waitForTimeout(600);
  await button(page, 'Check').click();
  await page.waitForTimeout(600);
  await button(page, 'See how you did').click();
  await expect(page.locator('#compare')).toContainText('Only the streets you missed');
  await expect(button(page, 'Challenge a friend')).toBeHidden();

  await button(page, 'Play again').click();
  await expect(page.locator('#prompt-count')).toHaveText(`1 / ${count}`);

  // Nothing drawn yet, so Back leaves without asking, with the place still picked.
  await page.goBack();
  await expect(button(page, 'Start drawing Testville')).toBeEnabled();
  // The retry didn't touch the best score.
  await expect(page.getByRole('group', { name: 'Your places' }).getByRole('button', { name: 'Testville' })).toHaveText(
    'Testville75',
  );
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
  // From just outside the sheet, as a street running off it is drawn.
  await drag(page, [{ x: -520, y: 250 }, { x: 480, y: 250 }]);

  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('button', { name: 'Change place or help level' }).click();
  await expect(button(page, 'Undo')).toBeEnabled();

  const asked = page.waitForEvent('dialog').then((d) => d.accept());
  await page.goBack();
  await asked;
  await expect(button(page, 'Start drawing Testville')).toBeVisible();
});

test('a challenge link sets up the same round, with a score to beat', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // Stands in for the analytics script, which hears of history changes too: it must never see the place.
  await page.route('./', async (route) => {
    const html = await (await route.fetch()).text();
    const spy = `<script>window.seen = [location.href]; addEventListener('popstate', () => seen.push(location.href));</script>`;
    const marker = '<!-- Page views on the published site only';
    expect(html).toContain(marker);
    await route.fulfill({ contentType: 'text/html', body: html.replace(marker, spy + marker) });
  });
  await page.reload();
  await start(page, 'Landmarks');
  await drag(page, STREETS['North Road']!);
  await button(page, 'Reveal the real map').click();
  await expect(page.locator('#announce')).toContainText('out of 100.');
  const score = await page.locator('#score').innerText();
  await button(page, 'Challenge a friend').click();
  await expect(button(page, 'Link copied')).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());

  await page.goto(link);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Someone scored ${score} on Testville, Testland. Beat it.`);
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen.length).toBeGreaterThan(1);
  expect([...seen, page.url()].join()).not.toContain('#');
  await button(page, 'Take the challenge').click();
  // The link's location is rounded, so the town sits a little to one side on this sheet.
  const shift = makeProjection(roundCenter(CENTER))(CENTER);
  const shifted = ({ x, y }: Pt) => ({ x: x + shift.x, y: y + shift.y });
  for (const [a, b] of Object.values(STREETS)) await drag(page, [shifted(a), shifted(b)]);
  await button(page, 'Reveal the real map').click();
  await expect(page.locator('#compare')).toHaveText(`You beat them, 100 to ${score}.`);

  await button(page, 'New place').click();
  await expect(page.getByLabel('Place', { exact: true })).toBeVisible();
});

test('a one-street challenge asks the same streets in the same order', async ({ page }) => {
  const streets = ['West Street', 'North Road'];
  const payload = encodeChallenge({ center: CENTER, label: 'Testville', mode: 'quiz', score: 50, streets });
  await page.goto('about:blank');
  await page.goto(`./#c=${payload}`);
  await button(page, 'Take the challenge').click();
  await expect(page.locator('#prompt-count')).toHaveText('1 / 2');
  await expect(page.locator('#prompt-text')).toHaveText('Draw West Street');

  // A reload keeps the challenge.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Someone scored 50');
  await button(page, 'Pick your own place instead').click();
  await expect(page.getByLabel('Place', { exact: true })).toBeVisible();

  // Another link in the same tab, while a round is under way.
  await page.goto(`./#c=${payload}`);
  await button(page, 'Take the challenge').click();
  await drag(page, STREETS['West Street']!);
  const other = `./#c=${encodeChallenge({ center: CENTER, label: 'Elsewhere', mode: 'roads', score: 7, streets: [] })}`;
  // Turned down, it is gone: leaving later goes back to the first challenge.
  page.once('dialog', (d) => d.dismiss());
  await page.goto(other);
  await expect(button(page, 'Undo')).toBeEnabled();
  page.once('dialog', (d) => d.accept());
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Someone scored 50');

  await button(page, 'Take the challenge').click();
  await drag(page, STREETS['West Street']!);
  page.once('dialog', (d) => d.accept());
  await page.goto(other);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Someone scored 7 on Elsewhere. Beat it.');

  // And while the map is still loading.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.goto('about:blank');
  await page.route('https://tiles.openfreemap.org/planet', async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto(`./#c=${payload}`);
  await button(page, 'Take the challenge').click();
  await page.goto(other);
  answer();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Someone scored 7 on Elsewhere. Beat it.');

  await page.goto('about:blank');
  await page.goto('./#c=cut-short');
  await expect(page.locator('#note')).toContainText('That challenge link is damaged.');
});

test('a search that finds nothing says so where it can be seen', async ({ page }) => {
  await page.route('https://nominatim.openstreetmap.org/search?**', (route) => route.fulfill({ json: [] }));
  await page.getByLabel('Place', { exact: true }).fill('Nowhere');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.locator('#note')).toContainText('No place by that name.');
  await expect(page.locator('#note')).toBeInViewport({ ratio: 1 });
});

test('a search that comes back late leaves the round alone', async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('https://nominatim.openstreetmap.org/search?**', async (route) => {
    await held;
    await route.fulfill({ json: [{ lat: '10', lon: '10', name: 'Late', display_name: 'Late' }] });
  });
  await page.getByLabel('Place', { exact: true }).fill('Late');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: 'Shibuya, Tokyo' }).click();
  const answered = page.waitForResponse(/nominatim/);
  answer();
  await answered;
  await expect(page.getByRole('button', { name: 'Search' })).toBeEnabled();
  await expect(button(page, 'Start drawing Shibuya, Tokyo')).toBeEnabled();
});
