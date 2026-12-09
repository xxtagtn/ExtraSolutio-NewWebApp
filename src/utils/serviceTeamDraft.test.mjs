import test from 'node:test';
import assert from 'node:assert/strict';
import { createServiceTeamDraft, refreshServiceTeamDraft, teamDraftKey } from './serviceTeamDraft.js';
import { groupAssignmentsByRole } from './serviceDetail.js';
import { buildServiceTeamSavePlan } from './serviceTeamSavePlan.js';

const service = (patch = {}) => ({ id: 10, date: '2026-10-20', startTime: '10:00', endTime: '18:00',
  requiredRoles: [{ role: 'Emp.Mesa', qty: 32, agreedRate: 12 }], assignments: [], ...patch });
const allocate = (draft, count) => ({ ...draft, rows: draft.rows.map((row, index) => index < count ? {
  ...row, collaboratorId: String(index + 1), status: 'confirmed', clientSynced: true, hourlyRate: 8,
} : row) });

test('32-row draft retains every allocation, confirmation and sync through metadata refreshes', () => {
  const source = service(), initial = createServiceTeamDraft(source);
  for (const count of [2, 3, 4, 32]) {
    const current = allocate(initial, count), before = structuredClone(current);
    const refreshed = refreshServiceTeamDraft(current, { ...source, updatedAt: '2026-10-20T12:00:00Z', clientFinance: { calculatedAt: 'new' } });
    assert.equal(refreshed, current);
    assert.equal(refreshed.rows.filter(row => row.clientSynced && row.status === 'confirmed').length, count);
    assert.equal(refreshed.rows.length, 32);
    assert.deepEqual(current, before);
  }
});

test('clean drafts ignore unrelated API data without rebuilding keys or hiding a picker', () => {
  const source = service(), current = createServiceTeamDraft(source);
  assert.equal(refreshServiceTeamDraft(current, { ...source, paidAmount: 50, clientFinance: { calculatedAt: 'new' } }), current);
});

test('new team data is adopted when clean but never replaces unsaved local work', () => {
  const source = service(), current = createServiceTeamDraft(source);
  const changed = { ...source, assignments: [{ id: 99, collaboratorId: 99, role: 'Emp.Mesa', status: 'confirmed' }] };
  assert.ok(refreshServiceTeamDraft(current, changed).rows.some(row => row.id === 99));
  const dirty = allocate(current, 3);
  assert.equal(refreshServiceTeamDraft(dirty, changed), dirty);
});

test('switching to a different service creates its own rows, not another event draft', () => {
  const dirty = allocate(createServiceTeamDraft(service()), 4);
  const next = refreshServiceTeamDraft(dirty, service({ id: 11, requiredRoles: [{ role: 'Bar', qty: 1 }] }));
  assert.equal(next.serviceId, 11); assert.equal(next.rows.length, 1);
  assert.equal(next.rows[0].collaboratorId, '');
  assert.equal(refreshServiceTeamDraft(next, null), next);
});

test('saved rows accept persisted IDs and a new baseline without duplicate new assignments', () => {
  const source = service(), dirty = allocate(createServiceTeamDraft(source), 2);
  const saved = createServiceTeamDraft({ ...source, assignments: dirty.rows.slice(0, 2).map((row, index) => ({ ...row, id: 100 + index })) });
  assert.equal(saved.savedKey, teamDraftKey(saved));
  assert.deepEqual(saved.rows.filter(row => row.collaboratorId).map(row => row.id), [100, 101]);
  assert.equal(saved.rows.length, 32);
});

test('role edits, unassigned rows, driver and advances are part of the draft guard', () => {
  const source = service(), initial = createServiceTeamDraft(source);
  for (const current of [
    { ...initial, roles: initial.roles.map(role => ({ ...role, qty: 33 })) },
    { ...initial, rows: initial.rows.slice(1) },
    { ...initial, rows: initial.rows.map((row, index) => index ? row : { ...row, plannedCheckIn: '09:00' }) },
    { ...allocate(initial, 1), rows: allocate(initial, 1).rows.map((row, index) => index ? row : { ...row, isDriver: true, advancePayments: [{ amount: 50 }] }) },
  ]) {
    assert.notEqual(teamDraftKey(current), initial.savedKey);
    assert.equal(refreshServiceTeamDraft(current, { ...source, startTime: '12:00' }), current);
  }
});

test('continuous days keep local edits for every day during a refresh', () => {
  const source = service({ isContinuous: true, endDate: '2026-10-21' });
  const initial = createServiceTeamDraft(source), dirty = allocate(initial, 33);
  assert.equal(dirty.rows.length, 64);
  assert.equal(refreshServiceTeamDraft(dirty, { ...source, clientFinance: { calculatedAt: 'new' } }), dirty);
  assert.equal(dirty.rows.filter(row => row.collaboratorId && row.assignmentDate === '2026-10-21').length, 1);
});

test('opening and saving a team orders displayed Portuguese names, with empty slots last and no persistence changes', () => {
  const assignments = [
    { id: 1, collaboratorId: 1, collaborator: { name: 'Zulmira' } },
    { id: 2, collaboratorId: 2, collaborator: { name: 'Nome completo', shortName: 'Álvaro' } },
    { id: 3, collaboratorId: 3, collaborator: { name: 'Ana' } },
    { id: 4, collaboratorId: 4, collaborator: { name: 'bruno' } },
  ].map(row => ({ ...row, role: 'Emp.Mesa', hourlyRate: 8, plannedCheckIn: '10:00', plannedCheckOut: '18:00',
    status: 'confirmed', clientSynced: true, isDriver: row.id === 1,
    checkIn: '10:03', checkOut: '18:07', validationStatus: 'validated', paymentStatus: 'paid',
    totalPay: 64, advancePayments: [{ id: row.id, amount: 10 }] }));
  const source = service({ requiredRoles: [{ role: 'Emp.Mesa', qty: 6, agreedRate: 12 }], assignments });
  const before = structuredClone(source), draft = createServiceTeamDraft(source);
  assert.deepEqual(draft.rows.map(row => row.id || ''), [2, 3, 4, 1, '', '']);
  assert.equal(draft.savedKey, teamDraftKey(draft));
  assert.equal(buildServiceTeamSavePlan(source, draft.rows, draft.roles).changed, false, 'sorting alone must not trigger API updates');
  for (const original of assignments) {
    const row = draft.rows.find(row => row.id === original.id);
    for (const field of ['checkIn', 'checkOut', 'validationStatus', 'paymentStatus', 'totalPay', 'clientSynced', 'isDriver', 'advancePayments']) {
      assert.deepEqual(row[field], original[field]);
    }
  }
  assert.deepEqual(source, before);
});

test('sorting stays inside displayed day/function groups and unsaved edits keep their positions', () => {
  const source = service({ isContinuous: true, endDate: '2026-10-21', requiredRoles: [
    { role: 'Bar', qty: 2, day: '2026-10-20', order: 0 },
    { role: 'Emp.Mesa', qty: 2, day: '2026-10-20', order: 1 },
    { role: 'Emp.Mesa', qty: 2, day: '2026-10-21', order: 0 },
  ], assignments: [
    { id: 1, collaboratorId: 1, collaborator: { name: 'Zita' }, role: 'Bar', assignmentDate: '2026-10-20' },
    { id: 2, collaboratorId: 2, collaborator: { name: 'Ana' }, role: 'Bar', assignmentDate: '2026-10-20' },
    { id: 3, collaboratorId: 3, collaborator: { name: 'Zulmira' }, role: 'Emp.Mesa', assignmentDate: '2026-10-20' },
    { id: 4, collaboratorId: 4, collaborator: { name: 'Bruno' }, role: 'Emp.Mesa', assignmentDate: '2026-10-20' },
    { id: 5, collaboratorId: 5, collaborator: { name: 'Zeca' }, role: 'Emp.Mesa', assignmentDate: '2026-10-21' },
    { id: 6, collaboratorId: 6, collaborator: { name: 'Álvaro' }, role: 'Emp.Mesa', assignmentDate: '2026-10-21' },
  ] });
  const saved = createServiceTeamDraft(source);
  const groups = groupAssignmentsByRole(saved.rows, { ...source, requiredRoles: saved.roles }, '2026-10-20');
  assert.deepEqual(groups.map(group => group.role), ['Bar', 'Emp.Mesa']);
  assert.deepEqual(groups.map(group => group.rows.map(row => row.id)), [[2, 1], [4, 3]]);
  assert.deepEqual(groupAssignmentsByRole(saved.rows, source, '2026-10-21')[0].rows.map(row => row.id), [6, 5]);
  const dirty = { ...saved, rows: saved.rows.map(row => row.id === 1 ? { ...row, collaborator: { name: 'Aida' }, hourlyRate: 9 } : row) };
  assert.equal(refreshServiceTeamDraft(dirty, { ...source, startTime: '11:00' }), dirty);
  assert.deepEqual(dirty.rows.map(row => row.id), saved.rows.map(row => row.id), 'typing must not reorder the active editor');
});
