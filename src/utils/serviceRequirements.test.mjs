import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveServiceRoleRequirements, effectiveFinancialRoleRequirements, requiredStaffTotal } from './serviceRequirements.js';
import { serviceTeamCoverage } from './serviceTeamCoverage.js';
import { calculateEventTotals } from '../../server/utils/eventTotals.js';
import { buildEditableTeamRows } from './serviceDetail.js';
import { buildLayoutNotifications } from './layoutNotifications.js';

function fixture() {
  return { id: 1, date: '2026-12-16', status: 'drafting', startTime: '11:00', endTime: '16:00', staffVatRateSnapshot: 23,
    requiredRoles: [{ role: 'Emp.Mesa', qty: 4, agreedRate: 10 }], externalCosts: [],
    assignments: Array.from({ length: 4 }, (_, i) => ({ id: i + 1, collaboratorId: i + 1, role: 'Emp.Mesa',
      status: 'confirmed', assignmentDate: '2026-12-16', plannedCheckIn: '11:00', plannedCheckOut: '16:00', hourlyRate: i === 3 ? 10 : 8 })) };
}

test('screenshot regression: four planned places become 3/3 and 246.00 becomes 184.50, without a forecast replacement', () => {
  const event = fixture();
  assert.equal(calculateEventTotals(event).totalRevenue, 246);
  assert.equal(calculateEventTotals(event).totalCost, 170);
  event.assignments[3].status = 'transferred';
  const snapshot = structuredClone(event);
  const team = serviceTeamCoverage(event), totals = calculateEventTotals(event);
  assert.equal(team.covered, 3); assert.equal(team.required, 3); assert.equal(team.complete, true); assert.equal(team.missing, 0);
  assert.equal(totals.totalRevenue, 184.5); assert.equal(totals.totalCost, 120); assert.equal(totals.taxAmount, 34.5); assert.equal(totals.billableHours, 15);
  assert.equal(buildEditableTeamRows(event).length, 4, 'The transferred historical row remains, without a new empty row');
  assert.equal(buildLayoutNotifications({ services: [event], now: new Date('2026-12-15T12:00:00Z') }).allItems.some((item) => item.kind === 'team_incomplete'), false);
  assert.deepEqual(event, snapshot, 'Original requirements, rates, assignments and hours are immutable');
  event.assignments[3].status = 'confirmed';
  assert.equal(serviceTeamCoverage(event).required, 4); assert.equal(calculateEventTotals(event).totalRevenue, 246);
});

test('genuine extra vacancies remain; every non-working status is excluded financially and absences retain historical team coverage', () => {
  const event = fixture(); event.requiredRoles[0].qty = 5; event.assignments[3].status = 'transferred';
  assert.equal(serviceTeamCoverage(event).required, 4); assert.equal(serviceTeamCoverage(event).missing, 1);
  assert.equal(calculateEventTotals(event).totalRevenue, 246, 'Only the transferred place is removed, not the remaining real vacancy');
  for (const status of ['cancelled', 'withdrawn', 'missed_justified', 'missed_unjustified']) {
    const changed = fixture(); changed.assignments[3].status = status;
    assert.equal(requiredStaffTotal(changed), status.startsWith('missed_') ? 4 : 3, status);
    assert.equal(serviceTeamCoverage(changed).covered, status.startsWith('missed_') ? 4 : 3, status);
    assert.equal(calculateEventTotals(changed).totalRevenue, 184.5, 'No fictitious replacement is charged for an excluded placement');
    assert.equal(calculateEventTotals(changed).totalCost, 120);
    assert.equal(effectiveFinancialRoleRequirements(changed)[0].qty, 3);
    assert.equal(buildLayoutNotifications({ services: [changed], now: new Date('2026-12-15T12:00:00Z') }).allItems.some((item) => item.kind === 'team_incomplete'), false);
    changed.requiredRoles[0].qty = 5;
    assert.equal(serviceTeamCoverage(changed).missing, 1);
    assert.equal(calculateEventTotals(changed).totalRevenue, 246, 'A separate genuinely unfilled place still has its forecast');
  }
});

test('continuous transfers reduce only the matching day and function, including legacy global requirements', () => {
  const event = fixture(); event.isContinuous = true; event.endDate = '2026-12-17';
  event.requiredRoles = [
    { role: 'Emp.Mesa', day: '2026-12-16', qty: 4, agreedRate: 10 },
    { role: 'Emp.Mesa', day: '2026-12-17', qty: 2, agreedRate: 10 },
    { role: 'Bar', day: '2026-12-16', qty: 1, agreedRate: 20 },
  ];
  event.assignments[3].status = 'transferred';
  assert.deepEqual(effectiveServiceRoleRequirements(event).map((role) => role.qty), [3, 2, 1]);
  assert.equal(requiredStaffTotal(event), 6);
  event.cancelledDays = '["2026-12-16"]';
  assert.equal(requiredStaffTotal(event), 2, 'Cancelled day transfers cannot reduce another day');
  delete event.cancelledDays;
  event.requiredRoles = [{ role: 'Emp.Mesa', qty: 4, agreedRate: 10 }];
  assert.deepEqual(effectiveServiceRoleRequirements(event).map((role) => [role.day, role.qty]), [['2026-12-16', 3], ['2026-12-17', 4]]);
  assert.equal(requiredStaffTotal(event), 7);
});

test('zero active places cannot reintroduce a saved budget forecast or produce negative quantities', () => {
  const event = fixture(); event.assignments = [event.assignments[3]]; event.assignments[0].status = 'transferred';
  event.requiredRoles[0].qty = 1; event.notes = '[BUDGET_REF:QA]'; event.totalRevenue = 61.5; event.taxAmount = 11.5; event.totalCost = 50;
  assert.equal(requiredStaffTotal(event), 0);
  assert.deepEqual(calculateEventTotals(event), { totalRevenue: 0, totalCost: 0, taxAmount: 0, realHours: 0, billableHours: 0 });
  assert.equal(calculateEventTotals(event, event.assignments, { preserveClientTotals: true }).totalRevenue, 61.5, 'Issued totals remain protected');
  event.assignments.push({ ...event.assignments[0], id: 9, collaboratorId: 9 });
  assert.equal(requiredStaffTotal(event), 0);
});

test('a manually reduced plan or an existing replacement cannot lose another active place', () => {
  const event = fixture(); event.assignments[3].status = 'transferred'; event.requiredRoles[0].qty = 3;
  assert.equal(requiredStaffTotal(event), 3); assert.equal(serviceTeamCoverage(event).complete, true);
  assert.equal(calculateEventTotals(event).totalRevenue, 184.5);
  event.requiredRoles[0].qty = 4;
  event.assignments.push({ ...event.assignments[0], id: 5, collaboratorId: 5 });
  assert.equal(requiredStaffTotal(event), 4); assert.equal(serviceTeamCoverage(event).covered, 4);
  assert.equal(calculateEventTotals(event).totalRevenue, 246);
});

for (const status of ['cancelled', 'withdrawn', 'missed_justified', 'missed_unjustified']) {
  test(`${status}: continuous day/role scope, reactivation and zero-active budget forecasts`, () => {
    const event = fixture(); event.isContinuous = true; event.endDate = '2026-12-17';
    event.requiredRoles = [
      { role: 'Emp.Mesa', day: '2026-12-16', qty: 4, agreedRate: 10 },
      { role: 'Emp.Mesa', day: '2026-12-17', qty: 2, agreedRate: 10 },
      { role: 'Bar', day: '2026-12-16', qty: 1, agreedRate: 20 },
    ];
    event.assignments[3].status = status;
    const original = structuredClone(event);
    assert.deepEqual(effectiveFinancialRoleRequirements(event).map((role) => role.qty), [3, 2, 1]);
    assert.deepEqual(effectiveServiceRoleRequirements(event).map((role) => role.qty), [status.startsWith('missed_') ? 4 : 3, 2, 1]);
    assert.deepEqual(event, original);
    event.assignments[3].status = 'confirmed';
    assert.deepEqual(effectiveFinancialRoleRequirements(event).map((role) => role.qty), [4, 2, 1]);
    const empty = fixture(); empty.assignments.forEach((row) => { row.status = status; });
    empty.totalRevenue = 246; empty.totalCost = 170; empty.taxAmount = 46; empty.notes = '[BUDGET_REF:QA]';
    assert.deepEqual(calculateEventTotals(empty), { totalRevenue: 0, totalCost: 0, taxAmount: 0, realHours: 0, billableHours: 0 });
    assert.equal(serviceTeamCoverage(empty).covered, status.startsWith('missed_') ? 4 : 0);
    assert.equal(requiredStaffTotal(empty), status.startsWith('missed_') ? 4 : 0);
  });
}
