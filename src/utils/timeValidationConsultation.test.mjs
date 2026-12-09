import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consultationRowsForStage, consultationRowStatus, groupConsultationEvents, plannedEntryComparison } from './timeValidationConsultation.js';
import { groupValidationRowsByDay } from './timeValidationFilters.js';

test('consultation compares exact entry clocks without rounding or changing validation rules', () => {
  for (const [planned, actual, minutes, label, tone] of [
    ['12:00', '09:30', -150, 'Entrou 2h30 antes', 'warning'],
    ['12:00', '10:00', -120, 'Entrou 2h00 antes', 'warning'],
    ['17:00', '17:02', 2, 'Entrou 2 min depois', 'neutral'],
    ['12:00', '17:02', 302, 'Entrou 5h02 depois', 'warning'],
    ['12:00', '11:58', -2, 'Entrou 2 min antes', 'neutral'],
    ['23:55', '00:05', 10, 'Entrou 10 min depois', 'neutral'],
    ['00:05', '23:55', -10, 'Entrou 10 min antes', 'neutral'],
    ['00:00', '00:00', 0, 'Sem diferença', 'neutral'],
    ['', '12:00', null, 'Sem entrada prevista', 'neutral'],
    ['12:00', '', null, 'Sem picagem de entrada', 'neutral'],
    ['25:00', '12:00', null, 'Sem entrada prevista', 'neutral'],
  ]) assert.deepEqual(plannedEntryComparison(planned, actual), { minutes, label, tone });
});

test('all-state consultation includes ready rows in open services and never changes their workflow status', () => {
  const rows = ['staff_pending', 'client_pending', 'ready', 'finalized'].map((workflowStage) => ({ workflowStage }));
  const before = structuredClone(rows);
  assert.equal(consultationRowsForStage(rows), rows);
  assert.deepEqual(consultationRowsForStage(rows, 'client_pending'), [rows[1], rows[2]]);
  assert.deepEqual(consultationRowsForStage(rows, 'finalized'), [rows[3]]);
  assert.deepEqual(rows.map((row) => consultationRowStatus(row).label), ['Por preencher Staff', 'Aguardar Cliente', 'Horas validadas', 'Finalizado']);
  assert.deepEqual(rows, before);
});

test('interleaved dates create unique stable groups instead of duplicate React day keys', () => {
  const rows = [
    { id: 1, workDateKey: '2026-12-01', collaboratorName: 'Ana', event: { id: 1 } },
    { id: 2, workDateKey: '2026-12-03', collaboratorName: 'Ana', event: { id: 1 } },
    { id: 3, workDateKey: '2026-12-01', collaboratorName: 'Diego', event: { id: 2 } },
    { id: 4, workDateKey: '2026-12-03', collaboratorName: 'Diego', event: { id: 2 } },
  ];
  const before = structuredClone(rows);
  const groups = groupValidationRowsByDay(rows);
  assert.deepEqual(groups.map((group) => group.key), ['2026-12-01', '2026-12-03']);
  assert.deepEqual(groups.map((group) => group.rows.map((row) => row.id)), [[1, 3], [2, 4]]);
  assert.deepEqual(groupConsultationEvents([rows[1], rows[3], rows[0], rows[2]]).map((group) => group.rows.map((row) => row.id)), [[1, 2], [3, 4]]);
  assert.deepEqual(rows, before);
});
