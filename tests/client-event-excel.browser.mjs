import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import XLSX from 'xlsx-js-style';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const port = 5198, base = 'http://127.0.0.1:' + port;
const server = await createServer({ server: { host: '127.0.0.1', port, strictPort: true } });
const client = { id: 1, name: 'Cliente QA', billingMethod: 'monthly', paymentTerm: 'days_15', status: 'active' };
const assignment = (id, overrides = {}) => ({
  id, collaboratorId: id, collaborator: { id, name: 'Pessoa QA ' + id, nif: String(id).padStart(9, '0') }, role: 'Emp.Mesa',
  status: 'confirmed', assignmentDate: '2026-11-01', checkIn: '08:00', checkOut: '12:00',
  clientCheckIn: '08:00', clientCheckOut: '12:00', validationStatus: 'validated', ...overrides,
});
const events = [1, 2, 3].map((id) => ({
  id, clientId: 1, client, name: 'Evento QA ' + id, date: '2026-11-01', status: 'finalized', statusMode: 'manual',
  billingStatus: 'pending', totalRevenue: 123, taxAmount: 23, paidAmount: 0, staffVatRateSnapshot: 23,
  requiredRoles: [{ role: 'Emp.Mesa', agreedRate: 10.5 }], externalCosts: [],
  assignments: [assignment(id, { validationStatus: id === 2 ? 'pending' : 'validated' })],
}));
events[0].isContinuous = true;
events[0].endDate = '2026-11-02';
events[0].assignments.push(
  ...Array.from({ length: 31 }, (_, index) => assignment(100 + index, {
    assignmentDate: '2026-11-02', validationStatus: 'pending',
    ...(index === 30 ? { checkOut: null, clientCheckIn: null, clientCheckOut: null } : {}),
  })),
  assignment(200, { status: 'cancelled' }),
  assignment(201, { status: 'missed_justified' }),
  assignment(202, { collaboratorId: null, collaborator: null }),
);
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const width of [320, 1536]) {
    const page = await browser.newPage({ viewport: { width, height: 1050 }, timezoneId: 'Europe/Lisbon', acceptDownloads: true });
    const writes = [], errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install({ time: new Date('2026-11-03T12:00:00Z') });
    await page.addInitScript(() => localStorage.setItem('extrasolutio.auth', JSON.stringify({
      token: 'test-only', user: { id: 1, name: 'QA', role: 'admin' }, lastActivityAt: Date.now(), sessionId: 'client-excel',
    })));
    await page.route('**/*', (route) => {
      const request = route.request(), url = new URL(request.url());
      if (!url.pathname.startsWith('/api/')) return url.origin === base ? route.continue() : route.abort();
      if (request.method() !== 'GET') { writes.push(url.pathname); return route.abort(); }
      return route.fulfill({ json: url.pathname === '/api/services' ? events : url.pathname === '/api/clients' ? [client] : [] });
    });
    await page.goto(base + '/finance?area=clients');
    await page.locator('.finance-client-summary-row').filter({ hasText: 'Cliente QA' }).click();
    const bar = page.locator('.finance-client-export-selection');
    const check = (id) => page.getByRole('checkbox', { name: 'Selecionar Evento QA ' + id, exact: true });
    async function download(label, sheetName) {
      const pending = page.waitForEvent('download');
      await bar.getByRole('button', { name: label, exact: true }).click();
      const file = await pending;
      return XLSX.read(await readFile(await file.path()), { type: 'buffer' }).Sheets[sheetName];
    }
    assert.equal(await check(1).count(), 0);
    await page.getByRole('button', { name: 'Selecionar eventos', exact: true }).click();
    assert.equal(await bar.count(), 0);
    await check(1).check();
    await bar.getByText('1 evento selecionado', { exact: true }).waitFor();
    const single = await download('Exportar 1 evento', 'Resumo do evento');
    assert.equal(single.A5.v, 32);
    assert.equal(single.A7.v, 'COLABORADORES E HORÁRIOS');
    assert.equal(single.I9.v, 'Validado');
    assert.equal(single.B8.v, 'NIF');
    assert.equal(single.B9.v, '000000001');
    assert.equal(single.C8.v, 'Função');
    for (let index = 0; index < 31; index += 1) {
      const row = index + 10;
      assert.equal(single['A' + row].v, 'Pessoa QA ' + (100 + index));
      assert.equal(single['D' + row].v, '02/11/2026');
      assert.equal(single['I' + row].v, 'Por validar');
      assert.equal(single['G' + row]?.v || '', '');
    }
    assert.equal(single.E40?.v || '', '');
    assert.equal(single.F40?.v || '', '');
    assert.equal(single.G41.v, 4 / 24);
    assert.equal(single.E5.v, 123);
    assert.equal(single.J8.v, 'Custo ao cliente (s/ IVA)');
    assert.equal(single.J9.v, 42);
    assert.equal(single.J10.v, '');
    assert.equal(single.J41.v, 42);
    assert.equal(single.J41.f, 'SUBTOTAL(109,J9:J40)');
    assert.equal(single['!autofilter'].ref, 'A8:J40');
    await check(1).uncheck();
    assert.equal(await bar.count(), 0);
    await check(1).check(); await check(2).check();
    await bar.getByText('2 eventos selecionados', { exact: true }).waitFor();
    const sheet = await download('Exportar 2 eventos', 'Resumo dos eventos');
    assert.equal(sheet.A2.v, '2 eventos selecionados');
    assert.equal(sheet.A4.v, 'Evento QA 1'); assert.equal(sheet.A5.v, 'Evento QA 2');
    assert.equal(sheet.F6.v, 246); assert.equal(sheet.G6.v, 0); assert.equal(sheet.H6.v, 246);
    assert.equal(sheet.B10.v, 'Pessoa QA 1');
    assert.equal(sheet.B41.v, 'Pessoa QA 130');
    assert.equal(sheet.B42.v, 'Pessoa QA 2');
    assert.equal(sheet.C9.v, 'NIF'); assert.equal(sheet.C10.v, '000000001');
    assert.equal(sheet.D9.v, 'Função');
    assert.equal(sheet.J42.v, 'Por validar');
    assert.equal(sheet.H43.v, 4 / 24);
    assert.equal(sheet.K9.v, 'Custo ao cliente (s/ IVA)');
    assert.equal(sheet.K10.v, 42);
    assert.equal(sheet.K42.v, '');
    assert.equal(sheet.K43.v, 42);
    assert.equal(sheet.K43.f, 'SUBTOTAL(109,K10:K42)');
    assert.equal(sheet['!autofilter'].ref, 'A9:K42');
    for (const exported of [single, sheet]) {
      const labels = Object.values(exported).filter((cell) => cell?.t === 's').map((cell) => cell.v);
      for (const removed of ['Horas staff', 'Horas staff validadas', 'Entrada staff', 'Saída staff']) assert.equal(labels.includes(removed), false);
    }
    await bar.getByRole('button', { name: 'Cancelar', exact: true }).click();
    assert.equal(await bar.count(), 0); assert.equal(await check(1).count(), 0);
    await page.getByRole('button', { name: 'Selecionar eventos', exact: true }).click();
    await check(1).check();
    await page.locator('.finance-client-filter select').selectOption('client:1');
    await bar.waitFor({ state: 'detached' });
    assert.equal(await bar.count(), 0); assert.equal(await check(1).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    assert.deepEqual(writes, []); assert.deepEqual(errors, []);
    await page.close();
    console.log('Client Excel: 32 collaborators across two days, validation states, totals and selection passed at ' + width + 'px.');
  }
} finally { await browser?.close(); await server.close(); }
