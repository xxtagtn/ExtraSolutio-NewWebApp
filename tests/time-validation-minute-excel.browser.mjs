import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import XLSX from 'xlsx-js-style';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const port = 5202, base = 'http://127.0.0.1:' + port;
const server = await createServer({ server: { host: '127.0.0.1', port, strictPort: true } });
const client = { id: 1, name: 'Cliente QA' };
const events = ['minute', 'rounded'].map((mode, index) => ({
  id: index + 1, name: `Servico ${mode}`, date: '2026-12-01', status: 'finalized', statusMode: 'manual',
  clientId: client.id, client, clientHourBillingMode: mode, clientHourBillingEffectiveFrom: '2026-12-01',
  requiredRoles: [{ role: 'Emp.Mesa', agreedRate: 10.2 }],
  assignments: [{
    id: index + 10, eventId: index + 1, collaboratorId: 1, collaborator: { id: 1, name: 'Pessoa QA' },
    role: 'Emp.Mesa', assignmentDate: '2026-12-01', status: 'confirmed', validationStatus: 'validated',
    checkIn: '17:10', checkOut: '21:56', clientCheckIn: '17:00', clientCheckOut: '22:00',
    validatedCheckIn: '17:10', validatedCheckOut: '21:56',
    clientRealHours: 5, clientBillableHours: 5, hourlyRate: 8, paymentStatus: 'unpaid',
  }],
}));
const before = structuredClone(events);
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const width of [320, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 }, timezoneId: 'Europe/Lisbon', acceptDownloads: true });
    const writes = [], errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install({ time: new Date('2026-12-04T12:00:00Z') });
    await page.addInitScript(() => localStorage.setItem('extrasolutio.auth', JSON.stringify({
      token: 'test-only', user: { id: 1, name: 'QA', role: 'admin' }, lastActivityAt: Date.now(), sessionId: 'minute-excel',
    })));
    await page.route('**/*', (route) => {
      const request = route.request(), url = new URL(request.url());
      if (!url.pathname.startsWith('/api/')) return url.origin === base ? route.continue() : route.abort();
      if (request.method() !== 'GET') { writes.push(url.pathname); return route.abort(); }
      return route.fulfill({ json: url.pathname === '/api/services' ? events : url.pathname === '/api/clients' ? [client] : [] });
    });
    await page.goto(base + '/time-validation');
    await page.getByRole('tab', { name: /Finalizados/ }).click();
    const button = page.getByRole('button', { name: 'Excel Staff', exact: true });
    await button.waitFor();
    const pending = page.waitForEvent('download');
    await button.click();
    const file = await pending;
    assert.match(file.suggestedFilename(), /\.xlsx$/);
    const book = XLSX.read(await readFile(await file.path()), { type: 'buffer' });
    const minute = book.Sheets['Servico minute'], rounded = book.Sheets['Servico rounded'];
    assert.ok(minute); assert.ok(rounded);
    assert.equal(minute.J6.v, 'Horas Staff');
    assert.equal(minute.J7.v, 5 / 24);
    assert.equal(minute.K6.v, 'Horas faturáveis');
    assert.equal(minute.K7.v, 286 / 1440);
    assert.equal(XLSX.utils.format_cell(minute.B5), '4h46');
    assert.equal(minute.B5.f, 'SUBTOTAL(109,K7:K7)');
    assert.equal(minute.H4.v, 48.62);
    assert.equal(rounded.J7.v, 5 / 24);
    assert.equal(rounded.K7.v, 5 / 24);
    assert.equal(rounded.H4.v, 51);
    assert.deepEqual(writes, []); assert.deepEqual(errors, []); assert.deepEqual(events, before);
    await page.close();
    console.log(`Validation Excel: exact client hours, rounded Staff, mixed policies and read-only download passed at ${width}px.`);
  }
} finally { await browser?.close(); await server.close(); }
