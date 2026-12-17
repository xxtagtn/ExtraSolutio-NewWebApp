// All API responses are simulated; no attendance, assignments or finances are written.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
const output = 'node_modules/.cache/dashboard-staff-today';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const now = new Date('2026-11-30T23:59:30Z');

function fixture() {
  return [
    { id: 1, name: 'Servico de hoje', date: '2026-11-30', assignments: [
      { collaboratorId: 1, status: 'confirmed' },
      { collaboratorId: 2, status: 'confirmed', checkOut: '18:00' },
      { collaboratorId: 1, status: 'confirmed' },
      ...['pending_confirmation', 'cancelled', 'withdrawn', 'transferred', 'missed_justified', 'missed_unjustified']
        .map((status, i) => ({ collaboratorId: i + 10, status })),
    ] },
    { id: 2, name: 'Servico continuo', date: '2026-11-01', endDate: '2026-12-31', isContinuous: true, assignments: [
      { collaboratorId: 2, assignmentDate: '2026-11-30', status: 'confirmed' },
      { collaboratorId: 3, assignmentDate: '2026-11-30', status: 'confirmed' },
      { collaboratorId: 4, assignmentDate: '2026-12-01', status: 'confirmed' },
      { collaboratorId: 5, assignmentDate: '2026-12-01', status: 'confirmed' },
    ] },
    { id: 3, date: '2026-11-30', cancelledDays: ['2026-11-30'],
      assignments: [{ collaboratorId: 6, status: 'confirmed' }] },
    { id: 4, name: 'Servico de amanha', date: '2026-12-01',
      assignments: [{ collaboratorId: 7, status: 'confirmed' }] },
    { id: 5, date: '2026-11-15', status: 'finalized', billingStatus: 'pending', totalRevenue: 24312.43,
      clientId: 1, client: { id: 1, name: 'Cliente de teste' }, assignments: [] },
  ];
}

try {
  for (const width of [320, 390, 900, 1170, 1440, 1680, 1920]) {
    const services = fixture(), errors = [], writes = [];
    const context = await browser.newContext({ viewport: { width, height: 1080 }, timezoneId: 'Europe/Lisbon' });
    await context.addInitScript((time) => {
      localStorage.setItem('extrasolutio.auth', JSON.stringify({ token: 'dashboard-today-test',
        user: { id: 1, name: 'QA', role: 'admin' }, lastActivityAt: time, sessionId: 'dashboard-today-test' }));
      localStorage.setItem('extrasolutio.dashboard.attendance.collapsed', 'true');
    }, now.getTime());
    await context.route('**/api/**', async (route) => {
      const request = route.request(), url = new URL(request.url());
      if (request.method() !== 'GET') writes.push({ path: url.pathname, method: request.method() });
      return route.fulfill({ json: url.pathname === '/api/services' ? services
        : url.pathname === '/api/auth/appearance' ? { configured: true, preference: 'original' }
          : url.pathname === '/api/notifications/attendance-attention' ? { items: [], inProgress: [], total: 0, summary: {} } : [] });
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install({ time: now });
    await page.goto(`${base}/dashboard`);
    const card = page.locator('.command-kpi').filter({ has: page.getByText('Colaboradores a trabalhar hoje', { exact: true }) });
    await card.locator('strong').getByText('3', { exact: true }).waitFor();
    await card.getByText('Confirmados em 2 serviços', { exact: true }).waitFor();
    assert.equal(await page.locator('.command-kpi').count(), 5);
    assert.equal(await page.locator('.command-kpi').nth(1).getByText('Colaboradores a trabalhar hoje', { exact: true }).count(), 1);
    await page.locator('.command-kpi').last().getByText('24 312,43 €', { exact: true }).waitFor();
    const layout = await page.locator('.command-kpi-grid').evaluate((grid) => ({
      columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      overflow: document.documentElement.scrollWidth > innerWidth,
      clipped: [...grid.querySelectorAll('article, strong, small')].some((element) => element.scrollWidth > element.clientWidth + 1),
    }));
    assert.equal(layout.overflow, false, `Page overflow at ${width}px`);
    assert.equal(layout.clipped, false, `KPI content clipped at ${width}px`);
    assert.equal(layout.columns, width <= 760 ? 1 : width <= 1100 ? 2 : width < 1800 ? 3 : 5);
    await page.screenshot({ path: `${output}/${width}.png`, fullPage: false });

    services[1].assignments[1].status = 'transferred';
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await card.locator('strong').getByText('2', { exact: true }).waitFor();
    services[1].assignments[0].status = 'withdrawn';
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await card.getByText('Confirmados em 1 serviço', { exact: true }).waitFor();
    await page.reload();
    await card.locator('strong').getByText('2', { exact: true }).waitFor();
    await card.getByText('Confirmados em 1 serviço', { exact: true }).waitFor();

    await page.clock.fastForward(61000);
    await card.locator('strong').getByText('3', { exact: true }).waitFor();
    await card.getByText('Confirmados em 2 serviços', { exact: true }).waitFor();
    services.forEach((service) => { service.status = 'cancelled'; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await card.locator('strong').getByText('0', { exact: true }).waitFor();
    await card.getByText('Confirmados em 0 serviços', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, [], 'The dashboard must not write business records');
    await context.close();
    console.log(`Distinct staff, status refresh, reload, month rollover, zero and KPI layout: ${width}px`);
  }
} finally { await browser.close(); }
