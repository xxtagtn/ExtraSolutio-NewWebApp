// Real API with a disposable SQLite database. Browser requests cannot leave the test servers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { mkdtemp, mkdir, readdir, readFile, rm, rmdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { PrismaClient } from '@prisma/client';
import { createServer } from 'vite';
import { issueSessionToken } from '../server/security/sessionTokens.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cache = resolve('node_modules/.cache');
await mkdir(cache, { recursive: true });
const directory = await mkdtemp(join(cache, 'es-staff-note-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.JWT_SECRET = 'test-secret-only-for-staff-notes';
const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
let prisma, server, vite, browser;
try {
  const migrations = 'prisma/sqlite/migrations';
  const sql = new DatabaseSync(join(directory, 'test.db'));
  try {
    const folders = (await readdir(migrations, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name).sort();
    for (const folder of folders) sql.exec(await readFile(join(migrations, folder, 'migration.sql'), 'utf8'));
  } finally { sql.close(); }
  const { apiRouter } = await import('../server/routes/index.js');
  ({ prisma } = await import('../server/prisma.js'));
  const api = express();
  api.use(express.json());
  api.use('/api', apiRouter);
  api.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  server = api.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const [admin, operator] = await Promise.all(['admin', 'operations'].map(role => db.user.create({
    data: { name: role, email: `${role}@example.test`, role, password: 'qa' },
  })));
  const worker = await db.collaborator.create({ data: { name: 'Pessoa QA', email: 'staff@example.test', hourlyRate: 8 } });
  const client = await db.client.create({ data: { name: 'Cliente QA' } });
  const event = await db.event.create({ data: {
    name: 'Evento QA', clientId: client.id, date: new Date('2026-12-01'), endDate: new Date('2026-12-02'),
    isContinuous: true, status: 'finalized', statusMode: 'manual', billingStatus: 'paid',
    requiredRoles: JSON.stringify([1, 2].map(day => ({ role: 'Emp.Mesa', qty: 1, day: `2026-12-0${day}`, agreedRate: 12 }))),
    startTime: '11:00', endTime: '16:00', totalRevenue: 147.6, totalCost: 80, paidAmount: 147.6,
  } });
  const baseRow = { eventId: event.id, collaboratorId: worker.id, role: 'Emp.Mesa', hourlyRate: 8,
    status: 'confirmed', plannedCheckIn: '11:00', plannedCheckOut: '16:00', checkIn: '11:00', checkOut: '16:30',
    clientCheckIn: '11:00', clientCheckOut: '16:00', validatedCheckIn: '11:00', validatedCheckOut: '16:00',
    validationStatus: 'validated', hoursWorked: 5.5, staffPayableHours: 5.5, clientBillableHours: 5, totalPay: 44,
    paymentStatus: 'paid', paymentDate: new Date('2026-12-12'), paymentNotes: 'Nota anterior' };
  const [first, second] = await Promise.all([1, 2].map(day => db.eventAssignment.create({
    data: { ...baseRow, assignmentDate: new Date(`2026-12-0${day}`) },
  })));
  const token = issueSessionToken(admin);
  const call = (path, body, auth = token) => fetch(origin + '/api' + path, {
    method: body === undefined ? 'GET' : 'PUT',
    headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const endpoint = `/assignments/${first.id}/internal-note`;
  const noteBody = paymentNotes => ({ paymentNotes, collaboratorId: worker.id });
  let eventBaseline;
  const compare = ({ internalStaffNote, ...rest }) => rest;
  const checkUnchanged = async (expected) => {
    const row = await db.eventAssignment.findUnique({ where: { id: first.id } });
    assert.equal(row.internalStaffNote, expected);
    assert.deepEqual(compare(row), compare(first));
    assert.deepEqual(await db.eventAssignment.findUnique({ where: { id: second.id } }), second);
    assert.deepEqual(await db.event.findUnique({ where: { id: event.id } }), eventBaseline);
  };
  const readNote = async (auth) => {
    const response = await call(`/services/${event.id}`, undefined, auth);
    assert.equal(response.status, 200);
    const row = (await response.json()).assignments.find(row => row.id === first.id);
    assert.equal(Object.hasOwn(row, 'internalStaffNote'), false);
    return row.paymentNotes;
  };
  assert.equal(await readNote(), 'Nota anterior');
  // The initial event read reconciles legacy financial snapshots before comparison.
  eventBaseline = await db.event.findUnique({ where: { id: event.id } });
  const operatorToken = issueSessionToken(operator);
  assert.equal((await call(endpoint, noteBody('Nao autorizado'), operatorToken)).status, 403);
  assert.equal((await call(endpoint, noteBody({ text: 'Invalido' }))).status, 422);
  assert.equal((await call(endpoint, { paymentNotes: 'Errado', collaboratorId: worker.id + 1 })).status, 409);
  assert.equal((await call('/assignments/9999/internal-note', noteBody('Inexistente'))).status, 404);
  await checkUnchanged(null);
  assert.equal((await call(endpoint, { ...noteBody('  Saida mais tarde  '), paymentStatus: 'unpaid', totalPay: 0,
    plannedCheckOut: '18:30', status: 'cancelled' })).status, 200);
  await checkUnchanged('Saida mais tarde');
  assert.equal(await readNote(), 'Saida mais tarde');
  assert.equal(await readNote(operatorToken), null);
  await checkUnchanged('Saida mais tarde');
  assert.equal((await call(endpoint, noteBody(null))).status, 200);
  assert.equal(await readNote(), null);
  await checkUnchanged('');

  vite = await createServer({ server: { host: '127.0.0.1', port: 5218, strictPort: true } });
  await vite.listen();
  const web = 'http://127.0.0.1:5218';
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const output = 'node_modules/.cache/staff-internal-note';
  await mkdir(output, { recursive: true });
  const edit = 'Consultar notas internas', add = 'Adicionar nota interna';
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.addInitScript((auth) => localStorage.setItem('extrasolutio.auth', JSON.stringify(auth)), {
      token, user: { id: admin.id, role: admin.role }, lastActivityAt: Date.now(), sessionId: 'internal-note-test',
    });
    const page = await context.newPage(), writes = [], errors = [];
    page.setDefaultTimeout(7500);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (!url.pathname.startsWith('/api/')) return url.origin === web ? route.continue() : route.abort();
      if (!/^\/api\/(services|assignments|collaborators|clients)(\/|$)/.test(url.pathname)) return route.fulfill({ json: [] });
      if (request.method() !== 'GET') writes.push({ path: url.pathname, data: request.postDataJSON() });
      const response = await route.fetch({ url: origin + url.pathname + url.search });
      return route.fulfill({ response });
    });
    const note = page.getByRole('dialog', { name: 'Nota interna do serviço' });
    const text = note.getByRole('textbox', { name: 'Nota interna' });
    const preview = page.getByRole('tooltip');
    const team = () => page.goto(`${web}/services/${event.id}?tab=team`);
    const teamRow = id => page.locator(`[data-team-row-key="assignment-${id}"]`);
    const save = async function (value) {
      const result = page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === 'PUT');
      await note.getByRole('button', { name: 'Guardar nota' }).click();
      assert.equal((await result).status(), 200);
      await note.waitFor({ state: 'hidden' });
      await checkUnchanged(value);
    };
    await team();
    const empty = teamRow(first.id).getByRole('button', { name: add });
    await empty.hover();
    assert.equal(await preview.count(), 0);
    await empty.click();
    const fromEvent = 'Saiu às 17h30.\nConfirmar manualmente.';
    await text.fill(fromEvent);
    assert.equal(await note.locator('textarea,input,select').count(), 1);
    await note.screenshot({ path: `${output}/note-${width}.png` });
    assert.equal(await note.evaluate(el => el.scrollWidth > el.clientWidth + 2), false);
    await save(fromEvent);
    async function checkPreview(button) {
      const before = writes.length;
      await button.hover();
      await preview.waitFor();
      assert.equal(await preview.textContent(), fromEvent);
      assert.equal(await note.count(), 0);
      assert.equal(await preview.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        return bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
      }), true);
      await preview.hover();
      assert.equal(await preview.isVisible(), true);
      await page.keyboard.press('Escape');
      await preview.waitFor({ state: 'hidden' });
      assert.equal(writes.length, before);
    }
    const teamNote = teamRow(first.id).getByRole('button', { name: edit });
    await checkPreview(teamNote);
    await teamNote.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await preview.waitFor();
    assert.equal(await preview.textContent(), fromEvent);
    assert.equal(await note.count(), 0);
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'hidden' });
    await page.goto(`${web}/finance?area=staff`);
    const period = page.locator('.finance-month-control select');
    await period.first().waitFor().catch(async error => {
      console.error(page.url(), (await page.locator('body').innerText()).slice(0, 1000), errors);
      throw error;
    });
    await period.nth(1).selectOption('2027');
    await period.first().selectOption('01');
    await page.getByRole('tab', { name: /^Todos os serviços/ }).click();
    await page.getByRole('button', { name: 'Consultar serviços de Pessoa QA' }).click();
    const details = page.locator('.finance-staff-payment-detail-table tbody');
    const financeNote = details.locator('tr').filter({ hasText: /01[ /.-]12[ /.-]2026|01.*dez/i }).getByRole('button', { name: edit });
    await checkPreview(financeNote);
    await financeNote.click();
    assert.equal(await text.inputValue(), fromEvent);
    await text.fill('Lembrete atualizado no Financeiro.');
    await save('Lembrete atualizado no Financeiro.');
    await team();
    await teamRow(first.id).getByRole('button', { name: edit }).click();
    assert.equal(await text.inputValue(), 'Lembrete atualizado no Financeiro.');
    await note.getByRole('button', { name: 'Limpar nota' }).click();
    await note.getByRole('button', { name: 'Cancelar' }).click();
    await checkUnchanged('Lembrete atualizado no Financeiro.');
    await teamRow(first.id).getByRole('button', { name: edit }).click();
    await note.getByRole('button', { name: 'Limpar nota' }).click();
    await save('');
    await teamRow(first.id).getByRole('button', { name: add }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Colaboradores', exact: true }).click();
    await teamRow(first.id).getByRole('button', { name: add }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    assert.deepEqual(writes.map(item => item.path), Array(3).fill('/api' + endpoint));
    assert.ok(writes.every(item => Object.keys(item.data).sort().join() === 'collaboratorId,paymentNotes'));
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Internal staff note: create, edit, cancel, clear and reload; all other fields unchanged (${width}px).`);
  }
  const legacyNotes = `/assignments/${first.id}`;
  assert.equal((await call(endpoint, noteBody('Lembrete independente'))).status, 200);
  assert.equal((await call(legacyNotes, { validationNotes: 'Nota da conferência' })).status, 200);
  assert.equal((await db.eventAssignment.findUnique({ where: { id: first.id } })).validationNotes, 'Nota da conferência');
  assert.equal(await readNote(), 'Lembrete independente');
  assert.equal((await call(endpoint, noteBody(null))).status, 200);
  assert.equal((await call(legacyNotes, { validationNotes: 'Conferência atualizada' })).status, 200);
  assert.equal(await readNote(), null);
  console.log('Legacy validation notes cannot replace or resurrect a manual reminder.');
} finally {
  await browser?.close();
  await vite?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await prisma?.$disconnect();
  await db.$disconnect();
  for (const entry of ['test.db', 'test.db-wal', 'test.db-shm', 'test.db-journal']) await rm(join(directory, entry), { force: true });
  await rmdir(directory);
}
