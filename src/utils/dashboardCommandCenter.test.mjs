import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateVatAmount, sumMoney } from '../../shared/money.js';
import { buildClientFinancialSummary } from './clientFinancialSummary.js';
import { buildDashboardCommandCenter } from './dashboardCommandCenter.js';

const today = new Date('2026-06-30T12:00:00');

function serviceForBilling(id, base, overrides = {}) {
  const taxAmount = calculateVatAmount(base, 23);
  return { id, date: '2026-06-15', status: 'finalized', billingStatus: 'pending',
    clientId: 1, client: { id: 1, billingMethod: 'monthly', paymentTerm: 'days_15' },
    totalRevenue: sumMoney(base, taxAmount), taxAmount, staffVatRateSnapshot: 23, ...overrides };
}

test('matches Financeiro with the reported gross total, negative adjustment and monthly VAT rounding', () => {
  const bases = [...Array(5).fill(1000.5), ...Array(4).fill(1000), 10814.7];
  const services = bases.map((base, index) => serviceForBilling(index + 1, base, {
    billingAdjustment: index === bases.length - 1 ? -51 : 0,
  }));
  const before = structuredClone(services);
  const [finance] = buildClientFinancialSummary({ events: services, period: '2026-06' });

  assert.equal(sumMoney(...services.map((service) => service.totalRevenue)), 24375.18);
  assert.equal(finance.adjustments, -51);
  assert.equal(finance.pendingBillingBase, 19766.2);
  assert.equal(finance.billingVatRounding, -0.02);
  assert.equal(finance.pendingBilling, 24312.43);
  assert.equal(buildDashboardCommandCenter({ services }, { today }).kpis.readyToInvoice.value, finance.pendingBilling);
  assert.deepEqual(services, before);
});

test('includes adjusted pending invoices across months without counting issued, archived or unfinished services', () => {
  const services = [
    serviceForBilling(1, 100, { billingAdjustment: 5, billingStatus: 'partial70', signaledAmount: 50 }),
    serviceForBilling(2, 100, { date: '2026-05-15', billingAdjustment: -5, staffVatRateSnapshot: 0, taxAmount: 0, totalRevenue: 100 }),
    serviceForBilling(3, 100, { status: 'team_complete' }),
    serviceForBilling(4, 100, { status: 'cancelled' }),
    serviceForBilling(5, 100, { billingStatus: 'invoiced' }),
    serviceForBilling(6, 100, { billingStatus: 'paid', paidAmount: 123 }),
    serviceForBilling(7, 100),
    serviceForBilling(8, 100),
    serviceForBilling(9, 100, { billingStatus: 'cancelled' }),
  ];
  const invoices = [{ id: 1, clientId: 1, eventIds: '[7,8]', status: 'issued', issueDate: '2026-06-20', total: 246 }];

  assert.equal(buildDashboardCommandCenter({ services, invoices }, { today }).kpis.readyToInvoice.value, 224.15);
});

test('builds operational dashboard metrics from current app data', () => {
  const overview = buildDashboardCommandCenter({
    services: [
      {
        id: 1,
        name: 'Restaurante Luz Chakall',
        date: '2026-06-30',
        startTime: '11:30',
        endTime: '16:00',
        status: 'team_complete',
        totalRevenue: '284',
        client: { name: 'SSH' },
        requiredRoles: JSON.stringify([{ role: 'Emp.Mesa', qty: 2 }]),
        assignments: [
          { status: 'confirmed', validationStatus: 'pending' },
          { status: 'confirmed', validationStatus: 'validated' },
        ],
      },
      {
        id: 2,
        name: 'Hotel Altis',
        date: '2026-07-01',
        startTime: '10:00',
        endTime: '22:00',
        status: 'drafting',
        client: { name: 'Hotel Altis' },
        requiredRoles: [{ role: 'Barman', qty: 3 }],
        assignments: [
          { status: 'confirmed', validationStatus: 'pending' },
          { status: 'pending_confirmation', validationStatus: 'pending' },
        ],
      },
      {
        id: 3,
        name: 'Evento faturável',
        date: '2026-06-28',
        status: 'finalized',
        totalRevenue: '1000',
        billingStatus: 'pending',
        assignments: [{ status: 'confirmed', validationStatus: 'validated' }],
      },
    ],
    collaborators: [
      { id: 1, status: 'active' },
      { id: 2, status: 'inactive' },
      { id: 3, status: 'active' },
    ],
    budgets: [
      { id: 1, status: 'sent', followUpHistory: JSON.stringify([{ reminderDate: '2026-06-30', text: 'Ligar' }]) },
      { id: 2, status: 'accepted' },
    ],
    actions: [
      { id: 'a1', category: 'Validação de Horas', title: 'Validar horários Cliente', dueDate: '2026-06-30', priority: 'critical', tone: 'danger', to: '/time-validation' },
      { id: 'a2', category: 'Eventos/Serviços', title: 'Enviar lembrete 24h', dueDate: '2026-07-01', priority: 'high', tone: 'warning', to: '/services/2' },
    ],
  }, { today });

  assert.equal(overview.kpis.eventsToday.value, 1);
  assert.equal(overview.kpis.staffPending.value, 1);
  assert.equal(overview.kpis.hoursPending.value, 2);
  assert.equal(overview.kpis.readyToInvoice.value, 1000);
  assert.equal(overview.quickSummary.nextSevenDays, 2);
  assert.equal(overview.quickSummary.activeStaff, 2);
  assert.equal(overview.quickSummary.openBudgets, 1);
  assert.equal(overview.quickSummary.pendingFollowUps, 1);
  assert.equal(overview.todayItems[0].title, 'Restaurante Luz Chakall');
  assert.equal(overview.next48Items[0].title, 'Hotel Altis');
  assert.equal(overview.pendingActions.length, 2);
});

test('keeps today and next 48h lists ordered by service date and time', () => {
  const overview = buildDashboardCommandCenter({
    services: [
      { id: 1, name: 'Tarde', date: '2026-06-30', startTime: '18:00', assignments: [] },
      { id: 2, name: 'Manhã', date: '2026-06-30', startTime: '09:00', assignments: [] },
      { id: 3, name: 'Amanhã', date: '2026-07-01', startTime: '08:00', assignments: [] },
    ],
  }, { today });

  assert.deepEqual(overview.todayItems.map((item) => item.title), ['Manhã', 'Tarde']);
  assert.deepEqual(overview.next48Items.map((item) => item.title), ['Amanhã']);
});

test('uses custom action button labels in timeline items', () => {
  const overview = buildDashboardCommandCenter({
    actions: [
      {
        id: 'staff-reminder-1',
        category: 'Staff',
        title: 'Enviar lembrete 24h ao staff',
        dueDate: '2026-06-30',
        buttonLabel: 'Preparar',
        to: '/services/1',
      },
    ],
  }, { today });

  assert.equal(overview.todayItems[0].actionLabel, 'Preparar');
});

test('counts distinct confirmed collaborators across services today without changing source records', () => {
  const services = [
    { id: 1, date: '2026-06-30', assignments: [
      { collaboratorId: 1, status: 'confirmed' },
      { collaboratorId: '1', status: 'confirmed' },
      { collaborator: { id: 2 }, status: 'confirmed', checkOut: '13:00' },
      { collaboratorId: 3, status: 'pending_confirmation' },
      ...['cancelled', 'withdrawn', 'transferred', 'missed_justified', 'missed_unjustified', 'missed']
        .map((status, i) => ({ collaboratorId: i + 10, status })),
      { status: 'confirmed', id: 99 },
      { collaboratorId: 0, status: 'confirmed' },
      { collaboratorId: -1, status: 'confirmed' },
    ] },
    { id: 2, date: '2026-06-30', assignments: [
      { collaboratorId: 1, status: 'confirmed' },
      { collaboratorId: 4, status: 'confirmed' },
    ] },
    { id: 3, date: '2026-06-30', assignments: [{ collaboratorId: 8, status: 'pending_confirmation' }] },
    { id: 4, date: '2026-06-30', status: 'cancelled', assignments: [{ collaboratorId: 9, status: 'confirmed' }] },
    { id: 5, date: '2026-07-01', assignments: [{ collaboratorId: 5, status: 'confirmed' }] },
    { id: 6, date: '2026-06-29', assignments: [{ collaboratorId: 6, status: 'confirmed' }] },
  ];
  const before = structuredClone(services);
  const result = buildDashboardCommandCenter({ services }, { today });
  assert.deepEqual(result.kpis.staffToday, { value: 3, serviceCount: 2 });
  assert.equal(result.kpis.eventsToday.value, 3);
  assert.deepEqual(services, before);
});

test('counts only the current assignment day of continuous services, including legacy date fields', () => {
  const services = [
    { id: 1, date: '2026-06-01', endDate: '2026-07-10', isContinuous: true, assignments: [
      { collaboratorId: 1, status: 'confirmed', assignmentDate: '2026-06-30' },
      { collaboratorId: 1, status: 'confirmed', assignmentDate: '2026-07-01' },
      { collaboratorId: 2, status: 'confirmed', workDate: '2026-06-30' },
      { collaboratorId: 3, status: 'confirmed', date: '2026-06-30' },
      { collaboratorId: 4, status: 'confirmed', assignmentDate: '2026-06-29' },
      { collaboratorId: 5, status: 'confirmed', assignmentDate: '2026-07-01' },
      { collaboratorId: 6, status: 'confirmed' },
    ] },
    { id: 2, date: '2026-06-01', endDate: '2026-07-10', isContinuous: true,
      cancelledDays: JSON.stringify([{ date: '2026-06-30' }]),
      assignments: [{ collaboratorId: 7, status: 'confirmed', assignmentDate: '2026-06-30' }] },
    { id: 3, date: '2026-06-01', endDate: '2026-07-10', isContinuous: true,
      cancelledDays: ['2026-06-29'],
      assignments: [{ collaboratorId: 8, status: 'confirmed', assignmentDate: '2026-06-30' }] },
  ];
  assert.deepEqual(buildDashboardCommandCenter({ services }, { today }).kpis.staffToday,
    { value: 4, serviceCount: 2 });
  assert.deepEqual(buildDashboardCommandCenter({ services }, { today: new Date('2026-07-01T00:10:00') }).kpis.staffToday,
    { value: 2, serviceCount: 1 });
});

test('shows zero for empty days and removes collaborators when confirmation or day cancellation changes', () => {
  assert.deepEqual(buildDashboardCommandCenter({}, { today }).kpis.staffToday, { value: 0, serviceCount: 0 });
  const service = { id: 1, date: '2026-06-30', assignments: [{ collaboratorId: 1, status: 'confirmed' }] };
  const count = () => buildDashboardCommandCenter({ services: [service] }, { today }).kpis.staffToday;
  assert.deepEqual(count(), { value: 1, serviceCount: 1 });
  service.assignments[0].status = 'transferred';
  assert.deepEqual(count(), { value: 0, serviceCount: 0 });
  service.assignments[0].status = 'confirmed';
  assert.deepEqual(count(), { value: 1, serviceCount: 1 });
  service.cancelledDays = ['2026-06-30'];
  assert.deepEqual(count(), { value: 0, serviceCount: 0 });
});

test('uses the service date across a month boundary, without requiring clock-in or excluding completed shifts', () => {
  const services = [{ date: '2026-06-30', startTime: '22:00', endTime: '02:00', assignments: [
    { collaboratorId: 1, status: 'confirmed', checkIn: '22:00' },
    { collaboratorId: 2, status: 'confirmed', checkIn: null, checkOut: null },
    { collaboratorId: 3, status: 'confirmed', checkIn: '19:00', checkOut: '21:00' },
  ] }];
  assert.deepEqual(buildDashboardCommandCenter({ services }, { today }).kpis.staffToday, { value: 3, serviceCount: 1 });
  assert.deepEqual(buildDashboardCommandCenter({ services }, { today: new Date('2026-07-01T00:10:00') }).kpis.staffToday,
    { value: 0, serviceCount: 0 });
});
