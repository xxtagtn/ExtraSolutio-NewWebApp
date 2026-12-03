// Every API request is intercepted. No real event, payment or attendance is changed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { normalizeEvent, normalizeAssignment } from '../server/routes/crud.js';
import { inheritedAssignmentScheduleChanges } from '../server/utils/eventScheduleInheritance.js';
import { publicQrPlannedSchedule } from '../server/utils/qrConsultation.js';
import { communicationAssignmentSchedule } from '../src/utils/communicationCenter.js';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
const output = 'node_modules/.cache/service-schedule-clearing';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const width of [320, 390, 1440]) {
    const client = { id: 1, name: 'Cliente QA', billingMethod: 'monthly', paymentTerm: 'days_30' };
    const collaborators = [1, 2].map((id) => ({ id, name: `Staff QA ${id}`, status: 'active', hourlyRate: 8 }));
    const event = { id: 41, name: 'Evento do orcamento QA', date: '2026-12-03', startTime: '11:00', endTime: '16:00',
      clientId: 1, client, status: 'confirmed', statusMode: 'manual', billingStatus: 'pending', notes: '[BUDGET_REF:QA-1]',
      requiredRoles: [{ role: 'Emp.Mesa', qty: 2, agreedRate: 10, start: '11:00', end: '16:00' }],
      assignments: collaborators.map((collaborator, i) => ({ id: collaborator.id, eventId: 41, collaboratorId: collaborator.id,
        collaborator, role: 'Emp.Mesa', status: 'confirmed', hourlyRate: 8, validationStatus: 'pending', paymentStatus: 'unpaid',
        plannedCheckIn: i ? '12:00' : '11:00', plannedCheckOut: i ? '17:00' : '16:00' })),
    };
    const context = await browser.newContext({ viewport: { width, height: 1100 }, serviceWorkers: 'block' });
    await context.addInitScript(() => localStorage.setItem('extrasolutio.auth', JSON.stringify({ token: 'schedule-clearing-qa',
      user: { id: 1, role: 'admin', name: 'QA' }, lastActivityAt: Date.now(), sessionId: 'schedule-clearing-qa' })));
    const writes = [], errors = [];
    const publicService = (row) => ({ assignmentId: row.id, assignmentDate: event.date, eventName: event.name,
      collaboratorName: row.collaborator.name, role: row.role, ...communicationAssignmentSchedule(row, event),
      ...publicQrPlannedSchedule(row, event), checkIn: row.checkIn || '', checkOut: '',
      state: { key: row.checkIn ? 'checked_in' : 'qr_generated', label: 'Por registar', nextAction: row.checkIn ? 'check_out' : 'check_in' } });
    const daily = () => ({ scope: 'day', assignmentDate: event.date, collaboratorName: collaborators[0].name,
      activeAssignmentId: 1, candidateIds: [1], services: [publicService(event.assignments[0])], total: 1,
      completedCount: 0, revision: 'schedule-test' });
    await context.route('**/*', async (route) => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname.slice(4);
      if (!url.pathname.startsWith('/api/')) return url.origin === new URL(base).origin ? route.continue() : route.abort();
      if (request.method() !== 'GET') {
        const body = request.postDataJSON(); writes.push({ path, body });
        if (path === '/services/41') {
          const patch = normalizeEvent(body);
          for (const change of inheritedAssignmentScheduleChanges(event, patch)) {
            for (const row of event.assignments) if (row[change.field] == null || row[change.field] === change.previous) row[change.field] = change.next;
          }
          Object.assign(event, patch);
          return route.fulfill({ json: event });
        }
        if (path.startsWith('/assignments/')) {
          const row = event.assignments.find((item) => item.id === Number(path.split('/').at(-1)));
          Object.assign(row, normalizeAssignment(body));
          return route.fulfill({ json: row });
        }
        if (path === '/services/41/workflow/synchronize') return route.fulfill({ json: event });
        return route.fulfill({ status: 405, json: { message: 'Unexpected write' } });
      }
      if (path.startsWith('/qr-check/')) {
        if (path.includes('/day/')) return route.fulfill({ json: daily() });
        if (!path.includes('/link/') && !path.includes('/month/')) return route.fulfill({ json: { ...publicService(event.assignments[0]), completed: false } });
        return route.fulfill({ json: { permanent: path.includes('/link/'), scope: 'month', monthFrom: '2026-12-01',
          expiresAt: '2026-12-31T23:59:59Z', timeZone: 'Europe/Lisbon', collaboratorName: collaborators[0].name,
          activeDay: event.date, active: daily(), services: [publicService(event.assignments[0]),
            { ...publicService(event.assignments[0]), assignmentId: 3, assignmentDate: '2026-12-04' },
            { ...publicService(event.assignments[1]), assignmentId: 4, assignmentDate: '2026-12-04' }] } });
      }
      return route.fulfill({ json: { '/services': [event], '/services/41': event, '/clients': [client], '/collaborators': collaborators,
        '/collaborators/roles': ['Emp.Mesa'], '/notifications/overview': { notifications: { total: 0, items: [], allItems: [] }, reminders: [] },
      }[path] || [] });
    });
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${base}/services?serviceId=41`);
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Entrada prevista', { exact: true }).fill('');
    await dialog.getByLabel('Saída prevista', { exact: true }).fill('');
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(event.startTime, null); assert.equal(event.endTime, null);
    assert.equal(event.assignments[0].plannedCheckIn, null); assert.equal(event.assignments[0].plannedCheckOut, null);
    assert.equal(event.assignments[1].plannedCheckIn, '12:00'); assert.equal(event.assignments[1].plannedCheckOut, '17:00');
    await page.goto(`${base}/services?serviceId=41`);
    assert.equal(await dialog.getByLabel('Entrada prevista', { exact: true }).inputValue(), '');
    assert.equal(await dialog.getByLabel('Saída prevista', { exact: true }).inputValue(), '');
    await dialog.getByRole('button', { name: 'Colaboradores', exact: true }).click();
    assert.deepEqual(await dialog.getByRole('textbox', { name: 'Entrada prevista', exact: true }).evaluateAll((inputs) => inputs.map((input) => input.value)), ['', '12:00']);
    const count = writes.length;
    for (const path of ['/qr/day/schedule-test', '/qr/month/month2.schedule-test', '/qr/link/schedule-test', '/qr/schedule-test']) {
      await page.goto(base + path);
      const planned = page.locator('.qr-check-details > div').filter({ has: page.getByText('Horário:', { exact: true }) });
      await planned.getByText('A definir', { exact: true }).waitFor();
      if (path.includes('/month/') || path.includes('/link/')) {
        await page.locator('.qr-month-day summary').click();
        const future = page.locator('.qr-month-day-records');
        await future.getByText('A definir', { exact: true }).waitFor();
        await future.getByText('12:00 → 17:00', { exact: true }).waitFor();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.screenshot({ path: `${output}/${path.split('/')[2] || 'individual'}-${width}.png`, fullPage: true });
    }
    event.assignments[0].checkIn = '11:05';
    await page.goto(`${base}/services?serviceId=41`);
    await dialog.getByRole('button', { name: 'Colaboradores', exact: true }).click();
    assert.equal(await dialog.getByRole('textbox', { name: 'Entrada prevista', exact: true }).first().inputValue(), '');
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(event.assignments[0].checkIn, '11:05', 'Reopening without a forecast must never turn an actual entry into a planned entry');
    assert.equal(event.assignments[0].plannedCheckIn, null);
    const afterEdit = writes.length;
    await page.goto(`${base}/qr/day/schedule-test`);
    await page.getByText('11:05', { exact: true }).waitFor();
    await page.getByText('A definir', { exact: true }).waitFor();
    assert.ok(afterEdit >= count);
    assert.equal(writes.length, afterEdit, 'Reading the links never records attendance or modifies the event');
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS ${width}px: cleared event survives reopen, manual schedule preserved, all QR link types show A definir, real entry stays separate`);
  }
} finally { await browser.close(); }
