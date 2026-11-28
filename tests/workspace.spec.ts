import { test, expect, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

async function addText(page: Page, name: string, content: string) {
  await page.getByLabel('Upload documents').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
  await expect(page.getByRole('checkbox', { name: `Use ${name}`, exact: true })).toBeVisible();
}

function pdfFixture(text = 'The sapphire budget is 4500 dollars.') {
  const stream = `BT /F1 12 Tf 40 100 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${offset.toString().padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

test('uploads, retrieves, preserves data on reload, scopes sources, and deletes workspace', async ({ page, context }) => {
  const networkRequests: string[] = [];
  page.on('request', request => networkRequests.push(request.url()));
  await page.goto('/');
  await addText(page, 'policy.txt', 'The sapphire budget is 4500 dollars. The launch deadline is May 12.');
  await addText(page, 'travel.md', '# Travel\nParis is the destination for the summer retreat.');
  await page.getByLabel('Ask your documents').fill('What is the sapphire budget?');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.locator('.sources')).toBeVisible();
  await page.locator('.source-card summary').first().click();
  await expect(page.locator('.source-card p').first()).toContainText('4500');
  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Use policy.txt', exact: true })).toBeChecked();
  await expect(page.locator('.message.user')).toContainText('sapphire budget');
  await page.getByRole('checkbox', { name: 'Use policy.txt', exact: true }).uncheck();
  await page.getByLabel('Ask your documents').fill('sapphire budget');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.locator('.message.assistant').last()).toContainText('could not find matching passages');
  await page.getByRole('button', { name: 'New conversation', exact: false }).click();
  await expect(page.getByRole('heading', { name: /Your documents/ })).toBeVisible();

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    await new Promise<void>(resolve => {
      if (navigator.serviceWorker.controller) resolve();
      else navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
    });
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Use policy.txt', exact: true })).toBeVisible();
  await page.getByLabel('Upload documents').setInputFiles({
    name: 'offline.pdf', mimeType: 'application/pdf', buffer: pdfFixture('The offline budget is 4900 dollars.'),
  });
  await expect(page.getByRole('checkbox', { name: 'Use offline.pdf', exact: true })).toBeVisible();
  await page.getByLabel('Ask your documents').fill('sapphire');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.locator('.sources').last()).toBeVisible();
  await page.getByRole('button', { name: 'Remove policy.txt', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Use policy.txt', exact: true })).toHaveCount(0);
  await expect(page.locator('.sources').last()).toBeVisible();
  expect(networkRequests.filter(url => !url.startsWith('http://127.0.0.1:4173') && !url.startsWith('blob:'))).toEqual([]);
  await page.getByRole('button', { name: 'Sources only', exact: false }).first().click();
  await page.getByRole('button', { name: 'Clear documents & conversations' }).click();
  await page.getByRole('button', { name: 'Yes, delete workspace data' }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.history-item')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Your documents/ })).toBeVisible();
});

test('imports PDF, DOCX, XLSX, and CSV with source locations', async ({ page, context }) => {
  await page.goto('/');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>The sapphire budget is 4600 dollars.</w:t></w:r></w:p></w:body></w:document>');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Finance');
  sheet.addRow(['Project', 'Budget']);
  sheet.addRow(['sapphire', 4700]);
  const files = [
    { name: 'report.pdf', mimeType: 'application/pdf', buffer: pdfFixture() },
    { name: 'notes.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await zip.generateAsync({ type: 'nodebuffer' }) },
    { name: 'finance.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) },
    { name: 'ledger.csv', mimeType: 'text/csv', buffer: Buffer.from('Project,Budget\nsapphire,4800') },
  ];
  await page.getByLabel('Upload documents').setInputFiles(files);
  for (const file of files) await expect(page.getByRole('checkbox', { name: `Use ${file.name}`, exact: true })).toBeVisible({ timeout: 30000 });
  await page.getByLabel('Ask your documents').fill('sapphire budget');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.locator('.source-card')).toHaveCount(4);
  const locations = await page.locator('.source-name small').allTextContents();
  expect(locations).toEqual(expect.arrayContaining(['Page 1', 'Document text', 'Finance, row 2', 'Row 2']));
  await page.locator('.source-card summary').filter({ hasText: 'finance.xlsx' }).click();
  await expect(page.locator('.source-card[open] p')).toContainText('Budget: 4700');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  await addText(page, 'offline.md', 'Offline indexing works for the sapphire project.');
});

test('rejects duplicates and invalid files, and fits a mobile screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open sidebar' }).click();
  await addText(page, 'notes.txt', 'The sapphire budget is 4500 dollars.');
  await page.getByLabel('Upload documents').setInputFiles({ name: 'copy.txt', mimeType: 'text/plain', buffer: Buffer.from('The sapphire budget is 4500 dollars.') });
  await expect(page.getByRole('alert')).toContainText('already indexed');
  await page.getByLabel('Upload documents').setInputFiles({ name: 'bad.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('not a document') });
  await expect(page.getByRole('alert')).toContainText('unsupported format');
  await page.getByLabel('Upload documents').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') });
  await expect(page.getByRole('alert')).toContainText('Invalid PDF');
  await page.getByLabel('Upload documents').setInputFiles({ name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.alloc(0) });
  await expect(page.getByRole('alert')).toContainText('empty');
  await page.getByRole('button', { name: 'Close sidebar panel', exact: true }).click();
  await expect.poll(async () => {
    const bounds = await page.locator('.sidebar').boundingBox();
    return bounds ? bounds.x + bounds.width : 0;
  }).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Dismiss error' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByLabel('Ask your documents').fill('sapphire budget');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.locator('.sources')).toBeVisible();
  await page.screenshot({ path: 'test-results/mobile-chat.png', fullPage: true });
});

test('shows CPU option and rejects a missing WebGPU adapter before model download', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => null }, configurable: true });
  });
  const remoteRequests: string[] = [];
  page.on('request', request => {
    if (!request.url().startsWith('http://127.0.0.1:4173') && !request.url().startsWith('blob:')) remoteRequests.push(request.url());
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Local AI settings', exact: true }).click();
  await expect(page.getByRole('radio', { name: /CPU \/ WASM/ })).toBeChecked();
  await page.getByRole('radio', { name: /GPU \/ WebGPU/ }).check();
  await page.getByRole('button', { name: 'Download & enable local AI' }).click();
  await expect(page.locator('.model-error')).toContainText('No usable WebGPU adapter');
  await expect(page.getByRole('button', { name: 'Download & enable local AI' })).toBeEnabled();
  expect(remoteRequests).toEqual([]);
  await page.getByRole('radio', { name: /CPU \/ WASM/ }).check();
  await expect(page.locator('.model-notice')).toContainText('No GPU or separate server');
});
