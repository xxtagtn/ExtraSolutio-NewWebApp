import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeAssignment, normalizeBudget, normalizeClient, normalizeEvent } from './crud.js';
import { reconcileEventRangeData } from '../utils/eventRangeReconciliation.js';
import {
  buildEditableTeamRows,
  editableTeamRowsToAssignmentDrafts,
  normalizeDailyRoleRequirements,
  removeEditableTeamRow,
} from '../../src/utils/serviceDetail.js';

test('explicitly removed event and assignment forecasts persist as null, while omitted fields remain untouched', () => {
  assert.deepEqual(normalizeEvent({ startTime: '', endTime: '' }), { startTime: null, endTime: null });
  assert.deepEqual(normalizeEvent({ startTime: null }), { startTime: null });
  assert.deepEqual(normalizeEvent({}), {});
  assert.deepEqual(normalizeAssignment({ plannedCheckIn: '', plannedCheckOut: '' }), { plannedCheckIn: null, plannedCheckOut: null });
  assert.equal(Object.hasOwn(normalizeAssignment({}), 'plannedCheckIn'), false);
});

for (const scenario of [
  { name: 'last saved vacancy', savedDraft: true },
  { name: 'only row on the selected day', savedDraft: true, emptyDay: true },
  { name: 'vacancy with another day still unassigned', savedDraft: true, otherDraft: true },
  { name: 'generated vacancy without a saved draft', savedDraft: false },
]) {
  test(`deleting ${scenario.name} in an archived continuous event survives save and reopen`, () => {
    const assignments = ['2026-08-01', '2026-08-02', '2026-08-03']
      .filter((day) => !scenario.emptyDay || day !== '2026-08-02')
      .map((assignmentDate, index) => ({
        id: index + 1,
        collaboratorId: 10,
        role: 'Barman',
        assignmentDate,
        status: 'confirmed',
        validationStatus: 'validated',
        paymentStatus: 'paid',
        checkIn: '10:00',
        checkOut: '14:00',
        paymentDate: '2026-08-10',
      }));
    const drafts = [
      ...(scenario.savedDraft ? [{ draftId: 'vacancy', role: 'Barman', assignmentDate: '2026-08-02' }] : []),
      ...(scenario.otherDraft ? [{ draftId: 'other-day', role: 'Barman', assignmentDate: '2026-08-03' }] : []),
    ];
    const original = {
      id: 42,
      date: '2026-08-01',
      endDate: '2026-08-03',
      isContinuous: true,
      status: 'finalized',
      statusMode: 'manual',
      billingStatus: 'paid',
      cancelledDays: null,
      requiredRoles: JSON.stringify([
        { role: 'Barman', qty: 1, day: '2026-08-01' },
        { role: 'Barman', qty: scenario.emptyDay ? 1 : 2, day: '2026-08-02' },
        { role: 'Barman', qty: scenario.otherDraft ? 2 : 1, day: '2026-08-03' },
      ]),
      assignmentDrafts: drafts.length ? JSON.stringify(drafts) : null,
      assignments,
    };
    const before = structuredClone(original);
    const requirements = normalizeDailyRoleRequirements(original);
    const rows = buildEditableTeamRows({ ...original, requiredRoles: requirements });
    const vacancy = rows.find((row) => !row.collaboratorId && row.assignmentDate === '2026-08-02');
    assert.ok(vacancy);
    const removed = removeEditableTeamRow(rows, requirements, original, vacancy.rowKey);
    const body = {
      requiredRoles: removed.requirements,
      assignmentDrafts: editableTeamRowsToAssignmentDrafts(removed.rows),
    };

    // Exercise the same normalization and reconciliation used by PUT /services/:id.
    let saved = original;
    for (let save = 0; save < 2; save += 1) {
      const result = reconcileEventRangeData(saved, normalizeEvent(body));
      saved = JSON.parse(JSON.stringify({ ...saved, ...result.data }));
      const reopened = buildEditableTeamRows(saved);
      assert.equal(reopened.some((row) => !row.collaboratorId && row.assignmentDate === '2026-08-02'), false);
      assert.equal(reopened.filter((row) => row.assignmentDate === '2026-08-02').length, scenario.emptyDay ? 0 : 1);
      assert.equal(reopened.filter((row) => row.assignmentDate === '2026-08-01').length, 1);
      assert.equal(reopened.filter((row) => row.assignmentDate === '2026-08-03').length, scenario.otherDraft ? 2 : 1);
      assert.deepEqual(saved.assignments, before.assignments);
      assert.equal(saved.status, before.status);
      assert.equal(saved.statusMode, before.statusMode);
      assert.equal(saved.billingStatus, before.billingStatus);
    }
    assert.deepEqual(original, before);
  });
}

test('normalizes event billing payment date when provided', () => {
  const payload = normalizeEvent({ billingPaymentDate: '2026-06-05' });

  assert.equal(payload.billingPaymentDate instanceof Date, true);
  assert.equal(payload.billingPaymentDate.toISOString().slice(0, 10), '2026-06-05');
});

test('normalizes the event workflow mode', () => {
  assert.equal(normalizeEvent({ statusMode: 'manual' }).statusMode, 'manual');
  assert.equal(normalizeEvent({ statusMode: 'unexpected-value' }).statusMode, 'automatic');
});

test('normalizes empty event billing payment date to null', () => {
  const payload = normalizeEvent({ billingPaymentDate: '' });

  assert.equal(payload.billingPaymentDate, null);
});

test('normalizes the client signal date for event payment tracking', () => {
  const payload = normalizeEvent({ signaledAt: '2026-07-11' });

  assert.equal(payload.signaledAt instanceof Date, true);
  assert.equal(payload.signaledAt.toISOString().slice(0, 10), '2026-07-11');
});

test('allows an event without a registered client and preserves its free-text name', () => {
  const payload = normalizeEvent({
    clientId: '',
    clientName: 'Restaurante XPTO',
  });

  assert.equal(payload.clientId, null);
  assert.equal(payload.clientName, 'Restaurante XPTO');
});

test('clears a previously selected client when an event is switched to a free-text client', () => {
  const payload = normalizeEvent({
    clientId: null,
    clientName: 'João Silva',
  });

  assert.equal(payload.clientId, null);
  assert.equal(payload.clientName, 'João Silva');
});

test('normalizes event financial totals from budget conversion values', () => {
  const payload = normalizeEvent({
    totalRevenue: '284,50 EUR',
    totalCost: '120,25 EUR',
    realHours: '12,50',
    billableHours: '15,00',
    minimumHoursSnapshot: '5',
  });

  assert.equal(payload.totalRevenue, 284.5);
  assert.equal(payload.totalCost, 120.25);
  assert.equal(payload.realHours, 12.5);
  assert.equal(payload.billableHours, 15);
  assert.equal(payload.minimumHoursSnapshot, 5);
});

test('preserves independent per-day role requirements for continuous events', () => {
  const payload = normalizeEvent({
    requiredRoles: [
      { role: 'Emp.Mesa', qty: 4, agreedRate: '10,50', day: '2026-09-01', start: '11:30', end: '18:00', order: 0 },
      { role: 'Barman', qty: 2, agreedRate: '12,00', day: '2026-09-02', order: 1 },
    ],
  });

  assert.deepEqual(JSON.parse(payload.requiredRoles), [
    { role: 'Emp.Mesa', qty: 4, agreedRate: 10.5, day: '2026-09-01', start: '11:30', end: '18:00', order: 0 },
    { role: 'Barman', qty: 2, agreedRate: 12, day: '2026-09-02', order: 1 },
  ]);
});

test('normalizes the manual staff travel hourly rate', () => {
  const payload = normalizeEvent({
    travelStaffHourlyRate: '7,50€',
  });

  assert.equal(payload.travelStaffHourlyRate, 7.5);
});

test('normalizes event kilometer cars for persistence', () => {
  const payload = normalizeEvent({
    travelCars: [
      { label: 'Carro 1', km: '100', kmRate: '0,40', durationHours: '2', travelPeople: '3', travelStaffHourlyRate: '15,00€' },
      { label: '', km: '', kmRate: '0,40', durationHours: '', travelPeople: '', travelStaffHourlyRate: '' },
    ],
  });

  assert.equal(payload.travelCars, JSON.stringify([
    { id: 'car-1', label: 'Carro 1', km: 100, kmRate: 0.4, durationHours: 2, travelPeople: 3, travelStaffHourlyRate: 15 },
  ]));
});

test('normalizes empty event collaborator rows as assignment drafts', () => {
  const payload = normalizeEvent({
    assignmentDrafts: [
      {
        role: 'Emp.Mesa',
        collaboratorId: '',
        assignmentDate: '2026-09-01',
        plannedCheckIn: '11:30',
        plannedCheckOut: '16:00',
      },
      { role: 'Barman', collaboratorId: '7', assignmentDate: '2026-09-01' },
    ],
  });

  assert.equal(payload.assignmentDrafts, JSON.stringify([
    {
      draftId: 'draft-1',
      role: 'Emp.Mesa',
      assignmentDate: '2026-09-01',
      plannedCheckIn: '11:30',
      plannedCheckOut: '16:00',
      hourlyRate: '',
      workLocationId: '',
      status: 'pending_confirmation',
      clientSynced: false,
      isDriver: false,
      validationNotes: '',
    },
  ]));
});

test('normalizes budget kilometer cars for persistence', () => {
  const payload = normalizeBudget({
    travelCars: [
      { label: 'Viatura A', km: '60', kmRate: '0,40', durationHours: '1,5', travelPeople: '2', travelStaffHourlyRate: '10' },
    ],
  });

  assert.equal(payload.travelCars, JSON.stringify([
    { id: 'car-1', label: 'Viatura A', km: 60, kmRate: 0.4, durationHours: 1.5, travelPeople: 2, travelStaffHourlyRate: 10 },
  ]));
});

test('normalizes client minimum hours as an optional decimal', () => {
  const conditions = { billingMethod: 'per_event', paymentTerm: 'immediate' };
  assert.equal(normalizeClient({ ...conditions, minimumHours: '4,5' }).minimumHours, 4.5);
  assert.equal(normalizeClient({ ...conditions, minimumHours: '' }).minimumHours, 0);
});

test('client normalization requires billing conditions and preserves them on partial updates', () => {
  assert.throws(() => normalizeClient({ minimumHours: '4,5' }), { statusCode: 400 });
  assert.throws(() => normalizeClient({ billingMethod: 'per_event' }), { statusCode: 400 });
  assert.throws(() => normalizeClient({ paymentTerm: 'immediate' }), { statusCode: 400 });
  const conditions = { billingMethod: 'per_event', paymentTerm: 'days_30' };
  const payload = normalizeClient({ minimumHours: '4,5' }, conditions);
  assert.equal(payload.billingMethod, conditions.billingMethod);
  assert.equal(payload.paymentTerm, conditions.paymentTerm);
  assert.equal(payload.minimumHours, 4.5);
  assert.throws(() => normalizeClient({ billingMethod: 'per_event', paymentTerm: 'custom', paymentTermDays: -1 }), { statusCode: 400 });
});

test('normalizes client role rates and marks the change date when values change', () => {
  const previous = {
    billingMethod: 'per_event', paymentTerm: 'immediate',
    roleRates: JSON.stringify([{ role: 'Barman', rate: 10 }]),
  };
  const payload = normalizeClient({
    name: 'BLACK',
    roleRates: [
      { role: 'Barman', rate: '12,50€' },
      { role: 'Emp.Mesa', rate: '' },
      { role: '', rate: '9' },
    ],
  }, previous);

  assert.deepEqual(JSON.parse(payload.roleRates), [{ role: 'Barman', rate: 12.5 }]);
  assert.equal(payload.roleRatesUpdatedAt instanceof Date, true);
});

test('normalizes client operational defaults and prepayment rule', () => {
  const payload = normalizeClient({
    billingMethod: 'per_event', paymentTerm: 'immediate',
    defaultUniform: 'Camisa Preta',
    defaultOnsiteContactName: 'Paulo Martins',
    defaultOnsiteContactPhone: '912345678',
    prepaymentPercent: '70,5',
    prepaymentRemainingDaysBefore: '-3',
  });

  assert.equal(payload.defaultUniform, 'Camisa Preta');
  assert.equal(payload.defaultOnsiteContactName, 'Paulo Martins');
  assert.equal(payload.defaultOnsiteContactPhone, '912345678');
  assert.equal(payload.prepaymentPercent, 70.5);
  assert.equal(payload.prepaymentRemainingDaysBefore, 0);
});

test('does not change client role rate date when rates are unchanged', () => {
  const previous = {
    billingMethod: 'per_event', paymentTerm: 'immediate',
    roleRates: JSON.stringify([{ role: 'Barman', rate: 12.5 }]),
    roleRatesUpdatedAt: new Date('2026-06-01T00:00:00.000Z'),
  };
  const payload = normalizeClient({
    roleRates: [{ role: 'Barman', rate: '12,50€' }],
  }, previous);

  assert.equal(payload.roleRates, JSON.stringify([{ role: 'Barman', rate: 12.5 }]));
  assert.equal(payload.roleRatesUpdatedAt, undefined);
});

test('normalizes assignment client sync flag', () => {
  assert.equal(normalizeAssignment({ clientSynced: true }).clientSynced, true);
  assert.equal(normalizeAssignment({ clientSynced: 'false' }).clientSynced, false);
});

test('normalizes assignment WhatsApp preference', () => {
  assert.equal(normalizeAssignment({ whatsappEnabled: true }).whatsappEnabled, true);
  assert.equal(normalizeAssignment({ whatsappEnabled: 'false' }).whatsappEnabled, false);
});

test('normalizes assignment driver flag', () => {
  assert.equal(normalizeAssignment({ isDriver: true }).isDriver, true);
  assert.equal(normalizeAssignment({ isDriver: 'false' }).isDriver, false);
});

test('normalizes assignment real and billable client hours', () => {
  const payload = normalizeAssignment({
    clientRealHours: '3,5',
    clientBillableHours: '5',
  });

  assert.equal(payload.clientRealHours, 3.5);
  assert.equal(payload.clientBillableHours, 5);
});

test('normalizes assignment advance payments', () => {
  const payload = normalizeAssignment({
    advancePayments: [
      { id: 'a1', date: '2026-06-10', amount: '12,50€', note: 'Deslocação', car: true },
      { id: 'a2', date: '2026-06-11', amount: '', note: 'Sem valor' },
    ],
  });

  assert.equal(payload.advancePayments, JSON.stringify([
    { id: 'a1', date: '2026-06-10', amount: 12.5, note: 'Deslocação', car: true },
  ]));
});

test('syncs validation notes into staff payment notes when payment notes are not provided', () => {
  const payload = normalizeAssignment({
    validationNotes: 'Cliente confirmou atraso na saida.',
  });

  assert.equal(payload.validationNotes, 'Cliente confirmou atraso na saida.');
  assert.equal(payload.paymentNotes, 'Cliente confirmou atraso na saida.');
});

test('keeps explicit staff payment notes when validation notes are also provided', () => {
  const payload = normalizeAssignment({
    validationNotes: 'Nota da validacao.',
    paymentNotes: 'Nota financeira manual.',
  });

  assert.equal(payload.validationNotes, 'Nota da validacao.');
  assert.equal(payload.paymentNotes, 'Nota financeira manual.');
});

test('normalizes assignment deferred payment month', () => {
  assert.equal(normalizeAssignment({ paymentDeferredMonth: '2026-08' }).paymentDeferredMonth, '2026-08');
  assert.equal(normalizeAssignment({ paymentDeferredMonth: '' }).paymentDeferredMonth, null);
});

test('accepts a budget without staff when it contains an external partner cost', () => {
  const payload = normalizeBudget({
    categories: [],
    externalCosts: [{ type: 'Material', costAmount: 790, marginPercent: 20 }],
    totalAmount: 1166.04,
  });

  assert.equal(payload.categories, '[]');
  assert.equal(JSON.parse(payload.externalCosts)[0].costAmount, 790);
  assert.equal(payload.totalAmount, 1166.04);
});

test('rejects a budget without staff or a valid external partner cost', () => {
  assert.throws(
    () => normalizeBudget({ categories: [], externalCosts: [] }),
    (error) => error.statusCode === 422
      && error.expose === true
      && /função de Staff|custo externo/i.test(error.message),
  );
});
