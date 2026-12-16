import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { PrismaClient } from '@prisma/client';
import express from 'express';
import { once } from 'node:events';
import { issueSessionToken } from '../security/sessionTokens.js';
import { serviceTeamCoverage } from '../../src/utils/serviceTeamCoverage.js';
import { billableEventAssignments } from '../../src/utils/eventFinancialRules.js';
import { eventCostSummary } from '../../src/utils/eventCostSummary.js';

const directory = mkdtempSync(join(tmpdir(), 'es-assignment-status-'));
const database = join(directory, 'test.db');
process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
process.env.JWT_SECRET = 'assignment-status-isolated-test';
const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
let server, prisma, base, headers, sequence = 0;
before(async () => {
  const migration = spawnSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty',
    '--to-schema-datamodel', 'prisma/sqlite/schema.prisma', '--script'], { encoding: 'utf8', env: process.env, windowsHide: true });
  assert.equal(migration.status, 0, migration.stderr);
  const sqlite = new DatabaseSync(database); sqlite.exec(migration.stdout); sqlite.close();
  const { apiRouter } = await import('../routes/index.js'); ({ prisma } = await import('../prisma.js'));
  const user = await db.user.create({ data: { email: 'status-admin@example.test', name: 'QA', role: 'admin', password: 'qa' } });
  const app = express(); app.use(express.json()); app.use('/api', apiRouter);
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  server = app.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}/api`;
  headers = { Authorization: `Bearer ${issueSessionToken(user)}`, 'Content-Type': 'application/json' };
});
after(async () => { if (server) await new Promise((done) => server.close(done)); await prisma?.$disconnect(); await db.$disconnect(); rmSync(database, { force: true }); rmdirSync(directory); });
async function request(path, method = 'GET', body, expected = 200) {
  const response = await fetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const value = await response.json(); assert.equal(response.status, expected, JSON.stringify(value)); return value;
}
async function fixture({ collaboratorId, status = 'pending_confirmation' } = {}) {
  const person = collaboratorId ? { id: collaboratorId } : await db.collaborator.create({ data: { name: `Status QA ${++sequence}`, email: `status-${sequence}@example.test` } });
  const event = await db.event.create({ data: { name: `Status event ${++sequence}`, date: new Date('2026-12-15'), status: 'to_validate_client', statusMode: 'manual',
    startTime: '10:00', endTime: '14:00', requiredRoles: '[{"role":"Emp.Mesa","qty":1,"agreedRate":12}]', externalCosts: '[]' } });
  const row = await request('/assignments', 'POST', { eventId: event.id, collaboratorId: person.id, role: 'Emp.Mesa',
    plannedCheckIn: '10:00', plannedCheckOut: '14:00', hourlyRate: 8, clientSynced: true, status }, 201);
  return { person, event, row };
}

test('all statuses and optional reasons persist through PUT, bulk updates, list reads and reopening', async () => {
  const f = await fixture();
  for (const [status, statusReason] of [['confirmed', null], ['cancelled', 'Cliente cancelou.'], ['withdrawn', 'Imprevisto pessoal.'],
    ['withdrawn', null], ['missed_justified', 'Emergência familiar.'], ['missed_unjustified', null], ['transferred', null]]) {
    await request(`/assignments/${f.row.id}`, 'PUT', { status, statusReason });
    const reopened = await request(`/services/${f.event.id}`);
    assert.equal(reopened.assignments.length, 1);
    assert.equal(reopened.assignments[0].status, status); assert.equal(reopened.assignments[0].statusReason, statusReason);
    assert.equal(reopened.assignments[0].clientSynced, true);
  }
  await request('/assignments/bulk', 'PUT', { updates: [{ id: f.row.id, data: { status: 'withdrawn', statusReason: 'Texto atualizado' } }] });
  const listed = (await request('/services')).find((event) => event.id === f.event.id);
  assert.equal(listed.assignments[0].statusReason, 'Texto atualizado');
  await request(`/assignments/${f.row.id}`, 'PUT', { status: 'confirmed' });
  assert.equal((await db.eventAssignment.findUnique({ where: { id: f.row.id } })).statusReason, null);
});

test('transfer is status-only: retains origin and hours, excludes totals and permits the same person/time elsewhere', async () => {
  const f = await fixture({ status: 'confirmed' });
  await request(`/assignments/${f.row.id}`, 'PUT', { checkIn: '10:00', checkOut: '14:16', clientCheckIn: '10:00', clientCheckOut: '14:16', validationStatus: 'validated' });
  const before = await db.eventAssignment.findUnique({ where: { id: f.row.id } });
  const control = await fixture({ status: 'confirmed' });
  const controlBefore = await db.event.findUnique({ where: { id: control.event.id }, include: { assignments: true } });
  await request(`/assignments/${f.row.id}`, 'PUT', { status: 'transferred' });
  const after = await db.eventAssignment.findUnique({ where: { id: f.row.id } });
  const stable = ({ status, updatedAt, ...row }) => row;
  assert.deepEqual(stable(after), stable(before));
  const source = await request(`/services/${f.event.id}`);
  assert.equal(source.assignments.length, 1); assert.equal(source.assignments[0].id, f.row.id);
  assert.equal(serviceTeamCoverage(source).covered, 0); assert.equal(serviceTeamCoverage(source).assigned, 0);
  assert.equal(billableEventAssignments(source.assignments).length, 0);
  assert.equal(eventCostSummary(source).staffCost, 0); assert.equal(eventCostSummary(source).staffSale, 0);
  assert.equal(Number(source.totalCost), 0); assert.equal(Number(source.totalRevenue), 0);
  const destination = await fixture({ collaboratorId: f.person.id, status: 'confirmed' });
  assert.equal(destination.row.collaboratorId, f.person.id);
  assert.equal((await db.eventAssignment.findUnique({ where: { id: f.row.id } })).eventId, f.event.id);
  await request(`/assignments/${f.row.id}`, 'PUT', { status: 'confirmed' }, 409);
  assert.deepEqual(await db.event.findUnique({ where: { id: control.event.id }, include: { assignments: true } }), controlBefore);
});

test('reasons belong to one placement, not to the collaborator or their other services', async () => {
  const first = await fixture();
  await request(`/assignments/${first.row.id}`, 'PUT', { status: 'withdrawn', statusReason: 'Apenas neste serviço.' });
  const second = await fixture({ collaboratorId: first.person.id });
  assert.equal((await request(`/services/${second.event.id}`)).assignments[0].statusReason, null);
  assert.equal((await request(`/services/${first.event.id}`)).assignments[0].statusReason, 'Apenas neste serviço.');
});

for (const status of ['transferred', 'cancelled', 'withdrawn', 'missed_justified', 'missed_unjustified']) {
test(`${status}: planned cost excludes fictitious replacements and old forecasts reconcile without recorded hours`, async () => {
  const f = await fixture({ status: 'confirmed' });
  await db.event.update({ where: { id: f.event.id }, data: { date: new Date('2026-12-16'), startTime: '11:00', endTime: '16:00',
    status: 'drafting', staffVatRateSnapshot: 23, requiredRoles: '[{"role":"Emp.Mesa","qty":4,"agreedRate":10}]' } });
  await db.eventAssignment.update({ where: { id: f.row.id }, data: { plannedCheckIn: '11:00', plannedCheckOut: '16:00' } });
  const rows = [f.row];
  for (let i = 0; i < 3; i++) {
    const person = await db.collaborator.create({ data: { name: `Forecast transfer ${++sequence}`, email: `forecast-${sequence}@example.test` } });
    rows.push(await request('/assignments', 'POST', { eventId: f.event.id, collaboratorId: person.id, role: 'Emp.Mesa', status: 'confirmed',
      plannedCheckIn: '11:00', plannedCheckOut: '16:00', hourlyRate: i === 2 ? 10 : 8 }, 201));
  }
  const initial = await request(`/services/${f.event.id}`);
  assert.equal(Number(initial.totalRevenue), 246); assert.equal(Number(initial.totalCost), 170);
  await request(`/assignments/${rows[3].id}`, 'PUT', { status });
  const persisted = await db.event.findUnique({ where: { id: f.event.id }, include: { assignments: true } });
  assert.equal(Number(persisted.totalRevenue), 184.5); assert.equal(Number(persisted.totalCost), 120);
  assert.equal(serviceTeamCoverage(persisted).required, status.startsWith('missed_') ? 4 : 3); assert.equal(serviceTeamCoverage(persisted).complete, true);
  assert.equal(persisted.requiredRoles, initial.requiredRoles, 'The original plan and tariffs remain stored for history and reactivation');
  await db.event.update({ where: { id: f.event.id }, data: { totalRevenue: 246, taxAmount: 46, totalCost: 170, billableHours: 20 } });
  const listed = (await request('/services')).find((event) => event.id === f.event.id);
  assert.equal(Number(listed.totalRevenue), 184.5); assert.equal(Number(listed.totalCost), 120); assert.equal(Number(listed.billableHours), 15);
  const afterRead = await db.event.findUnique({ where: { id: f.event.id } });
  const assignments = await db.eventAssignment.findMany({ where: { eventId: f.event.id } });
  await request(`/services/${f.event.id}`); await request(`/services/${f.event.id}`);
  assert.deepEqual(await db.event.findUnique({ where: { id: f.event.id } }), afterRead, 'Repeated reads do not write again or subtract twice');
  assert.deepEqual(assignments, persisted.assignments);
  await request(`/assignments/${rows[3].id}`, 'PUT', { status: 'confirmed' });
  const restored = await request(`/services/${f.event.id}`);
  assert.equal(Number(restored.totalRevenue), 246); assert.equal(Number(restored.totalCost), 170); assert.equal(serviceTeamCoverage(restored).required, 4);
});
}

for (const status of ['transferred', 'cancelled', 'withdrawn', 'missed_justified', 'missed_unjustified']) {
test(`${status}: read reconciliation preserves issued invoice totals and client receipts`, async () => {
  const f = await fixture({ status });
  const client = await db.client.create({ data: { name: `Invoice protected transfer ${++sequence}` } });
  await db.event.update({ where: { id: f.event.id }, data: { clientId: client.id, status: 'drafting', totalRevenue: 246, taxAmount: 46,
    paidAmount: 100, signaledAmount: 100, signaledAt: new Date('2026-12-01') } });
  const invoice = await db.invoice.create({ data: { number: `TRANSFER-LOCK-${sequence}`, clientId: client.id, eventId: f.event.id,
    status: 'issued', total: 246, issueDate: new Date('2026-12-01') } });
  const before = await db.event.findUnique({ where: { id: f.event.id } });
  const loaded = await request(`/services/${f.event.id}`);
  assert.equal(Number(loaded.totalRevenue), 246); assert.equal(Number(loaded.paidAmount), 100);
  assert.deepEqual(await db.event.findUnique({ where: { id: f.event.id } }), before);
  assert.deepEqual(await db.invoice.findUnique({ where: { id: invoice.id } }), invoice);
});
}
