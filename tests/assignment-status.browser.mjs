// Real isolated API/database and a disposable Vite server; never touches normal app data.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import express from 'express';
import { PrismaClient } from '@prisma/client';
import { createServer } from 'vite';
import { issueSessionToken } from '../server/security/sessionTokens.js';
import { serviceTeamCoverage } from '../src/utils/serviceTeamCoverage.js';
import { eventCostSummary } from '../src/utils/eventCostSummary.js';
import { calculateEventTotals } from '../server/utils/eventTotals.js';

const require = createRequire(import.meta.url), { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const directory = mkdtempSync(join(tmpdir(), 'es-status-browser-')), database = join(directory, 'test.db');
process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
process.env.JWT_SECRET = 'status-browser-only';
const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
const output = 'node_modules/.cache/assignment-status'; await mkdir(output, { recursive: true });
let prisma, server, vite, browser;
const errors = [];
try {
  const migration = spawnSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty',
    '--to-schema-datamodel', 'prisma/sqlite/schema.prisma', '--script'], { encoding: 'utf8', env: process.env, windowsHide: true });
  assert.equal(migration.status, 0, migration.stderr);
  const sql = new DatabaseSync(database); sql.exec(migration.stdout); sql.close();
  const { apiRouter } = await import('../server/routes/index.js'); ({ prisma } = await import('../server/prisma.js'));
  const user = await db.user.create({ data: { name: 'QA', email: 'status-browser@example.test', role: 'admin', password: 'qa' } });
  const app = express(); app.use(express.json()); app.use('/api', apiRouter);
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const apiOrigin = `http://127.0.0.1:${server.address().port}`, token = issueSessionToken(user);
  vite = await createServer({ server: { host: '127.0.0.1', port: 5207, strictPort: true } }); await vite.listen();
  const base = 'http://127.0.0.1:5207';
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const width of [320, 390, 1440]) {
    const people = [];
    for (let i = 0; i < 8; i++) people.push(await db.collaborator.create({ data: { name: `Pessoa QA ${String(i + 1).padStart(2, '0')}`,
      email: `status-${width}-${i}@example.test`, hourlyRate: 8 } }));
    const event = await db.event.create({ data: { name: `Estados QA ${width}`, date: new Date('2026-12-15'), status: 'to_validate_client', statusMode: 'manual',
      startTime: '10:00', endTime: '14:00', requiredRoles: '[{"role":"Emp.Mesa","qty":8,"agreedRate":12}]', externalCosts: '[]',
      assignments: { create: people.map((person, i) => ({ collaboratorId: person.id, role: 'Emp.Mesa', hourlyRate: 8,
        plannedCheckIn: '10:00', plannedCheckOut: '14:00', clientSynced: true, status: i ? 'confirmed' : 'pending_confirmation',
        ...(i >= 6 ? { checkIn: '10:00', checkOut: '14:00', clientCheckIn: '10:00', clientCheckOut: '14:00',
          hoursWorked: 4, staffPayableHours: 4, clientBillableHours: 4, clientRealHours: 4, totalPay: 32, validationStatus: 'validated' } : {}) })) } } });
    const original = await db.eventAssignment.findMany({ where: { eventId: event.id }, orderBy: { id: 'asc' } });
    const controlEvent = await db.event.create({ data: { name: `Não alterar ${width}`, date: new Date('2026-12-18'), status: 'drafting', statusMode: 'manual' } });
    const context = await browser.newContext({ viewport: { width, height: 1000 }, timezoneId: 'Europe/Lisbon' });
    await context.addInitScript((auth) => localStorage.setItem('extrasolutio.auth', JSON.stringify(auth)), {
      token, user: { id: user.id, name: user.name, role: 'admin' }, lastActivityAt: Date.now(), sessionId: `status-${width}`,
    });
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', async (route) => {
      const request = route.request(), url = new URL(request.url());
      if (!url.pathname.startsWith('/api/')) return url.origin === base ? route.continue() : route.abort();
      if (/^\/api\/(services|assignments|collaborators)(\/|\?|$)/.test(url.pathname)) {
        const response = await route.fetch({ url: `${apiOrigin}${url.pathname}${url.search}` }); return route.fulfill({ response });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto(`${base}/services/${event.id}?tab=team`);
    await page.getByLabel('Estado da lista de colaboradores', { exact: true }).selectOption('all');
    const rows = page.locator('.service-detail-team-row'); await rows.first().waitFor();
    const status = (i) => page.locator(`[data-team-row-key="assignment-${original[i].id}"] .assignment-status-control select`);
    assert.deepEqual(await status(0).locator('option').allTextContents(), ['A aguardar', 'Confirmado', 'Cancelado', 'Desmarcou', 'Transferido', 'Faltou']);
    const save = async (i, expected, reason) => {
      const response = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/assignments/${original[i].id}` && response.request().method() === 'PUT');
      await page.getByRole('button', { name: 'Guardar alterações', exact: true }).last().click();
      assert.equal((await response).status(), 200);
      await page.waitForFunction(() => !Array.from(document.querySelectorAll('button')).some((button) => button.textContent.includes('A guardar...')));
      const saved = await db.eventAssignment.findUnique({ where: { id: original[i].id } });
      assert.equal(saved.status, expected); assert.equal(saved.statusReason, reason);
    };
    await status(0).selectOption('confirmed'); await save(0, 'confirmed', null);
    await status(1).selectOption('cancelled');
    await page.getByRole('dialog', { name: 'Cancelamento' }).getByRole('button', { name: 'Fechar', exact: true }).first().click();
    await save(1, 'cancelled', null);
    const withdrawalReason = 'Informou que teve um imprevisto pessoal.\nNão consegue comparecer.';
    await status(2).selectOption('withdrawn');
    const withdrawal = page.getByRole('dialog', { name: 'Desmarcação' });
    await withdrawal.getByLabel('Motivo / Justificação (opcional)').fill(withdrawalReason);
    assert.equal(await withdrawal.locator('textarea').evaluate((element) => getComputedStyle(element).resize), 'both');
    await withdrawal.screenshot({ path: `${output}/reason-${width}.png` });
    await withdrawal.getByRole('button', { name: 'Guardar justificação' }).click(); await save(2, 'withdrawn', withdrawalReason);
    assert.equal(await status(2).getAttribute('title'), withdrawalReason); await status(2).hover();
    await status(3).selectOption('withdrawn'); await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0); await save(3, 'withdrawn', null);
    assert.equal(await status(3).getAttribute('title'), null);
    await status(4).selectOption('missed');
    const absence = page.getByRole('dialog', { name: 'Registar falta' });
    await absence.getByLabel('Com justificação', { exact: true }).check();
    await absence.getByLabel('Motivo / Justificação (opcional)').fill('Emergência familiar.');
    await absence.getByRole('button', { name: 'Guardar justificação' }).click(); await save(4, 'missed_justified', 'Emergência familiar.');
    assert.equal(await status(4).getAttribute('title'), 'Emergência familiar.');
    const layout = await rows.locator('.assignment-status-control').evaluateAll((controls) => controls.map((control) => {
      const select = control.querySelector('select');
      const styles = getComputedStyle(select), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
      ctx.font = styles.font;
      const text = ctx.measureText(select.selectedOptions[0].textContent).width;
      const selectBox = select.getBoundingClientRect();
      return { display: getComputedStyle(control).display, color: styles.color, border: styles.borderTopColor,
        fits: text + parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight) + 20 <= selectBox.width };
    }));
    assert.ok(layout.every((control) => control.display === 'flex' && control.fits), JSON.stringify(layout));
    assert.equal(new Set(layout.map((control) => control.color)).size, 1, 'State words use the same neutral text color');
    assert.equal(new Set(layout.map((control) => control.border)).size, 1, 'State fields use the same neutral border');
    assert.equal(await page.locator('.assignment-status-dot').count(), 0);
    await status(5).selectOption('missed'); await page.getByRole('dialog', { name: 'Registar falta' }).getByRole('button', { name: 'Fechar', exact: true }).first().click();
    await save(5, 'missed_unjustified', null); assert.equal(await status(5).getAttribute('title'), null);
    await status(6).selectOption('transferred'); assert.equal(await page.getByRole('dialog').count(), 0);
    await save(6, 'transferred', null);
    assert.equal(await rows.count(), 8);
    assert.deepEqual(await page.evaluate((ids) => ids.map((id) => document.querySelector(`[data-team-row-key="assignment-${id}"]`).classList.contains('service-detail-team-row--confirmed')), original.map((row) => row.id)),
      [true, false, false, false, false, false, false, true], 'Only confirmed placements retain the green row highlight');
    const source = await db.event.findUnique({ where: { id: event.id }, include: { assignments: true } });
    assert.equal(serviceTeamCoverage(source).covered, 4); assert.equal(serviceTeamCoverage(source).required, 4);
    assert.equal(eventCostSummary(source).staffCost, eventCostSummary({ ...source, assignments: source.assignments.filter((row) => row.id !== original[6].id) }).staffCost);
    assert.equal(Number(source.totalCost), calculateEventTotals({ ...source, assignments: source.assignments.filter((row) => row.id !== original[6].id) }).totalCost);
    assert.equal(source.assignments.filter((row) => row.id === original[6].id).length, 1);
    const withoutStatus = ({ status, updatedAt, ...row }) => row;
    assert.deepEqual(withoutStatus(source.assignments.find((row) => row.id === original[6].id)), withoutStatus(original[6]));
    assert.deepEqual(source.assignments.find((row) => row.id === original[7].id), original[7]);
    assert.deepEqual(await db.event.findUnique({ where: { id: controlEvent.id } }), controlEvent);
    await page.reload(); await page.getByRole('button', { name: 'Colaboradores', exact: true }).click(); await rows.first().waitFor();
    await page.getByLabel('Estado da lista de colaboradores', { exact: true }).selectOption('all');
    assert.deepEqual(await page.evaluate((ids) => ids.map((id) => document.querySelector(`[data-team-row-key="assignment-${id}"] .assignment-status-control select`).value), original.map((row) => row.id)),
      ['confirmed', 'cancelled', 'withdrawn', 'withdrawn', 'missed', 'missed', 'transferred', 'confirmed']);
    assert.equal(await status(2).getAttribute('title'), withdrawalReason);
    assert.equal(await status(4).getAttribute('title'), 'Emergência familiar.');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.screenshot({ path: `${output}/states-${width}.png`, fullPage: true });
    await page.goto(`${base}/services?serviceId=${event.id}`);
    const editor = page.getByRole('dialog', { name: `Estados QA ${width}`, exact: true });
    await editor.waitFor(); await editor.getByRole('button', { name: 'Colaboradores', exact: true }).click();
    const controls = editor.locator('.assignment-status-control');
    assert.equal(await controls.count(), 8);
    assert.equal(await controls.nth(2).locator('select').inputValue(), 'withdrawn');
    assert.equal(await controls.nth(2).locator('select').getAttribute('title'), withdrawalReason);
    await controls.nth(2).getByRole('button', { name: 'Editar justificação' }).click();
    await page.keyboard.press('Escape'); await editor.waitFor();
    assert.equal(await page.getByRole('dialog').count(), 1, 'Escape closes only the reason dialog, not the event editor');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.screenshot({ path: `${output}/editor-${width}.png`, fullPage: true });
    const forecast = await db.event.create({ data: { name: `Transferência prevista ${width}`, date: new Date('2026-12-16'),
      status: 'drafting', statusMode: 'manual', startTime: '11:00', endTime: '16:00', staffVatRateSnapshot: 23,
      requiredRoles: '[{"role":"Emp.Mesa","qty":4,"agreedRate":10}]', externalCosts: '[]', totalRevenue: 246, taxAmount: 46, totalCost: 170,
      assignments: { create: people.slice(0, 4).map((person, i) => ({ collaboratorId: person.id, role: 'Emp.Mesa', status: 'confirmed',
        plannedCheckIn: '11:00', plannedCheckOut: '16:00', hourlyRate: i === 3 ? 10 : 8 })) } }, include: { assignments: true } });
    await page.goto(`${base}/services/${forecast.id}?tab=team`); await rows.first().waitFor();
    const coverage = page.locator('.service-detail-progress').filter({ has: page.getByText('Equipa', { exact: true }) });
    await coverage.getByText('4/4', { exact: true }).waitFor();
    await rows.last().locator('.assignment-status-control select').selectOption('transferred');
    const transferWrite = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/assignments/${forecast.assignments[3].id}` && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Guardar alterações', exact: true }).last().click(); assert.equal((await transferWrite).status(), 200);
    await coverage.getByText('3/3', { exact: true }).waitFor();
    await page.getByText('1 função(ões) · 3 lugar(es)', { exact: true }).waitFor(); assert.equal(await rows.count(), 4);
    await page.screenshot({ path: `${output}/transfer-team-${width}.png`, fullPage: true });
    await db.event.update({ where: { id: forecast.id }, data: { totalRevenue: 246, taxAmount: 46, totalCost: 170, billableHours: 20 } });
    await page.goto(`${base}/services/${forecast.id}?tab=costs`);
    await page.locator('[data-finance-metric="Receita com IVA"]').filter({ hasText: '184,50' }).waitFor();
    assert.match(await page.locator('[data-finance-metric="Custo Staff"]').innerText(), /120,00/);
    assert.match(await page.locator('[data-finance-metric="Staff cobrado ao cliente"]').innerText(), /150,00/);
    assert.match(await page.locator('[data-finance-metric="IVA de venda"]').innerText(), /34,50/);
    const corrected = await db.event.findUnique({ where: { id: forecast.id }, include: { assignments: true } });
    assert.equal(Number(corrected.totalRevenue), 184.5); assert.equal(serviceTeamCoverage(corrected).required, 3);
    assert.equal(corrected.assignments.length, 4); assert.equal(corrected.requiredRoles, forecast.requiredRoles);
    assert.deepEqual(await db.event.findUnique({ where: { id: controlEvent.id } }), controlEvent);
    await page.screenshot({ path: `${output}/transfer-costs-${width}.png`, fullPage: true });
    for (const excludedStatus of ['cancelled', 'withdrawn', 'missed_justified', 'missed_unjustified']) {
      await page.goto(`${base}/services/${forecast.id}?tab=team`); await rows.first().waitFor();
      await page.getByLabel('Estado da lista de colaboradores', { exact: true }).selectOption('all');
      await rows.last().locator('.assignment-status-control select').selectOption(excludedStatus.startsWith('missed_') ? 'missed' : excludedStatus);
      const reasonDialog = page.getByRole('dialog'); await reasonDialog.waitFor();
      if (excludedStatus === 'missed_justified') await reasonDialog.getByLabel('Com justificação', { exact: true }).check();
      await reasonDialog.getByLabel('Motivo / Justificação (opcional)').fill(`Regressão ${excludedStatus}`);
      await reasonDialog.getByRole('button', { name: 'Guardar justificação' }).click();
      const changed = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/assignments/${forecast.assignments[3].id}` && response.request().method() === 'PUT');
      await page.getByRole('button', { name: 'Guardar alterações', exact: true }).last().click(); assert.equal((await changed).status(), 200);
      await coverage.getByText(excludedStatus.startsWith('missed_') ? '4/4' : '3/3', { exact: true }).waitFor();
      assert.equal(await rows.count(), 4);
      await db.event.update({ where: { id: forecast.id }, data: { totalRevenue: 246, taxAmount: 46, totalCost: 170, billableHours: 20 } });
      await page.goto(`${base}/services/${forecast.id}?tab=costs`);
      await page.locator('[data-finance-metric="Receita com IVA"]').filter({ hasText: '184,50' }).waitFor();
      assert.match(await page.locator('[data-finance-metric="Custo Staff"]').innerText(), /120,00/);
      assert.match(await page.locator('[data-finance-metric="Staff cobrado ao cliente"]').innerText(), /150,00/);
      const stored = await db.eventAssignment.findUnique({ where: { id: forecast.assignments[3].id } });
      assert.equal(stored.status, excludedStatus); assert.equal(stored.statusReason, `Regressão ${excludedStatus}`);
      assert.equal(stored.plannedCheckIn, '11:00'); assert.equal(stored.checkIn, null);
      await page.screenshot({ path: `${output}/${excludedStatus}-costs-${width}.png`, fullPage: true });
    }
    await page.unrouteAll({ behavior: 'wait' }); await context.close();
    console.log(`All six states, optional reasons, native tooltips, reload, unchanged controls and nested modal passed: ${width}px`);
  }
  assert.deepEqual(errors, []);
} finally {
  for (const context of browser?.contexts() || []) for (const page of context.pages()) await page.unrouteAll({ behavior: 'wait' });
  await browser?.close(); await vite?.close(); if (server) await new Promise((done) => server.close(done));
  await prisma?.$disconnect(); await db.$disconnect(); rmSync(database, { force: true }); rmdirSync(directory);
}
