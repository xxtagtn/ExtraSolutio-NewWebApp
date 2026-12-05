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
import * as XLSX from 'xlsx';
import { issueSessionToken } from '../security/sessionTokens.js';
import { calculateEventTotals } from '../utils/eventTotals.js';
import { assignmentDerivedHours } from '../../src/utils/assignmentDerivedHours.js';
import { staffAssignmentPaymentTotal } from '../../src/utils/staffPayment.js';
import { createArchiveEventWorkbook } from '../../src/utils/archiveEventExcel.js';
import { synchronizeEventWorkflow } from './eventWorkflow.js';
import { buildClientFinancialSummary } from '../../src/utils/clientFinancialSummary.js';
import { createDailyQrToken } from '../utils/qrDailyToken.js';
import { readDailyQr, registerDailyQr } from './qrDailyAttendance.js';

const directory = mkdtempSync(join(tmpdir(), 'es-client-minute-'));
const database = join(directory, 'test.db'), datasourceUrl = `file:${database.replaceAll('\\', '/')}`;
process.env.DATABASE_URL = datasourceUrl; process.env.JWT_SECRET = 'client-minute-test-signing-key-only-not-production';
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
  const user = await db.user.create({ data: { name: 'QA', role: 'admin', email: 'minute@example.test', password: 'qa' } });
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
const read = (id) => db.event.findUnique({ where: { id }, include: { client: true, assignments: { include: { collaborator: true } } } });
async function fixture(patch = {}) {
  const client = await db.client.create({ data: { name: `Minute QA ${++sequence}`, billingMethod: 'monthly', paymentTerm: 'days_30' } });
  const collaborator = await db.collaborator.create({ data: { name: `Staff QA ${sequence}`, email: `minute-staff-${sequence}@example.test`, hourlyRate: 8 } });
  const event = await db.event.create({ data: { name: 'Minute service', date: new Date('2026-12-06'), status: 'finalized',
    statusMode: 'manual', billingStatus: 'pending', clientId: client.id, staffVatRateSnapshot: 23,
    requiredRoles: JSON.stringify([{ role: 'Emp.Mesa', qty: 1, agreedRate: 10.2 }]), ...patch } });
  const data = { eventId: event.id, collaboratorId: collaborator.id, role: 'Emp.Mesa', hourlyRate: 8, status: 'confirmed',
    checkIn: '17:10', checkOut: '21:56', clientCheckIn: '17:10', clientCheckOut: '21:56',
    validatedCheckIn: '17:10', validatedCheckOut: '21:56', validationStatus: 'validated',
    paymentStatus: 'paid', paymentDate: new Date('2026-12-10'), paymentNotes: 'Pagamento original',
    paymentAdjustment: -2, advancePayments: JSON.stringify([{ amount: 5, date: '2026-12-06' }]) };
  await db.eventAssignment.create({ data: { ...data, ...assignmentDerivedHours(data, event) } });
  const stored = await read(event.id);
  await db.event.update({ where: { id: event.id }, data: calculateEventTotals(stored, stored.assignments) });
  return read(event.id);
}
const staffFields = (row) => Object.fromEntries(['hoursWorked', 'staffPayableHours', 'totalPay', 'hourlyRate',
  'paymentStatus', 'paymentDate', 'paymentNotes', 'paymentAdjustment', 'advancePayments', 'validationStatus',
  'checkIn', 'checkOut', 'clientCheckIn', 'clientCheckOut', 'validatedCheckIn', 'validatedCheckOut']
  .map((key) => [key, row[key]]));

test('HTTP switching an unbilled event changes only client revenue; settled staff and every rounding source stay untouched', async () => {
  const old = await fixture();
  const response = await request(`/services/${old.id}`, 'PUT', {
    clientHourBillingMode: 'minute', clientHourBillingEffectiveFrom: '2026-12-01',
  });
  assert.equal(response.status, 200, await response.clone().text());
  const current = await read(old.id);
  assert.equal(Number(current.totalRevenue), 59.8); assert.equal(Number(current.taxAmount), 11.18);
  assert.equal(Number(current.totalCost), Number(old.totalCost));
  assert.deepEqual(staffFields(current.assignments[0]), staffFields(old.assignments[0]));
  assert.equal(staffAssignmentPaymentTotal(current.assignments[0]), staffAssignmentPaymentTotal(old.assignments[0]));
  assert.equal(await db.qrCheckLog.count(), 0);
  const [summary] = buildClientFinancialSummary({ events: [current], clients: [current.client], period: '2026-12' });
  assert.equal(summary.pendingBillingBase, 48.62); assert.equal(summary.pendingBilling, 59.8);
  const repeat = await request(`/services/${old.id}/workflow/synchronize`, 'POST', { recalculateTotals: true });
  assert.equal(repeat.status, 200);
  assert.deepEqual(staffFields((await read(old.id)).assignments[0]), staffFields(old.assignments[0]));
});

test('saving the client retroactively recalculates existing November events, not October or other clients', async () => {
  const old = await fixture({ date: new Date('2026-11-01') });
  const october = await fixture({ date: new Date('2026-10-31') });
  await db.event.update({ where: { id: october.id }, data: { clientId: old.clientId } });
  const beforeOctober = await read(october.id);
  const otherClient = await fixture({ date: new Date('2026-11-12') });
  const change = await request(`/clients/${old.clientId}`, 'PUT', { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-11-01' });
  assert.equal(change.status, 200, await change.clone().text());
  const updated = await read(old.id);
  assert.equal(updated.clientHourBillingMode, 'minute');
  assert.equal(Number(updated.totalRevenue), 59.8); assert.equal(Number(updated.taxAmount), 11.18);
  assert.equal(Number(updated.totalCost), Number(old.totalCost));
  assert.deepEqual(updated.assignments, old.assignments, 'All assignment fields, including legacy Staff caches, remain unchanged');
  assert.equal(updated.status, old.status); assert.equal(updated.billingStatus, old.billingStatus);
  assert.deepEqual({ ...await read(october.id), client: beforeOctober.client }, beforeOctober);
  assert.deepEqual(await read(otherClient.id), otherClient);
  const [summary] = buildClientFinancialSummary({ events: [updated], clients: [updated.client], period: '2026-11' });
  assert.equal(summary.pendingBillingBase, 48.62); assert.equal(summary.pendingBilling, 59.8);
  const created = await request('/services', 'POST', { name: 'New policy event', date: '2026-12-12', clientId: old.clientId });
  assert.equal(created.status, 201, await created.clone().text());
  const current = await created.json();
  assert.equal(current.clientHourBillingMode, 'minute');
  assert.match(current.clientHourBillingEffectiveFrom, /^2026-11-01/);
  const ordinaryEdit = await request(`/services/${old.id}`, 'PUT', { name: 'Old service renamed' });
  assert.equal(ordinaryEdit.status, 200);
  assert.equal((await read(old.id)).clientHourBillingMode, 'minute');
});

test('re-saving an existing minute client or changing only its effective date repairs snapshots idempotently', async () => {
  const event = await fixture({ date: new Date('2026-11-10') });
  await db.client.update({ where: { id: event.clientId }, data: { hourBillingMode: 'minute', hourBillingEffectiveFrom: new Date('2026-12-01') } });
  const ordinary = await request(`/clients/${event.clientId}`, 'PUT', { name: 'No policy fields' });
  assert.equal(ordinary.status, 200);
  assert.equal((await read(event.id)).clientHourBillingMode, 'rounded');
  const backdate = await request(`/clients/${event.clientId}`, 'PUT', { hourBillingEffectiveFrom: '2026-11-01' });
  assert.equal(backdate.status, 200, await backdate.clone().text());
  assert.equal(Number((await read(event.id)).totalRevenue), 59.8);
  // Simulate the old bug on an already configured client, then re-save the same settings.
  await db.event.update({ where: { id: event.id }, data: { clientHourBillingMode: 'rounded', totalRevenue: event.totalRevenue } });
  const policy = { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-11-01' };
  assert.equal((await request(`/clients/${event.clientId}`, 'PUT', policy)).status, 200);
  const repaired = await read(event.id);
  assert.equal(Number(repaired.totalRevenue), 59.8);
  assert.deepEqual(repaired.assignments, event.assignments);
  assert.equal((await request(`/clients/${event.clientId}`, 'PUT', policy)).status, 200);
  assert.deepEqual({ ...await read(event.id), client: repaired.client }, repaired, 'Repeat save does not rewrite the event or create movements');
});

test('retroactive client policy keeps issued, legacy closed, settled, archived and cancelled services intact', async () => {
  const owner = await fixture();
  for (const kind of ['direct', 'grouped', 'legacy', 'commercial', 'paid', 'archived', 'cancelled', 'invalid-history']) {
    const event = await fixture({ clientId: owner.clientId,
      ...(kind === 'legacy' ? { billingStatus: 'invoiced' } : {}),
      ...(kind === 'paid' ? { billingStatus: 'paid' } : {}),
      ...(kind === 'cancelled' ? { status: 'cancelled' } : {}),
      ...(kind === 'commercial' ? { clientPaymentRecord: JSON.stringify({ version: 1, entries: [], commercialStatus: 'invoiced' }) } : {}),
      ...(kind === 'invalid-history' ? { clientPaymentRecord: '{invalid-history' } : {}),
      ...(kind === 'archived' ? { clientPaymentRecord: JSON.stringify({ version: 1, entries: [],
        financeArchive: { archivedAt: '2026-12-10', confirmedTotal: 62.73 } }) } : {}),
    });
    if (kind === 'direct' || kind === 'grouped') await db.invoice.create({ data: {
      clientId: owner.clientId, number: `RETRO-${event.id}`, status: 'issued', total: event.totalRevenue,
      ...(kind === 'direct' ? { eventId: event.id } : { eventIds: JSON.stringify([event.id]) }),
    } });
    const before = await read(event.id);
    const invoices = await db.invoice.findMany({ where: { clientId: owner.clientId } });
    const response = await request(`/clients/${owner.clientId}`, 'PUT', { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-11-01' });
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual({ ...await read(event.id), client: before.client }, before, kind);
    assert.deepEqual(await db.invoice.findMany({ where: { clientId: owner.clientId } }), invoices);
  }
  assert.equal(Number((await read(owner.id)).totalRevenue), 59.8);
});

test('client policy recalculates continuous services per day, preserving pre-cutoff overnight work and Staff', async () => {
  const event = await fixture({ date: new Date('2026-10-31'), endDate: new Date('2026-11-02'), isContinuous: true,
    requiredRoles: JSON.stringify(['2026-10-31', '2026-11-01'].map((day) => ({ day, role: 'Emp.Mesa', qty: 1, agreedRate: 10.2 }))) });
  const original = event.assignments[0];
  const { id: _id, collaborator: _collaborator, createdAt: _created, updatedAt: _updated, ...data } = original;
  await db.eventAssignment.update({ where: { id: original.id }, data: { assignmentDate: new Date('2026-10-31') } });
  await db.eventAssignment.create({ data: { ...data, assignmentDate: new Date('2026-11-01') } });
  const before = await read(event.id);
  const response = await request(`/clients/${event.clientId}`, 'PUT', { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-11-01' });
  assert.equal(response.status, 200, await response.clone().text());
  const updated = await read(event.id);
  assert.equal(Number(updated.totalRevenue), 122.53, 'October 5h rounded + November 4h46 exact');
  assert.deepEqual(updated.assignments, before.assignments);
  const overnight = await fixture({ clientId: event.clientId, date: new Date('2026-10-31') });
  await db.eventAssignment.update({ where: { id: overnight.assignments[0].id }, data: {
    validatedCheckIn: '20:10', validatedCheckOut: '00:56', clientCheckIn: '20:10', clientCheckOut: '00:56',
  } });
  const prior = await read(overnight.id);
  assert.equal((await request(`/clients/${event.clientId}`, 'PUT', { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-11-01' })).status, 200);
  assert.deepEqual({ ...await read(overnight.id), client: prior.client }, prior, 'Checkout after midnight does not reprice an October service');
});

test('partial customer receipts, adjustments, external costs, minimums and travel are preserved during propagation', async () => {
  const event = await fixture({ minimumHoursSnapshot: 6, travelExpenseEnabled: true, travelExpenseAmount: 10,
    externalCosts: JSON.stringify([{ type: 'Bebidas', supplier: 'Parceiro QA', costAmount: 20, marginPercent: 10, vatType: 'standard_23' }]),
    billingAdjustment: -1, billingStatus: 'partial70', signaledAmount: 5, paidAmount: 5,
    clientPaymentRecord: JSON.stringify({ version: 1, expectedTotal: 100, entries: [{ id: 'existing', type: 'signal', amount: 5, receivedAt: '2026-12-01' }] }) });
  const response = await request(`/clients/${event.clientId}`, 'PUT', { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-11-01' });
  assert.equal(response.status, 200, await response.clone().text());
  const updated = await read(event.id);
  for (const key of ['minimumHoursSnapshot', 'travelExpenseEnabled', 'travelExpenseAmount', 'externalCosts',
    'billingAdjustment', 'billingStatus', 'signaledAmount', 'paidAmount', 'clientPaymentRecord', 'totalCost']) {
    assert.deepEqual(updated[key], event[key], key);
  }
  assert.equal(Number(updated.billableHours), 6);
  assert.deepEqual(updated.assignments, event.assignments);
});

test('an unsafe retroactive recalculation rolls back the client and all affected events', async () => {
  const event = await fixture();
  const incomplete = await fixture({ clientId: event.clientId, requiredRoles: '[]', totalRevenue: 100 });
  await db.event.update({ where: { id: incomplete.id }, data: { totalRevenue: 100 } });
  const before = await read(event.id), blocked = await read(incomplete.id);
  const response = await request(`/clients/${event.clientId}`, 'PUT', { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-11-01' });
  assert.equal(response.status, 409, await response.clone().text());
  assert.match((await response.json()).message, new RegExp(`#${incomplete.id}`));
  assert.deepEqual(await read(event.id), before);
  assert.deepEqual(await read(incomplete.id), blocked);
});

test('retroactive reductions cannot silently erase customer overpayments or their recorded history', async () => {
  const event = await fixture({ billingStatus: 'partial70', paidAmount: 61, signaledAmount: 61,
    clientPaymentRecord: JSON.stringify({ version: 1, expectedTotal: 62.73, entries: [
      { id: 'preserved-signal', type: 'signal', amount: 61, receivedAt: '2026-12-01' },
    ] }) });
  const response = await request(`/clients/${event.clientId}`, 'PUT', { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-11-01' });
  assert.equal(response.status, 409, await response.clone().text());
  assert.match((await response.json()).message, /inferior ao valor já recebido/);
  assert.deepEqual(await read(event.id), event);
});

test('returning to rounded billing affects only services covered by the former effective date', async () => {
  const event = await fixture({ date: new Date('2026-11-12') });
  assert.equal((await request(`/clients/${event.clientId}`, 'PUT', { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-11-01' })).status, 200);
  assert.equal(Number((await read(event.id)).totalRevenue), 59.8);
  const response = await request(`/clients/${event.clientId}`, 'PUT', { hourBillingMode: 'rounded', hourBillingEffectiveFrom: null });
  assert.equal(response.status, 200, await response.clone().text());
  const restored = await read(event.id);
  assert.equal(restored.clientHourBillingMode, 'rounded');
  assert.equal(Number(restored.totalRevenue), Number(event.totalRevenue));
  assert.deepEqual(restored.assignments, event.assignments);
});

test('minute snapshots respect per-day cutoff and exclude cancelled and absent rows without changing staff payments', async () => {
  const event = await fixture({ isContinuous: true, date: new Date('2026-11-30'), endDate: new Date('2026-12-02'),
    requiredRoles: '[]', clientHourBillingMode: 'minute', clientHourBillingEffectiveFrom: new Date('2026-12-01') });
  const original = event.assignments[0];
  await db.eventAssignment.update({ where: { id: original.id }, data: { assignmentDate: new Date('2026-11-30') } });
  const { id: _id, collaborator: _collaborator, createdAt: _created, updatedAt: _updated, ...data } = original;
  const next = await db.eventAssignment.create({ data: { ...data, assignmentDate: new Date('2026-12-01') } });
  for (const status of ['cancelled', 'missed_justified', 'missed_unjustified']) {
    await db.eventAssignment.create({ data: { ...data, assignmentDate: new Date('2026-12-02'), status } });
  }
  await synchronizeEventWorkflow(db, event.id, { recalculateTotals: true });
  const current = await read(event.id), totals = calculateEventTotals(current, current.assignments);
  // No configured client rates in this fixture: use the same explicit rate grouping for the arithmetic comparison.
  current.requiredRoles = JSON.stringify([{ role: 'Emp.Mesa', day: '2026-11-30', qty: 1, agreedRate: 10.2 },
    { role: 'Emp.Mesa', day: '2026-12-01', qty: 1, agreedRate: 10.2 }]);
  const priced = calculateEventTotals(current, current.assignments);
  assert.equal(priced.totalRevenue, 122.53);
  assert.equal(Number(current.assignments.find((row) => row.id === next.id).totalPay), Number(original.totalPay));
  assert.equal(totals.totalCost, calculateEventTotals({ ...current, clientHourBillingMode: 'rounded' }, current.assignments).totalCost);
});

test('issued billing, including grouped invoices, blocks policy changes before modifying staff or money', async () => {
  for (const grouped of [false, true]) {
    const event = await fixture();
    await db.invoice.create({ data: { number: `MINUTE-${event.id}`, clientId: event.clientId,
      ...(grouped ? { eventIds: JSON.stringify([event.id]) } : { eventId: event.id }), status: 'issued', total: event.totalRevenue } });
    const before = await read(event.id);
    const response = await request(`/services/${event.id}`, 'PUT', { clientHourBillingMode: 'minute', clientHourBillingEffectiveFrom: '2026-12-01' });
    assert.equal(response.status, 409); assert.deepEqual(await read(event.id), before);
  }
});

test('invalid configuration and unauthorized writes are rejected without any monetary or staff change', async () => {
  const event = await fixture(), before = await read(event.id);
  for (const patch of [{ clientHourBillingMode: 'invalid' }, { clientHourBillingEffectiveFrom: '2026-02-30' }]) {
    const response = await request(`/services/${event.id}`, 'PUT', patch); assert.equal(response.status, 422);
  }
  assert.equal((await fetch(`${base}/services/${event.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientHourBillingMode: 'minute' }) })).status, 401);
  assert.deepEqual(await read(event.id), before);
});

test('finance Excel shows minute client duration while archived reports retain staff duration for single and multi-event reports', async () => {
  const event = await fixture({ clientHourBillingMode: 'minute', clientHourBillingEffectiveFrom: new Date('2026-12-01') });
  for (const events of [[event], [event, { ...event, id: event.id + 100, name: 'Second report event' }]]) {
    const minute = createArchiveEventWorkbook(events, XLSX, { archived: false });
    const legacy = createArchiveEventWorkbook(events.map((item) => ({ ...item, clientHourBillingMode: 'rounded' })), XLSX, { archived: false });
    const values = (book) => Object.values(book.Sheets[book.SheetNames[0]]).filter((cell) => cell?.t === 'n').map((cell) => cell.v);
    const minuteValues = values(minute), legacyValues = values(legacy);
    assert.equal(minuteValues.some((value) => Math.abs(value - 286 / 1440) < 1e-12), true);
    assert.equal(legacyValues.some((value) => Math.abs(value - 286 / 1440) < 1e-12), false);
    const archived = values(createArchiveEventWorkbook(events, XLSX));
    assert.equal(archived.some((value) => value === 300 / 1440), true);
    const labels = Object.values(minute.Sheets[minute.SheetNames[0]]).filter((cell) => cell?.t === 's').map((cell) => cell.v);
    assert.equal(labels.includes('NIF'), true);
    assert.equal(labels.includes('Horas staff'), false);
  }
});

test('real QR check-in/checkout keeps pending Staff caches/payment rounded while minute client totals are rebuilt', async () => {
  const event = await fixture({ clientHourBillingMode: 'minute', clientHourBillingEffectiveFrom: new Date('2026-12-01') });
  const assignment = event.assignments[0];
  await db.eventAssignment.update({ where: { id: assignment.id }, data: { checkIn: null, checkOut: null,
    clientCheckIn: null, clientCheckOut: null, validatedCheckIn: null, validatedCheckOut: null,
    clientRealHours: 0, clientBillableHours: 0, hoursWorked: 0, staffPayableHours: 0, totalPay: 0,
    validationStatus: 'pending', paymentStatus: 'unpaid', paymentAdjustment: 0, advancePayments: null } });
  const token = createDailyQrToken(assignment.collaboratorId, '2026-12-06');
  const now = new Date('2026-12-06T17:10:00Z');
  const initial = await readDailyQr(db, token, { now });
  const entered = await registerDailyQr(db, token, 'check_in', { assignmentId: assignment.id, revision: initial.revision }, { now });
  await registerDailyQr(db, token, 'check_out', { assignmentId: assignment.id, revision: entered.revision }, {
    now: new Date('2026-12-06T21:56:00Z'),
    afterWrite: (tx) => synchronizeEventWorkflow(tx, event.id, { recalculateTotals: true }),
  });
  const current = await read(event.id), saved = current.assignments[0];
  assert.equal(Number(saved.clientRealHours), 5); assert.equal(Number(saved.staffPayableHours), 5);
  assert.equal(Number(saved.totalPay), 40); assert.equal(staffAssignmentPaymentTotal(saved), 40);
  assert.equal(Number(current.totalCost), 40); assert.equal(Number(current.totalRevenue), 59.8);
  assert.equal(saved.checkIn, '17:10'); assert.equal(saved.checkOut, '21:56');
  assert.equal(await db.qrCheckLog.count({ where: { assignmentId: assignment.id } }), 2);
});
