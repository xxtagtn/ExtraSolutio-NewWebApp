import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { PrismaClient } from '@prisma/client';
import express from 'express';
import { once } from 'node:events';
import { issueSessionToken } from '../security/sessionTokens.js';
import { buildEventPayloadFromBudgetConversion } from '../../src/utils/budgetConversion.js';
import { applyInheritedEventScheduleChange } from '../../src/utils/eventScheduleInheritance.js';
import { assignmentDerivedHours } from '../../src/utils/assignmentDerivedHours.js';
import { createDailyQrToken } from '../utils/qrDailyToken.js';
import { readDailyQr, publicDailyPunchPayload } from './qrDailyAttendance.js';
import { qrPlannedScheduleLine } from '../../src/utils/qrConsultationSummary.js';

const directory = mkdtempSync(join(tmpdir(), 'es-clear-schedule-'));
const database = join(directory, 'test.db'), datasourceUrl = `file:${database.replaceAll('\\', '/')}`;
process.env.DATABASE_URL = datasourceUrl;
process.env.JWT_SECRET = 'clear-planned-schedule-isolated-test-only';
const db = new PrismaClient({ datasourceUrl });
let prisma, server, base, headers, sequence = 0;
before(async () => {
  const migration = spawnSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'diff',
    '--from-empty', '--to-schema-datamodel', 'prisma/sqlite/schema.prisma', '--script'], {
    env: { ...process.env, DATABASE_URL: datasourceUrl }, encoding: 'utf8', windowsHide: true,
  });
  assert.equal(migration.status, 0, migration.stderr);
  const sqlite = new DatabaseSync(database); sqlite.exec(migration.stdout); sqlite.close();
  const { apiRouter } = await import('../routes/index.js'); ({ prisma } = await import('../prisma.js'));
  const user = await db.user.create({ data: { name: 'QA', role: 'admin', email: 'clear-schedule@example.test', password: 'qa' } });
  const app = express(); app.use(express.json()); app.use('/api', apiRouter);
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api`;
  headers = { Authorization: `Bearer ${issueSessionToken(user)}`, 'Content-Type': 'application/json' };
});
after(async () => {
  if (server) await new Promise((done) => server.close(done));
  await prisma?.$disconnect(); await db.$disconnect(); rmSync(directory, { recursive: true, force: true });
});
const request = (path, method = 'GET', body) => fetch(base + path, { method, headers,
  ...(body ? { body: JSON.stringify(body) } : {}) });
const read = (id) => db.event.findUnique({ where: { id }, include: { assignments: { orderBy: { id: 'asc' } } } });
async function fixture(recorded = true) {
  const client = await db.client.create({ data: { name: `Schedule QA ${++sequence}`, billingMethod: 'monthly', paymentTerm: 'days_30' } });
  const conversion = { name: 'Evento do orcamento QA', date: '2026-12-03', budgetReference: `QA-${sequence}`,
    startTime: '11:00', endTime: '16:00', requiredRoles: [{ role: 'Emp.Mesa', qty: 3, agreedRate: 10, start: '11:00', end: '16:00' }] };
  const response = await request('/services', 'POST', buildEventPayloadFromBudgetConversion(conversion, client.id));
  assert.equal(response.status, 201, await response.clone().text());
  const event = await response.json();
  assert.equal(event.startTime, '11:00'); assert.equal(event.endTime, '16:00');
  await db.event.update({ where: { id: event.id }, data: { statusMode: 'manual', status: recorded ? 'finalized' : 'confirmed' } });
  for (let i = 0; i < 3; i++) {
    const collaborator = await db.collaborator.create({ data: { name: `Staff ${sequence}-${i}`, email: `schedule-${sequence}-${i}@example.test` } });
    const assignment = { eventId: event.id, collaboratorId: collaborator.id, role: 'Emp.Mesa', status: 'confirmed', hourlyRate: 8,
      plannedCheckIn: i === 1 ? '12:00' : i === 0 ? '11:00' : null,
      plannedCheckOut: i === 1 ? '17:00' : i === 0 ? '16:00' : null,
      ...(recorded ? { checkIn: '11:05', checkOut: '16:02', clientCheckIn: '11:05', clientCheckOut: '16:02',
        validatedCheckIn: '11:05', validatedCheckOut: '16:02', validationStatus: 'validated',
        paymentStatus: 'paid', paymentDate: new Date('2026-12-04'), paymentAdjustment: -2,
        advancePayments: JSON.stringify([{ amount: 5 }]) } : {}),
    };
    await db.eventAssignment.create({ data: { ...assignment, ...assignmentDerivedHours(assignment, event) } });
  }
  const sync = await request(`/services/${event.id}/workflow/synchronize`, 'POST', { recalculateTotals: true });
  assert.equal(sync.status, 200);
  return read(event.id);
}
const unchangedFields = ({ plannedCheckIn: _start, plannedCheckOut: _end, updatedAt: _updated, ...rest }) => rest;

test('budget-converted event forecasts can be removed, saved and reopened without touching recorded Staff/Client hours or money', async () => {
  const old = await fixture();
  const form = { ...old, requiredRoles: JSON.parse(old.requiredRoles) };
  const cleared = applyInheritedEventScheduleChange(applyInheritedEventScheduleChange(form, 'startTime', ''), 'endTime', '');
  const response = await request(`/services/${old.id}`, 'PUT', {
    startTime: cleared.startTime, endTime: cleared.endTime, requiredRoles: cleared.requiredRoles,
  });
  assert.equal(response.status, 200, await response.clone().text());
  const saved = await read(old.id);
  assert.equal(saved.startTime, null); assert.equal(saved.endTime, null);
  assert.deepEqual(saved.assignments.map((row) => [row.plannedCheckIn, row.plannedCheckOut]), [[null, null], ['12:00', '17:00'], [null, null]]);
  assert.deepEqual(saved.assignments.map(unchangedFields), old.assignments.map(unchangedFields));
  assert.equal(JSON.parse(saved.requiredRoles)[0].start, undefined);
  for (const field of ['totalCost', 'totalRevenue', 'taxAmount', 'billingStatus', 'paidAmount', 'clientPaymentRecord', 'notes']) {
    assert.deepEqual(saved[field], old[field], field);
  }
  const reopened = await request(`/services/${old.id}`);
  assert.equal(reopened.status, 200);
  assert.equal((await reopened.json()).startTime, null);
  const repeated = await request(`/services/${old.id}`, 'PUT', { name: 'Evento reaberto QA' });
  assert.equal(repeated.status, 200);
  assert.equal((await read(old.id)).endTime, null);
  assert.equal(await db.qrCheckLog.count(), 0);
});

test('daily links expose undefined forecasts separately from existing punches and retain manually defined schedules', async () => {
  const old = await fixture(false);
  assert.equal((await request(`/services/${old.id}`, 'PUT', { startTime: '', endTime: '' })).status, 200);
  for (const [index, assignment] of old.assignments.entries()) {
    const token = createDailyQrToken(assignment.collaboratorId, '2026-12-03');
    const raw = await readDailyQr(db, token, { now: new Date('2026-12-03T13:00:00Z') });
    const visible = publicDailyPunchPayload(raw).services[0];
    assert.ok(visible);
    assert.equal(qrPlannedScheduleLine(visible), index === 1 ? 'Horário previsto: 12:00 → 17:00' : 'Horário: A definir');
    await db.eventAssignment.update({ where: { id: assignment.id }, data: { checkIn: '13:01' } });
    const entered = publicDailyPunchPayload(await readDailyQr(db, token, { now: new Date('2026-12-03T13:02:00Z') })).services[0];
    assert.equal(entered.checkIn, '13:01');
    assert.equal(qrPlannedScheduleLine(entered), index === 1 ? 'Horário previsto: 12:00 → 17:00' : 'Horário: A definir');
  }
});

test('clearing just one boundary does not remove the other boundary or unrelated manual times', async () => {
  const old = await fixture();
  assert.equal((await request(`/services/${old.id}`, 'PUT', { endTime: '' })).status, 200);
  const saved = await read(old.id);
  assert.equal(saved.startTime, '11:00'); assert.equal(saved.endTime, null);
  assert.deepEqual(saved.assignments.map((row) => row.plannedCheckIn), old.assignments.map((row) => row.plannedCheckIn));
  assert.deepEqual(saved.assignments.map((row) => row.plannedCheckOut), [null, '17:00', null]);
});

test('issued billing still blocks forecast changes without modifying the event or assignments', async () => {
  const old = await fixture();
  await db.invoice.create({ data: { eventId: old.id, clientId: old.clientId, number: `SCHEDULE-${old.id}`, status: 'issued', total: old.totalRevenue } });
  const response = await request(`/services/${old.id}`, 'PUT', { startTime: '', endTime: '' });
  assert.equal(response.status, 409);
  assert.deepEqual(await read(old.id), old);
});
