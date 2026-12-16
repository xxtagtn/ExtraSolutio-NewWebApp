import test from 'node:test';
import assert from 'node:assert/strict';
import { ASSIGNMENT_STATUS_OPTIONS, INACTIVE_ASSIGNMENT_STATUS_CODES, assignmentStatusKey, assignmentStatusReason } from './assignmentStatus.js';
import { serviceTeamCoverage } from '../src/utils/serviceTeamCoverage.js';
import { billableAssignments, serviceDetailMetrics } from '../src/utils/serviceDetail.js';
import { billableEventAssignments } from '../src/utils/eventFinancialRules.js';
import { calculateEventTotals } from '../server/utils/eventTotals.js';
import { eventCostSummary } from '../src/utils/eventCostSummary.js';
import { buildStaffBalance } from '../src/utils/balanceStaff.js';
import { financeEventOperationalSummary } from '../src/utils/financeEventIdentity.js';
import { buildEventAttendanceRows } from '../src/utils/eventAttendanceExcel.js';
import { buildCommunicationCenter } from '../src/utils/communicationCenter.js';
import { buildLayoutNotifications } from '../src/utils/layoutNotifications.js';
import { buildServiceDuplicateForm } from '../src/utils/serviceDuplication.js';
import { staffAssignmentPaymentTotal } from '../src/utils/staffPayment.js';
import { normalizeAssignment } from '../server/routes/crud.js';

const now = new Date('2026-12-10T12:00:00Z');
const worked = { id: 1, collaboratorId: 1, role: 'Emp.Mesa', collaborator: { id: 1, name: 'Pessoa QA' },
  assignmentDate: '2026-11-20', status: 'confirmed', clientSynced: true, hourlyRate: 8,
  plannedCheckIn: '10:00', plannedCheckOut: '14:00', checkIn: '10:00', checkOut: '14:16',
  clientCheckIn: '10:00', clientCheckOut: '14:16', validatedCheckIn: '10:00', validatedCheckOut: '14:16',
  validationStatus: 'validated', paymentStatus: 'unpaid', advancePayments: [], staffPayableHours: 4.5, totalPay: 36 };
const fixture = (status) => ({ id: 1, name: 'Status regression', date: '2026-11-20', status: 'finalized',
  clientHourBillingMode: 'minute', clientHourBillingEffectiveFrom: '2026-11-01', staffVatRateSnapshot: 23,
  requiredRoles: [{ role: 'Emp.Mesa', qty: 2, agreedRate: 12 }], externalCosts: [],
  assignments: [structuredClone(worked), { ...structuredClone(worked), id: 2, collaboratorId: 2, status, statusReason: 'Motivo da presença 2' }] });

test('exactly six short labels preserve both legacy absence classifications', () => {
  assert.deepEqual(ASSIGNMENT_STATUS_OPTIONS.map((item) => item.label), ['A aguardar', 'Confirmado', 'Cancelado', 'Desmarcou', 'Transferido', 'Faltou']);
  assert.equal(assignmentStatusKey('missed_justified'), 'missed');
  assert.equal(assignmentStatusKey('missed_unjustified'), 'missed');
  assert.equal(assignmentStatusKey('assigned'), 'pending_confirmation');
  assert.equal(assignmentStatusReason('withdrawn', '  Imprevisto pessoal.  '), 'Imprevisto pessoal.');
  assert.equal(assignmentStatusReason('missed_justified', 'Doença'), 'Doença');
  assert.equal(assignmentStatusReason('missed_unjustified', null), '');
  assert.equal(assignmentStatusReason('confirmed', 'Motivo antigo'), '');
});

test('optional reasons normalize to null, preserve omitted values and reject invalid payloads', () => {
  assert.equal(normalizeAssignment({ statusReason: '  Texto livre\nmais extenso  ' }).statusReason, 'Texto livre\nmais extenso');
  assert.equal(normalizeAssignment({ statusReason: '' }).statusReason, null);
  assert.equal(normalizeAssignment({ statusReason: null }).statusReason, null);
  assert.equal(Object.hasOwn(normalizeAssignment({ status: 'confirmed' }), 'statusReason'), false);
  for (const statusReason of [{ text: 'wrong' }, 'a'.repeat(4001)]) assert.throws(() => normalizeAssignment({ statusReason }), { statusCode: 422 });
});

for (const status of INACTIVE_ASSIGNMENT_STATUS_CODES) {
  test(`${status}: excludes the placement from team, validation, finance and attendance without deleting its record`, () => {
    const event = fixture(status), before = structuredClone(event), legacy = fixture('cancelled');
    assert.deepEqual(serviceTeamCoverage(event), { required: 1, confirmed: 1, missed: 0, covered: 1,
      pending: 0, assigned: 1, missing: 0, complete: true });
    assert.deepEqual(billableAssignments(event.assignments).map((row) => row.id), [1]);
    assert.deepEqual(billableEventAssignments(event.assignments).map((row) => row.id), [1]);
    assert.equal(serviceDetailMetrics(event).assigned, 1);
    assert.equal(serviceDetailMetrics(event).validated, 1);
    assert.deepEqual(calculateEventTotals(event), calculateEventTotals(legacy));
    assert.deepEqual(eventCostSummary(event), eventCostSummary(legacy));
    assert.deepEqual(buildStaffBalance({ services: [event], period: { year: '2026', month: 11 } }),
      buildStaffBalance({ services: [legacy], period: { year: '2026', month: 11 } }));
    assert.equal(financeEventOperationalSummary(event).assignmentCount, 1);
    assert.equal(buildEventAttendanceRows({ assignments: event.assignments }).length, 1);
    assert.deepEqual(buildCommunicationCenter({ services: [event] }, { today: now }), buildCommunicationCenter({ services: [legacy] }, { today: now }));
    assert.deepEqual(buildLayoutNotifications({ services: [event], now }), buildLayoutNotifications({ services: [legacy], now }));
    assert.deepEqual(buildServiceDuplicateForm(event, {}, { includeTeam: true }).assignments.map((row) => row.collaboratorId), [1]);
    assert.equal(staffAssignmentPaymentTotal(worked), 36, 'The existing Staff rounding is unchanged');
    assert.deepEqual(event, before);
  });
}

test('both absences still count for the team, but not for hours validation or finance', () => {
  for (const status of ['missed_justified', 'missed_unjustified']) {
    const event = fixture(status);
    assert.equal(serviceTeamCoverage(event).complete, true);
    assert.equal(serviceTeamCoverage(event).missed, 1);
    assert.equal(serviceDetailMetrics(event).assigned, 1);
    assert.deepEqual(calculateEventTotals(event), calculateEventTotals(fixture('cancelled')));
  }
});
