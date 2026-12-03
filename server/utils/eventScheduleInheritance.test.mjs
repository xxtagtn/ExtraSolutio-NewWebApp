import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inheritedAssignmentScheduleChanges } from './eventScheduleInheritance.js';
import { normalizeEvent } from '../routes/crud.js';

test('returns only event schedule fields that actually changed', () => {
  assert.deepEqual(inheritedAssignmentScheduleChanges({
    startTime: '12:00',
    endTime: '18:00',
  }, {
    startTime: '13:00',
    endTime: '18:00',
  }), [{ field: 'plannedCheckIn', previous: '12:00', next: '13:00' }]);
});

test('an empty event schedule reaches the inherited-assignment update as an explicit deletion', () => {
  assert.deepEqual(inheritedAssignmentScheduleChanges({ startTime: '11:00', endTime: '16:00' },
    normalizeEvent({ startTime: '', endTime: '' })), [
    { field: 'plannedCheckIn', previous: '11:00', next: null },
    { field: 'plannedCheckOut', previous: '16:00', next: null },
  ]);
  assert.deepEqual(inheritedAssignmentScheduleChanges({ startTime: '11:00' }, normalizeEvent({ name: 'Rename only' })), []);
});
