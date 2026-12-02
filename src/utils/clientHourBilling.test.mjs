import test from 'node:test';
import assert from 'node:assert/strict';
import { clientBillingChargeHours, clientBillingClockHours, clientBillingRealHours, clientBillingDuration,
  clientHourBillingMode, clientHourBillingSummaryLabel } from './clientHourBilling.js';
import { clientChargeHours, clientRealHours, roundedBillableHours, staffPaymentHours, staffWorkedHours } from './serviceFinance.js';
import { assignmentDerivedHours } from './assignmentDerivedHours.js';
import { calculateEventTotals } from '../../server/utils/eventTotals.js';
import { financeEventOperationalSummary } from './financeEventIdentity.js';
import { buildClientFinanceSnapshot } from './clientFinanceSnapshot.js';
import { staffAssignmentPaymentTotal } from './staffPayment.js';
import { staffPaymentRemaining } from './staffAdvances.js';
import { normalizeHourBillingMode, normalizeHourBillingDate, clientHourBillingSnapshot } from '../../server/utils/clientHourBillingConfig.js';

const minute = { date: '2026-12-06', clientHourBillingMode: 'minute', clientHourBillingEffectiveFrom: '2026-12-01',
  minimumHoursSnapshot: 0, requiredRoles: [{ role: 'Emp.Mesa', qty: 1, agreedRate: 10.2 }], staffVatRateSnapshot: 23 };
const row = { id: 1, role: 'Emp.Mesa', collaboratorId: 1, status: 'confirmed', hourlyRate: 8,
  checkIn: '17:10', checkOut: '21:56', clientCheckIn: '17:10', clientCheckOut: '21:56',
  validatedCheckIn: '17:10', validatedCheckOut: '21:56', validationStatus: 'validated' };

test('minute billing uses 4h46 at 10.20 = 48.62 + 11.18 VAT while staff remains exactly 5h at 8 = 40', () => {
  assert.equal(clientBillingChargeHours(row, minute), 286 / 60);
  assert.equal(clientBillingRealHours(row, minute), 286 / 60);
  assert.equal(clientBillingDuration(286 / 60, minute), '4h46');
  assert.equal(staffPaymentHours(row), 5); assert.equal(staffWorkedHours(row), 5);
  const legacy = calculateEventTotals({ ...minute, clientHourBillingMode: 'rounded' }, [row]);
  const exact = calculateEventTotals(minute, [row]);
  assert.equal(exact.totalCost, 40); assert.equal(exact.totalCost, legacy.totalCost);
  assert.equal(exact.totalRevenue, 59.8); assert.equal(exact.taxAmount, 11.18);
  assert.equal(legacy.totalRevenue, 62.73);
});

test('all old/default client policies retain exact existing source precedence and formatting', () => {
  for (const assignment of [row, { checkIn: '18:12', checkOut: '23:44' }, { clientRealHours: 3.5, clientBillableHours: 4.5 }, {},
    { plannedCheckIn: '23:10', plannedCheckOut: '02:17' }, { validatedCheckIn: '09:00', validatedCheckOut: '09:00' }]) {
    for (const event of [{}, { ...minute, clientHourBillingMode: 'rounded' }, { ...minute, date: '2026-11-30' }]) {
      assert.equal(clientBillingChargeHours(assignment, event), clientChargeHours(assignment, event.startTime, event.endTime, event.minimumHoursSnapshot));
      assert.equal(clientBillingRealHours(assignment, event), clientRealHours(assignment));
    }
  }
  assert.equal(clientBillingDuration(5.5, {}), '5:30h');
});

test('duration formatting remains safe while a validation panel loses its selected event after acceptance', () => {
  assert.equal(clientBillingDuration(0, null), '0:00h');
  assert.equal(clientBillingDuration(5.5, null), '5:30h');
  assert.equal(clientBillingDuration(286 / 60, minute), '4h46');
});

test('cutoff uses each continuous service day, never a live client default or the overnight exit day', () => {
  const event = { ...minute, date: '2026-11-01', isContinuous: true, endDate: '2026-12-31',
    client: { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-10-01' } };
  assert.equal(clientHourBillingMode(event, { assignmentDate: '2026-11-30' }), 'rounded');
  assert.equal(clientHourBillingMode(event, { assignmentDate: '2026-12-01' }), 'minute');
  assert.equal(clientHourBillingMode({ date: '2026-12-01', client: event.client }), 'rounded');
  assert.equal(clientHourBillingSummaryLabel([{ ...event, assignments: [
    { assignmentDate: '2026-11-30' }, { assignmentDate: '2026-12-01' },
  ] }]), 'Regras mistas');
  assert.equal(clientBillingClockHours('23:50', '00:17', event, { assignmentDate: '2026-11-30' }), 0.5);
  assert.equal(clientBillingClockHours('23:50', '00:17', event, { assignmentDate: '2026-12-01' }), 27 / 60);
});

test('minute sources preserve validation priority, client minimums, missing/zero clocks and fractional-hour precision', () => {
  assert.equal(clientBillingChargeHours(row, { ...minute, minimumHoursSnapshot: 5 }), 5);
  assert.equal(clientBillingRealHours(row, { ...minute, minimumHoursSnapshot: 5 }), 286 / 60);
  assert.equal(clientBillingChargeHours({ ...row, validatedCheckIn: null, validatedCheckOut: null }, minute), 286 / 60);
  assert.equal(clientBillingChargeHours({ plannedCheckIn: '10:00', plannedCheckOut: '10:01' }, minute), 1 / 60);
  assert.equal(calculateEventTotals({ ...minute, staffVatRateSnapshot: 0 }, [
    { ...row, validatedCheckIn: '10:00', validatedCheckOut: '10:01' },
  ]).totalRevenue, 0.17);
  assert.equal(clientBillingClockHours('10:00', '10:00', minute), 0);
  assert.equal(clientBillingClockHours('25:00', '12:00', minute), 0);
  assert.equal(clientBillingClockHours('10:00', '', minute), 0);
  assert.equal(clientBillingDuration(317 / 60, minute), '5h17');
  assert.equal(clientBillingDuration(1220 + 42 / 60, minute), '1220h42');
});

test('every rounding threshold and overnight source preserves staff hours, pay, adjustments and advances', () => {
  for (let entry = 0; entry < 60; entry++) for (let exit = 0; exit < 60; exit++) {
    const start = `18:${String(entry).padStart(2, '0')}`, end = `23:${String(exit).padStart(2, '0')}`;
    const source = { ...row, checkIn: start, checkOut: end, clientCheckIn: start, clientCheckOut: end,
      validatedCheckIn: start, validatedCheckOut: end, paymentAdjustment: -2,
      advancePayments: [{ amount: 5 }], collaborator: { includeVat: true } };
    const before = assignmentDerivedHours(source, { ...minute, clientHourBillingMode: 'rounded' });
    const after = assignmentDerivedHours(source, minute);
    for (const key of ['hoursWorked', 'staffPayableHours', 'totalPay']) assert.equal(after[key], before[key]);
    const oldPayment = { ...source, ...before }, newPayment = { ...source, ...after };
    assert.equal(staffPaymentHours(newPayment), roundedBillableHours(start, end));
    assert.equal(staffAssignmentPaymentTotal(newPayment), staffAssignmentPaymentTotal(oldPayment));
    assert.equal(staffPaymentRemaining(staffAssignmentPaymentTotal(newPayment), source.advancePayments),
      staffPaymentRemaining(staffAssignmentPaymentTotal(oldPayment), source.advancePayments));
  }
});

test('finance detail and billing-period allocation use the same minute base without modifying staff', () => {
  const event = { ...minute, id: 1, clientId: 1, client: { id: 1, billingMethod: 'monthly', paymentTerm: 'days_30' },
    status: 'finalized', billingStatus: 'pending', assignments: [row], ...calculateEventTotals(minute, [row]) };
  const summary = financeEventOperationalSummary(event);
  assert.equal(summary.billableHours, 286 / 60);
  assert.equal(summary.days[0].billableValue, 48.62);
  assert.equal(buildClientFinanceSnapshot(event).periods[0].total, 59.8);
  assert.equal(event.totalCost, 40);
});

test('pending QR punches and accepted Staff without Client clocks keep rounded compatibility caches and payment', () => {
  for (const validationStatus of ['pending', 'staff_accepted']) {
    const source = { ...row, validationStatus, clientCheckIn: null, clientCheckOut: null,
      validatedCheckIn: null, validatedCheckOut: null };
    const rounded = assignmentDerivedHours(source, { ...minute, clientHourBillingMode: 'rounded' });
    const exact = assignmentDerivedHours(source, minute);
    assert.deepEqual(exact, rounded);
    const stored = { ...source, ...exact };
    assert.equal(staffPaymentHours(stored), 5);
    assert.equal(staffAssignmentPaymentTotal(stored), 40);
    assert.equal(clientBillingRealHours(stored, minute), 286 / 60);
    assert.equal(clientBillingChargeHours(stored, minute), 286 / 60);
  }
});

test('configuration is explicit, validated and snapshotted without changing historical events', () => {
  assert.throws(() => normalizeHourBillingMode('nearest'), { statusCode: 422 });
  assert.throws(() => normalizeHourBillingDate('2026-02-30'), { statusCode: 422 });
  assert.equal(normalizeHourBillingDate('2026-12-01').toISOString(), '2026-12-01T00:00:00.000Z');
  const client = { hourBillingMode: 'minute', hourBillingEffectiveFrom: '2026-12-01' };
  assert.equal(clientHourBillingSnapshot({}, client).clientHourBillingMode, 'minute');
  assert.equal(clientHourBillingSnapshot({}, client, { clientId: 1, clientHourBillingMode: 'rounded' }).clientHourBillingMode, 'rounded');
  assert.equal(clientHourBillingSnapshot({ clientId: 2 }, client, { clientId: 1 }).clientHourBillingMode, 'minute');
});
