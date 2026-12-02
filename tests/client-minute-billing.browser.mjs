// Every API call is intercepted. No real client, hours, payment or invoice is changed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { calculateEventTotals } from '../server/utils/eventTotals.js';
import { staffAssignmentPaymentTotal } from '../src/utils/staffPayment.js';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
const output = 'node_modules/.cache/client-minute-billing';
await mkdir(output, { recursive: true });
const now = new Date('2026-12-10T12:00:00Z');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let lastPage;
try {
  for (const width of [320, 390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 1100 }, timezoneId: 'Europe/Lisbon', serviceWorkers: 'block' });
    await context.addInitScript((timestamp) => localStorage.setItem('extrasolutio.auth', JSON.stringify({ token: 'minute-ui-test',
      user: { id: 1, name: 'QA', role: 'admin' }, lastActivityAt: timestamp, sessionId: 'minute-ui-test' })), now.getTime());
    let client = { id: 1, name: 'SUPREME QA', status: 'active', billingMethod: 'monthly', paymentTerm: 'days_30',
      hourBillingMode: 'rounded', hourBillingEffectiveFrom: null, roleRates: [{ role: 'Emp.Mesa', rate: 10.2 }] };
    const collaborator = { id: 1, name: 'Staff Minute QA', hourlyRate: 8, status: 'active' };
    let stored = { id: 42, name: 'Minute service QA', date: '2026-12-06', startTime: '17:00', endTime: '22:00',
      status: 'finalized', statusMode: 'manual', billingStatus: 'pending', clientId: 1, client,
      minimumHoursSnapshot: 0, clientHourBillingMode: 'rounded', clientHourBillingEffectiveFrom: null,
      staffVatRateSnapshot: 23, vatRateSnapshot: 23, requiredRoles: [{ role: 'Emp.Mesa', qty: 1, agreedRate: 10.2 }],
      assignments: [{ id: 1, eventId: 42, collaboratorId: 1, collaborator, role: 'Emp.Mesa', status: 'confirmed',
        checkIn: '17:10', checkOut: '21:56', clientCheckIn: '17:10', clientCheckOut: '21:56',
        validatedCheckIn: '17:10', validatedCheckOut: '21:56', validationStatus: 'validated',
        plannedCheckIn: '17:00', plannedCheckOut: '22:00', hourlyRate: 8, totalPay: 40,
        hoursWorked: 5, staffPayableHours: 5, clientRealHours: 5, clientBillableHours: 5, paymentStatus: 'unpaid' }] };
    Object.assign(stored, calculateEventTotals(stored, stored.assignments));
    const writes = [], errors = [];
    let phase = 'client';
    await context.route('**/*', async (route) => {
      const request = route.request(), url = new URL(request.url());
      if (!url.pathname.startsWith('/api/')) return url.origin === new URL(base).origin ? route.continue() : route.abort();
      if (request.method() !== 'GET') {
        const body = request.postDataJSON(); writes.push({ path: url.pathname, body });
        if (url.pathname === '/api/clients/1') {
          client = { ...client, ...body }; stored.client = client;
          stored.clientHourBillingMode = client.hourBillingMode;
          stored.clientHourBillingEffectiveFrom = client.hourBillingEffectiveFrom;
          Object.assign(stored, calculateEventTotals(stored, stored.assignments));
          return route.fulfill({ json: client });
        }
        if (url.pathname === '/api/services/42') {
          const { assignments: _assignments, ...eventFields } = body;
          stored = { ...stored, ...eventFields };
        }
        if (url.pathname === '/api/assignments/1') {
          stored.assignments = [{ ...stored.assignments[0], ...body }];
          Object.assign(stored, calculateEventTotals(stored, stored.assignments));
          return route.fulfill({ json: stored.assignments[0] });
        }
        Object.assign(stored, calculateEventTotals(stored, stored.assignments));
        return route.fulfill({ json: stored });
      }
      const visible = phase === 'validation' ? { ...stored, status: 'in_execution', assignments: stored.assignments.map((row) => ({
        ...row, validationStatus: 'staff_accepted', validatedCheckIn: null, validatedCheckOut: null,
      })) } : stored;
      return route.fulfill({ json: {
        '/api/services': [visible], '/api/services/42': visible, '/api/clients': [client],
        '/api/collaborators': [collaborator], '/api/collaborators/roles': ['Emp.Mesa'],
        '/api/notifications/overview': { notifications: { total: 0, items: [], allItems: [] }, reminders: [] },
      }[url.pathname] || [] });
    });
    const page = await context.newPage(); lastPage = page;
    page.on('pageerror', (error) => errors.push(error.message)); await page.clock.install({ time: now });
    await page.goto(`${base}/clients`);
    await page.locator('.collab-detail-card > header').first().click();
    await page.getByRole('button', { name: 'Editar cliente', exact: true }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('Cálculo das horas a faturar', { exact: true }).selectOption('minute');
    await dialog.getByLabel('Aplicar aos serviços a partir de', { exact: true }).fill('2026-12-01');
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByRole('dialog', { name: 'Confirmar alteração do cálculo', exact: true })
      .getByRole('button', { name: 'Confirmar', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(client.hourBillingMode, 'minute'); assert.equal(client.hourBillingEffectiveFrom, '2026-12-01');
    assert.equal(stored.clientHourBillingMode, 'minute', 'Client policy applies to the already existing event');
    assert.equal(writes.some((item) => item.path === '/api/services/42'), false, 'No event client switch is needed');
    assert.equal(stored.totalRevenue, 59.8);
    assert.equal(staffAssignmentPaymentTotal(stored.assignments[0]), 40);

    await page.goto(`${base}/services?serviceId=42`);
    dialog = page.getByRole('dialog'); await dialog.getByRole('button', { name: 'Financeiro', exact: true }).click();
    const rule = dialog.getByLabel('Cálculo das horas a faturar', { exact: true });
    assert.equal(await rule.inputValue(), 'minute');
    assert.equal(await dialog.getByLabel('Aplicar aos serviços a partir de', { exact: true }).inputValue(), '2026-12-01');
    const metric = (label) => dialog.locator('.service-finance-grid > div').filter({ hasText: new RegExp(`^${label}`) });
    assert.match(await metric('Horas Faturáveis').innerText(), /4h46/);
    assert.match(await metric('Staff').innerText(), /40,00/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await dialog.screenshot({ path: `${output}/event-${width}.png` });
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click(); await dialog.waitFor({ state: 'detached' });
    assert.equal(stored.clientHourBillingMode, 'minute');
    assert.equal(staffAssignmentPaymentTotal(stored.assignments[0]), 40);
    assert.equal(stored.assignments[0].staffPayableHours, 5);
    assert.equal(stored.assignments[0].clientRealHours, 5, 'Legacy cache must never carry minute precision into Staff');
    assert.equal(stored.totalRevenue, 59.8);

    await page.goto(`${base}/finance?area=clients&eventId=42`);
    const summaryRow = page.locator('.finance-client-summary-row').filter({ hasText: client.name });
    await summaryRow.getByText('Ao minuto', { exact: true }).waitFor(); await summaryRow.click();
    await page.getByRole('button', { name: `Ver resumo de ${stored.name}`, exact: true }).click();
    dialog = page.getByRole('dialog'); await dialog.locator('.finance-event-day-row summary').click();
    await dialog.getByText('4h46', { exact: true }).first().waitFor();
    assert.match(await dialog.locator('.finance-event-day-entries').innerText(), /4h46.*48,62/);
    await dialog.screenshot({ path: `${output}/finance-${width}.png` });

    phase = 'validation';
    await page.goto(`${base}/time-validation?eventId=42`);
    await page.getByRole('tab', { name: /Aguardar Cliente/ }).click();
    await page.locator('.validation-filters select').nth(1).selectOption('42');
    const validationRow = page.locator('.validation-row').first();
    await validationRow.locator('.validation-client-cell').getByText('Total: 4h46', { exact: true }).waitFor();
    assert.match(await validationRow.locator('.validation-staff-cell').innerText(), /Total: 5:00h/);
    await validationRow.screenshot({ path: `${output}/validation-${width}.png` });
    await validationRow.getByRole('button', { name: 'Aceitar', exact: true }).click();
    await page.waitForTimeout(100);
    const lastAssignmentWrite = writes.filter((item) => item.path === '/api/assignments/1').at(-1);
    assert.equal(lastAssignmentWrite.body.clientRealHours, 5);
    assert.equal(lastAssignmentWrite.body.staffPayableHours, 5);
    assert.equal(lastAssignmentWrite.body.totalPay, 40);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS ${width}px: client policy propagation without changing the event client, exact client price, unchanged staff cache/pay, finance and validation`);
  }
} catch (error) {
  if (lastPage && !lastPage.isClosed()) { console.error(lastPage.url(), (await lastPage.locator('body').innerText()).slice(0, 2500));
    await lastPage.screenshot({ path: `${output}/failure.png`, fullPage: true }); }
  throw error;
} finally { await browser.close(); }
