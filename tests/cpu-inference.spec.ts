import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

async function waitForCPU(page: Page, timeout: number) {
  await Promise.race([
    page.getByRole('button', { name: 'CPU AI ready', exact: true }).waitFor({ timeout }),
    page.locator('.model-error').waitFor({ timeout }).then(async () => {
      throw new Error(await page.locator('.model-error').textContent() ?? 'CPU model failed to load.');
    }),
  ]);
}

test('real CPU generation works without WebGPU and reuses cached model offline', async ({ page, context }) => {
  test.skip(process.env.RUN_CPU_AI !== '1', 'Opt-in integration: downloads about 390 MB and runs real CPU inference.');
  test.setTimeout(600_000);
  page.on('requestfailed', request => console.log('Failed request:', new URL(request.url()).pathname, request.failure()?.errorText));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
  });
  await page.goto('/');
  await page.getByLabel('Upload documents').setInputFiles({
    name: 'cpu-test.txt', mimeType: 'text/plain',
    buffer: Buffer.from('The approved budget for the Sapphire project is exactly 4500 dollars.'),
  });
  await expect(page.getByRole('checkbox', { name: 'Use cpu-test.txt', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Local AI settings', exact: true }).click();
  await page.getByRole('button', { name: 'Download & enable local AI' }).click();
  await waitForCPU(page, 480_000);
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByLabel('Ask your documents').fill('What is the approved budget for the Sapphire project? Answer in one sentence.');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.locator('.message.assistant .message-content').last()).toContainText('4500', { timeout: 120_000 });
  await expect(page.getByRole('button', { name: 'Send question' })).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('.sources')).toBeVisible();
  console.log('Real CPU answer:', await page.locator('.message.assistant .message-content').last().textContent());

  await page.getByLabel('Ask your documents').fill('Explain the Sapphire budget in detail.');
  await page.getByRole('button', { name: 'Send question' }).click();
  await page.getByRole('button', { name: 'Stop generation' }).click();
  await expect(page.locator('.message.assistant .message-content').last()).toContainText('Generation stopped', { timeout: 120_000 });
  await expect(page.getByRole('button', { name: 'Send question' })).toBeVisible();

  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  console.log('CPU runtime cached:', await page.evaluate(async () => {
    const cache = await caches.open('papertrail-cpu-runtime');
    return (await cache.keys()).map(request => new URL(request.url).pathname);
  }));
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Local AI settings', exact: true }).click();
  await page.getByRole('button', { name: 'Download & enable local AI' }).click();
  await waitForCPU(page, 120_000);
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByLabel('Ask your documents').fill('What is the approved budget for the Sapphire project? Answer in one sentence.');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.locator('.message.assistant .message-content').last()).toContainText('4500', { timeout: 120_000 });
  await expect(page.getByRole('button', { name: 'Send question' })).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('.message.assistant')).toHaveCount(3);
});
