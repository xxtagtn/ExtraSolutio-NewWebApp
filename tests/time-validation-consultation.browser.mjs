import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import XLSX from 'xlsx-js-style';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const server = await createServer({ server: { host: '127.0.0.1', port: 5205, strictPort: true } });
const base = 'http://127.0.0.1:5205';
const output = 'node_modules/.cache/validation-consultation';
await mkdir(output, { recursive: true });
const clients = [{ id: 1, name: 'FIC RESTAURANTE' }, { id: 2, name: 'Outro cliente' }];
const people = [{ id: 1, name: 'Gabriele Salles Fontoura', nif: '304492370' }, { id: 2, name: 'Diego QA' }, { id: 3, name: 'Erick QA' }];
const assignment = (id, person, day, extra = {}) => ({
  id, collaboratorId: person, collaborator: people[person - 1], role: 'Emp.Mesa', assignmentDate: day,
  status: 'confirmed', validationStatus: 'staff_accepted', plannedCheckIn: '12:00', plannedCheckOut: '20:00',
  checkIn: '12:00', checkOut: '19:26', clientCheckIn: null, clientCheckOut: null, hourlyRate: 8, totalPay: 60, ...extra,
});
const event = (id, assignments, extra = {}) => ({
  id, name: `Servico QA ${id}`, date: '2026-12-01', status: 'in_execution', statusMode: 'manual', clientId: 1, client: clients[0],
  requiredRoles: [{ role: 'Emp.Mesa', agreedRate: 10.2 }], assignments, ...extra,
});
const events = [
  event(1, [assignment(11, 1, '2026-12-01'), assignment(12, 1, '2026-12-02', { checkIn: '09:30', checkOut: '18:00' }),
    assignment(13, 1, '2026-12-03', { checkIn: '17:02', checkOut: '00:21', plannedCheckIn: '17:00', plannedCheckOut: '23:00' }),
    assignment(14, 2, '2026-12-01'), assignment(15, 2, '2026-12-02'), assignment(16, 3, '2026-12-03')],
  { isContinuous: true, endDate: '2026-12-31' }),
  event(2, [assignment(21, 1, '2026-12-02', { validationStatus: 'validated', clientCheckIn: '12:00', clientCheckOut: '19:26' })], { status: 'finalized' }),
  event(3, [assignment(31, 2, '2026-12-02')], { status: 'finalized' }),
  event(4, [assignment(41, 1, '2026-12-03')], { clientId: 2, client: clients[1] }),
  event(5, [assignment(51, 1, '2026-11-30')], { date: '2026-11-30' }),
  event(6, [assignment(61, 1, '2026-12-03', { validationStatus: 'validated', clientCheckIn: '12:00', clientCheckOut: '19:26' })]),
  event(7, [assignment(71, 1, '2026-12-03', { validationStatus: 'pending', checkIn: null, checkOut: null, plannedCheckIn: null, plannedCheckOut: null })]),
  ...Array.from({ length: 11 }, (_, i) => event(i + 8, [assignment(100 + i, 2, '2026-12-02')])),
];
const snapshot = structuredClone(events);
let browser;
try {
  await server.listen(); browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const width of [320, 390, 1440, 1920]) {
    const page = await browser.newPage({ viewport: { width, height: 1100 }, timezoneId: 'Europe/Lisbon', locale: 'pt-PT', acceptDownloads: true });
    const writes = [], errors = [], warnings = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => { if (/same key|unique.*key/i.test(msg.text())) warnings.push(msg.text()); });
    await page.clock.install({ time: new Date('2026-12-09T12:00:00Z') });
    await page.addInitScript(() => {
      localStorage.setItem('extrasolutio.auth', JSON.stringify({ token: 'test-only', user: { id: 1, name: 'QA', role: 'admin' }, lastActivityAt: Date.now(), sessionId: 'consultation' }));
      localStorage.setItem('extrasolutio.appearance.theme:1', 'christmas');
    });
    await page.route('**/*', (route) => {
      const request = route.request(), url = new URL(request.url());
      if (!url.pathname.startsWith('/api/')) return url.origin === base ? route.continue() : route.abort();
      if (request.method() !== 'GET') { writes.push(url.pathname); return route.abort(); }
      return route.fulfill({ json: url.pathname === '/api/services' ? events : url.pathname === '/api/clients' ? clients : [] });
    });
    await page.goto(base + '/time-validation');
    await page.getByRole('button', { name: 'Colaboradores', exact: true }).click();
    const rows = page.locator('.validation-consultation tbody tr');
    const names = () => rows.locator('td:first-child strong').allTextContents();
    const state = page.getByLabel('Estado da consulta');
    assert.equal(await state.inputValue(), 'all');
    await page.getByLabel('Cliente', { exact: true }).selectOption('id:1');
    await page.getByLabel('Colaborador', { exact: true }).selectOption('id:1');
    assert.equal(await rows.count(), 6);
    assert.equal((await names()).every((name) => name === people[0].name), true);
    await page.getByText('Entrou 2h30 antes', { exact: true }).waitFor();
    await page.getByText('Entrou 2 min depois', { exact: true }).waitFor();
    assert.equal(await rows.getByText('A definir', { exact: true }).count(), 1);
    assert.equal(await page.locator('.validation-event-sidebar').count(), 0);
    assert.equal(await page.locator('.validation-consultation input').count(), 0);
    for (const label of [/Aguardar Cliente/, /Finalizados/, /Por preencher Staff/]) {
      await page.getByRole('tab', { name: label }).click();
      assert.equal(await page.getByLabel('Colaborador', { exact: true }).inputValue(), 'id:1');
      assert.equal((await names()).every((name) => name === people[0].name), true);
    }
    await state.selectOption('all');
    assert.equal(await rows.count(), 6);
    await page.getByLabel('Cliente', { exact: true }).selectOption('id:2');
    assert.equal(await rows.count(), 1);
    assert.equal(await page.getByLabel('Colaborador', { exact: true }).inputValue(), 'id:1');
    await page.getByLabel('Cliente', { exact: true }).selectOption('id:1');
    await page.getByLabel('Colaborador', { exact: true }).selectOption('id:2');
    await page.getByLabel('Cliente', { exact: true }).selectOption('id:2');
    assert.equal(await rows.count(), 0, 'absent person must not silently broaden the filter');
    await page.getByText('Sem registos encontrados', { exact: true }).waitFor();
    await page.getByLabel('Cliente', { exact: true }).selectOption('id:1');
    await page.getByLabel('Colaborador', { exact: true }).selectOption('id:1');
    await page.getByRole('button', { name: 'Mês passado', exact: true }).click();
    assert.equal(await rows.count(), 1);
    await page.getByRole('button', { name: 'Este mês', exact: true }).click();
    assert.equal(await rows.count(), 6);
    await page.screenshot({ path: `${output}/${width}.png`, fullPage: true });
    const clipped = await page.locator('.validation-page, .validation-shell, .validation-consultation article, .validation-consultation td, .validation-consultation td strong')
      .evaluateAll((elements) => elements.filter((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.left < -1 || bounds.right > innerWidth + 1;
      }).map((element) => element.className || element.tagName));
    assert.deepEqual(clipped, [], 'consultation content must not be clipped outside the viewport');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Excel Staff', exact: true }).click();
    const file = await pending;
    const workbook = XLSX.read(await readFile(await file.path()), { type: 'buffer' });
    assert.equal(workbook.SheetNames.length, 4, 'export follows all-state, person and client filters');
    await page.getByLabel('Colaborador', { exact: true }).selectOption('all');
    const pagination = page.getByRole('navigation', { name: 'Paginação da consulta por colaborador' });
    assert.equal(await page.locator('.validation-consultation article').count(), 10);
    await pagination.getByRole('button', { name: 'Página seguinte' }).click();
    assert.equal(await page.locator('.validation-consultation article').count() > 0, true);
    await page.getByLabel('Colaborador', { exact: true }).selectOption('id:1');
    assert.equal(await page.locator('.validation-consultation article').count(), 4);
    const card = page.locator('.validation-consultation article').filter({ has: page.getByText('Servico QA 2', { exact: true }) });
    await card.getByRole('button', { name: 'Abrir Evento/Serviço' }).click();
    await page.locator('.validation-history-details').waitFor();
    assert.equal(await page.getByRole('tab', { name: /Finalizados/ }).getAttribute('aria-selected'), 'true');
    assert.deepEqual(writes, []); assert.deepEqual(errors, []); assert.deepEqual(warnings, []);
    assert.deepEqual(events, snapshot);
    await page.close();
    console.log(`Consultation filters, mixed states, planned entry, pagination and export passed at ${width}px.`);
  }
} finally { await browser?.close(); await server.close(); }
