// The preview is rendered by the real budget form; API reads and writes are isolated.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
const output = process.env.BUDGET_LAYOUT_OUTPUT || 'node_modules/.cache/budget-event-day-layout';
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const width of [1440, 1024, 901, 900, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.addInitScript(() => localStorage.setItem('extrasolutio.auth', JSON.stringify({
      token: 'budget-layout-test', user: { id: 1, name: 'QA', role: 'admin' },
      lastActivityAt: Date.now(), sessionId: 'budget-layout-test',
    })));
    const writes = [], errors = [];
    await context.route('**/api/**', route => {
      if (route.request().method() !== 'GET') writes.push(route.request().method());
      return route.fulfill({ json: [] });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/budgets`);
    await page.getByRole('button', { name: 'Novo Pedido', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Novo Pedido' });
    const panel = dialog.locator('.budget-panel--event');
    const day = panel.locator('.budget-event-day-grid').first();
    await day.getByLabel('Data', { exact: true }).fill('2026-12-27');
    const exampleLocation = 'Palácio de Xabregas, Lisboa';
    await day.getByLabel('Local', { exact: true }).fill(exampleLocation);
    await day.getByLabel('Nº convidados', { exact: true }).fill('120');
    await day.getByLabel('Entrada', { exact: true }).fill('18:00');
    await day.getByLabel('Saída', { exact: true }).fill('23:30');
    const bounds = await day.evaluate(grid => ({
      right: grid.getBoundingClientRect().right,
      width: grid.getBoundingClientRect().width,
      controls: [...grid.querySelectorAll('input')].map(input => {
        const { left, right, top, width } = input.getBoundingClientRect();
        return { left, right, top, width };
      }),
    }));
    const [date, location, guests, start, end] = bounds.controls;
    assert.ok(Math.abs(end.right - bounds.right) <= 1, JSON.stringify(bounds));
    if (width > 900) {
      assert.ok(location.width >= 250 && location.width > date.width);
      assert.ok([location, guests, start, end].every(field => Math.abs(date.top - field.top) <= 1));
    } else {
      assert.ok(Math.abs(location.width - bounds.width) <= 1);
      assert.ok(location.top > date.top);
    }
    assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth + 2), false);
    await day.getByLabel('Saída', { exact: true }).blur();
    if (width === 1440 || width === 390) {
      await panel.locator('.budget-category').first().screenshot({ path: join(output, `orcamento-dados-evento-${width}.png`) });
    }
    await panel.getByRole('button', { name: 'Adicionar dia' }).click();
    assert.equal(await panel.locator('.budget-event-day-grid').count(), 2);
    assert.equal(await day.getByLabel('Local', { exact: true }).inputValue(), exampleLocation);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Budget event-day layout and independent days verified at ${width}px.`);
  }
} finally {
  await browser.close();
}
