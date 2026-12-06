import { expect, test } from '@playwright/test';

import { frameIndex } from './frames';

const PLATES = [
  { mode: 'learn', pick: (f) => (f.lesson as { step: number } | null)?.step === 2, title: 'STEP 2', sub: 'THE TERMS' },
  { mode: 'learn', pick: (f) => (f.question as { number: number } | null)?.number === 3, title: 'CHECK 3', sub: 'OF 3' },
  { mode: 'debate', pick: (f) => f.stage === 'crossexam', title: 'ROUND 3', sub: 'CROSS-EXAMINATION' },
] as const;

for (const plate of PLATES) {
  test(`the plate reads ${plate.title} ${plate.sub}`, async ({ page }) => {
    await page.goto(`/?mock=${plate.mode}&frame=${frameIndex(plate.mode, plate.pick as never)}`);
    await expect(page.locator('.round-plate__title')).toHaveText(plate.title);
    await expect(page.locator('.round-plate__stage')).toHaveText(plate.sub);
  });
}

test('the learn report offers the next rung, and a click only asks', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); // the whole finish at once
  const said: string[] = [];
  page.on('console', (m) => m.type() === 'info' && said.push(m.text()));
  await page.goto(`/?mock=learn&frame=${frameIndex('learn', (f) => f.stage === 'verdict')}`);

  // The banner, not the screen reader's copy of the same words.
  await expect(page.locator('.decision__banner')).toHaveText("YOU'VE GOT IT");
  await expect(page.getByRole('button', { name: 'SPAR WITH IT' })).toHaveCount(0);
  await page.getByRole('button', { name: 'DEBATE WITH IT' }).click();
  expect(said).toContain('Let me debate with it.');
  // The screen is the server's to change; a click alone leaves the report up.
  await expect(page.locator('.decision__title')).toHaveText('THE REPORT');
});

test('the mic toggle shuts the bot’s ears and says so', async ({ page }) => {
  await page.goto(`/?mock=debate&frame=${frameIndex('debate', (f) => f.stage === 'rebuttal')}`);
  const mic = page.getByRole('button', { name: 'MIC ON' });
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await mic.click();
  await expect(page.getByRole('button', { name: 'MIC OFF' })).toHaveAttribute('aria-pressed', 'false');
});
