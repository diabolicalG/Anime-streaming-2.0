import { test, expect } from '@playwright/test';

/**
 * End-to-end browser flow against the real stack:
 *   search "Naruto" -> open the anime -> episode plays inline
 *   -> go to the next episode (detail grid, then WatchPage next link).
 */
test('search, play an episode, go to the next one', async ({ page }) => {
  // 0. Authenticate: the app gates /anime behind sign-in. Register a
  // throwaway user via the API; the auth cookies land in this context.
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  const registerRes = await page.request.post('/api/auth/register', {
    data: {
      email: `e2e-${suffix}@example.com`,
      username: `e2e_${suffix}`,
      password: 'e2e-password-123',
    },
  });
  expect(registerRes.ok(), `register failed: ${registerRes.status()}`).toBe(true);

  // 1. Search from the home page header autocomplete.
  await page.goto('/anime');
  const searchInput = page.getByPlaceholder('Titles, people, genres');
  await searchInput.fill('Naruto');

  const suggestion = page
    .locator('button.kuro-suggestion', { hasText: 'Naruto' })
    .first();
  await suggestion.waitFor({ state: 'visible', timeout: 30_000 });
  await suggestion.click();

  await expect(page).toHaveURL(/\/anime\/\d+$/);
  const detailUrl = page.url();
  const anilistId = detailUrl.split('/').pop();

  // 2. Episode 1 plays inline on the detail page. Cold source resolution
  // (provider search/race) can take a minute, so wait generously.
  const video = page.locator('video').first();
  await expect(video).toBeVisible({ timeout: 120_000 });
  await expect
    .poll(
      async () =>
        video.evaluate((v: HTMLVideoElement) => v.currentSrc || v.src),
      { timeout: 60_000 }
    )
    .toBeTruthy();

  // 3. Go to the next episode via the player controls' Next button
  // (present in both compact and desktop detail layouts).
  const ep2Response = page.waitForResponse(
    (res) =>
      res.url().includes(`/episodes/2/sources`) && res.status() === 200,
    { timeout: 120_000 }
  );
  await page.getByRole('button', { name: /^Next$/ }).click();
  await ep2Response;
  await expect(video).toBeVisible({ timeout: 60_000 });

  // 4. WatchPage: open episode 1 and follow the Next-episode link.
  await page.goto(`/watch/${anilistId}/1`);
  const watchVideo = page.locator('video').first();
  await expect(watchVideo).toBeVisible({ timeout: 30_000 });

  // Go to episode 2 via the episode rail (present in both layouts; the
  // "Next EP" pill link is hidden in the compact layout).
  await page
    .getByRole('button', { name: /^Episode 2 EP 2/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/watch/${anilistId}/2$`));
  await expect(page.locator('video').first()).toBeVisible({ timeout: 30_000 });
});
