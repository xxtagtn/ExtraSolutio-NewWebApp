import test from 'node:test';
import assert from 'node:assert/strict';
import { isTeamHistoryRow, presentTeamGroups, teamHistorySummary } from './serviceTeamPresentation.js';
import { serviceTeamCoverage } from './serviceTeamCoverage.js';
import { calculateEventTotals } from '../../server/utils/eventTotals.js';
import { buildServiceTeamSavePlan } from './serviceTeamSavePlan.js';
import { buildEditableTeamRows, normalizeDailyRoleRequirements } from './serviceDetail.js';

const statuses = ['confirmed', 'pending_confirmation', 'cancelled', 'withdrawn', 'missed_justified', 'missed_unjustified', 'transferred'];
const rows = statuses.map((status, i) => ({ id: i + 1, rowKey: `row-${i + 1}`, collaboratorId: i + 1,
  collaborator: { id: i + 1, name: i === 4 ? 'Sílvia Oliveira' : `Pessoa ${i + 1}`, nif: `30000000${i + 1}` },
  status, role: 'Emp.Mesa', assignmentDate: '2026-12-17', hourlyRate: 8, plannedCheckIn: '11:00', plannedCheckOut: '16:00' }));
const groups = [{ role: 'Emp.Mesa', rows }];

test('default presentation keeps the current team and a collapsed complete historical group without mutating rows', () => {
  const before = structuredClone(groups);
  const [view] = presentTeamGroups(groups);
  assert.deepEqual(view.currentRows.map((row) => row.status), statuses.slice(0, 2));
  assert.equal(view.historyRows.length, 5);
  assert.equal(view.historyOpen, false);
  assert.equal(view.visibleCount, 2);
  assert.equal(view.currentTotal, 2);
  assert.equal(view.historyTotal, 5);
  assert.equal(view.historySummary, '2 faltas · 1 desmarcação · 1 cancelamento · 1 transferência');
  assert.deepEqual(groups, before);
});

test('all and specific state filters include both absence variants and automatically expand history', () => {
  const [all] = presentTeamGroups(groups, { status: 'all' });
  assert.equal(all.visibleCount, 7); assert.equal(all.historyOpen, true);
  for (const status of ['confirmed', 'pending_confirmation', 'cancelled', 'withdrawn', 'missed', 'transferred']) {
    const [view] = presentTeamGroups(groups, { status });
    assert.equal(view.visibleCount, status === 'missed' ? 2 : 1);
    assert.equal(view.historyOpen, true);
    if (status === 'missed') assert.deepEqual(view.historyRows.map((row) => row.status), ['missed_justified', 'missed_unjustified']);
  }
});

test('name and NIF search find historical placements even in current mode and normalize accents', () => {
  for (const search of ['silvia', 'SÍLVIA', '300000005']) {
    const [view] = presentTeamGroups(groups, { search });
    assert.equal(view.currentRows.length, 0); assert.equal(view.historyRows[0].collaborator.name, 'Sílvia Oliveira');
    assert.equal(view.historyOpen, true); assert.equal(view.visibleCount, 1);
  }
  assert.deepEqual(presentTeamGroups(groups, { search: 'no match' }), []);
  assert.deepEqual(presentTeamGroups(groups, { search: 'silvia', status: 'confirmed' }), []);
  const [changed] = presentTeamGroups(groups, { search: 'Nome novo', collaborators: [{ id: 5, name: 'Nome novo' }] });
  assert.equal(changed.historyRows[0].id, 5);
});

test('empty places and legacy assigned rows stay editable in the current team', () => {
  const drafts = [{ role: 'Bar', rows: [{ rowKey: 'draft', isDraft: true }, { rowKey: 'assigned', status: 'assigned' }] }];
  assert.equal(presentTeamGroups(drafts)[0].currentRows.length, 2);
  assert.equal(presentTeamGroups(drafts, { status: 'pending_confirmation' })[0].currentRows.length, 2);
  assert.deepEqual(presentTeamGroups(drafts, { search: 'Maria' }), []);
});

test('status changes keep the same section while its reason modal is open, then move the row after closing', () => {
  const changed = [{ role: 'Emp.Mesa', rows: [{ ...rows[0], status: 'withdrawn' }] }];
  const [editing] = presentTeamGroups(changed, { editing: { rowKey: rows[0].rowKey, history: false } });
  assert.equal(editing.currentRows.length, 1); assert.equal(editing.historyRows.length, 0);
  const [closed] = presentTeamGroups(changed);
  assert.equal(closed.currentRows.length, 0); assert.equal(closed.historyRows.length, 1);
});

test('history-only functions remain accessible and summaries do not invent empty labels', () => {
  assert.equal(presentTeamGroups([{ role: 'Bar', rows: rows.slice(2) }])[0].currentTotal, 0);
  assert.equal(teamHistorySummary([]), '');
  assert.equal(isTeamHistoryRow({ status: 'missed_justified' }), true);
  assert.equal(isTeamHistoryRow({ status: 'assigned' }), false);
});

test('filters and partitions cannot change save plans, team coverage, forecasts or staff amounts', () => {
  const event = { id: 1, date: '2026-12-17', startTime: '11:00', endTime: '16:00', requiredRoles: [{ role: 'Emp.Mesa', qty: 7, agreedRate: 12 }], assignments: rows };
  const before = structuredClone(event);
  const editable = buildEditableTeamRows(event), requirements = normalizeDailyRoleRequirements(event);
  const save = buildServiceTeamSavePlan(event, editable, requirements);
  const coverage = serviceTeamCoverage(event), totals = calculateEventTotals(event);
  for (const status of ['current', 'all', 'missed', 'transferred']) presentTeamGroups([{ role: 'Emp.Mesa', rows: editable }], { status, search: 'silvia' });
  assert.deepEqual(buildServiceTeamSavePlan(event, editable, requirements), save);
  assert.deepEqual(serviceTeamCoverage(event), coverage);
  assert.deepEqual(calculateEventTotals(event), totals);
  assert.deepEqual(event, before);
});
