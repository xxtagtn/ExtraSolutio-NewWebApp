// All API traffic is mocked; no real financial records are read or written.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { calculateVatAmount, sumMoney } from '../shared/money.js';
import { money } from '../src/utils/formatters.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
const output = 'node_modules/.cache/balance-unbilled';
await mkdir(output, { recursive: true });
const now = new Date('2026-10-12T12:00:00Z');
const clients = [{ id: 1, name: 'Cliente mensal', billingMethod: 'monthly', paymentTerm: 'days_30' },
  { id: 2, name: 'Outro cliente', billingMethod: 'per_event', paymentTerm: 'days_30' }];
function service(id, net, patch = {}) {
  const taxAmount = calculateVatAmount(net, 23);
  return { id, name: `Servico ${id}`, clientId: 1, client: clients[0], date: '2026-10-01', status: 'finalized',
    billingStatus: 'pending', totalRevenue: sumMoney(net, taxAmount), taxAmount, staffVatRateSnapshot: 23,
    clientPaymentRecord: { version: 1, entries: [], financeWorkflowVersion: 2 }, ...patch };
}
const services = [service(1, 976.5), service(2, 126), service(3, 157.5),
  service(4, 100, { billingStatus: 'invoiced' }),
  service(5, 100, { billingStatus: 'paid', paidAmount: 123, clientPaymentRecord: {
    version: 1, entries: [], financeWorkflowVersion: 2,
    financeArchive: { archivedAt: '2026-10-03T12:00:00Z', confirmedTotal: 123, receiptRevision: 0 },
  } }),
  service(6, 100), service(7, 100, { clientId: 2, client: clients[1] }),
  service(8, 100, { status: 'cancelled' }), service(9, 100, { status: 'confirmed' }),
  service(10, 100, { date: '2026-09-01' }),
];
const invoices = [{ id: 1, eventId: 6, clientId: 1, status: 'issued', issueDate: '2026-10-02', total: 123, taxAmount: 23 }];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const width of [1440, 390, 320]) {
    const errors = [], writes = [];
    const context = await browser.newContext({ viewport: { width, height: 1000 }, timezoneId: 'Europe/Lisbon' });
    await context.addInitScript((lastActivityAt) => localStorage.setItem('extrasolutio.auth', JSON.stringify({
      token: 'balance-unbilled-test', user: { id: 1, name: 'QA', role: 'admin' }, lastActivityAt, sessionId: 'balance-unbilled-test',
    })), now.getTime());
    await context.route('**/api/**', (route) => {
      if (route.request().method() !== 'GET') writes.push(route.request().url());
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ json: { '/api/services': services, '/api/clients': clients, '/api/invoices': invoices }[path] || [] });
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install({ time: now });
    await page.goto(`${base}/balancete`);
    await page.getByLabel('Ano', { exact: true }).selectOption('2026');
    await page.getByLabel('Mês', { exact: true }).selectOption('10');
    const indicator = page.locator('.balance-attention-item--unbilled');
    await indicator.getByText(money.format(1672.8), { exact: true }).waitFor();
    await indicator.click();
    const detail = page.locator('#balance-attention-detail');
    await detail.getByText('Acerto de IVA do período', { exact: true }).waitFor();
    for (const id of [4, 5, 6, 8, 9, 10]) assert.equal(await detail.getByText(`Servico ${id}`, { exact: true }).count(), 0);
    assert.equal(await detail.locator('.balance-detail-list a').count(), 5);
    await page.getByLabel('Cliente', { exact: true }).selectOption('1');
    await indicator.getByText(money.format(1549.8), { exact: true }).waitFor();
    await page.reload();
    await indicator.getByText(money.format(1672.8), { exact: true }).waitFor();
    await page.getByLabel('Cliente', { exact: true }).selectOption('1');
    await indicator.getByText(money.format(1549.8), { exact: true }).waitFor();
    await indicator.click();
    await detail.getByText('Acerto de IVA do período', { exact: true }).waitFor();
    await page.screenshot({ path: `${output}/balance-${width}.png`, fullPage: false });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);

    await page.goto(`${base}/finance?area=clients`);
    const pending = page.locator('.finance-client-summary-card--pending');
    await pending.getByText(`${money.format(1672.8)} c/ IVA`, { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
    await context.close();
    console.log(`Balancete pending billing matches Finance, filters/reload/detail/archives/VAT: ${width}px`);
  }
} finally { await browser.close(); }
