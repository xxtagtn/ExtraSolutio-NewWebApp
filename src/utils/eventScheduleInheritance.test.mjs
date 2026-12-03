import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyInheritedEventScheduleChange } from './eventScheduleInheritance.js';

test('updates inherited assignment and role times with the event schedule', () => {
  const next = applyInheritedEventScheduleChange({
    startTime: '12:00',
    assignments: [{ plannedCheckIn: '12:00' }, { plannedCheckIn: '' }],
    requiredRoles: [{ role: 'Emp.Mesa', start: '12:00' }],
  }, 'startTime', '13:00');

  assert.deepEqual(next.assignments.map((item) => item.plannedCheckIn), ['13:00', '13:00']);
  assert.equal(next.requiredRoles[0].start, '13:00');
});

test('preserves assignment and role times that were manually overridden', () => {
  const next = applyInheritedEventScheduleChange({
    endTime: '18:00',
    assignments: [{ plannedCheckOut: '17:30' }],
    requiredRoles: [{ role: 'Barman', end: '19:00' }],
  }, 'endTime', '20:00');

  assert.equal(next.assignments[0].plannedCheckOut, '17:30');
  assert.equal(next.requiredRoles[0].end, '19:00');
});

test('clearing the event schedule removes inherited forecasts but preserves manual forecasts and recorded punches', () => {
  const form = { startTime: '11:00', endTime: '16:00', assignments: [
    { plannedCheckIn: '11:00', plannedCheckOut: '16:00', checkIn: '11:05', checkOut: '16:02' },
    { plannedCheckIn: '12:00', plannedCheckOut: '17:00', clientCheckIn: '12:05', validatedCheckOut: '17:03' },
    { plannedCheckIn: '', plannedCheckOut: '' },
  ], requiredRoles: [{ role: 'Emp.Mesa', start: '11:00', end: '16:00' }, { role: 'Barman', start: '12:00', end: '17:00' }] };
  const next = applyInheritedEventScheduleChange(applyInheritedEventScheduleChange(form, 'startTime', ''), 'endTime', '');
  assert.equal(next.startTime, ''); assert.equal(next.endTime, '');
  assert.deepEqual(next.assignments[0], { plannedCheckIn: '', plannedCheckOut: '', checkIn: '11:05', checkOut: '16:02' });
  assert.deepEqual(next.assignments[1], form.assignments[1]);
  assert.deepEqual(next.requiredRoles.map(({ start, end }) => [start, end]), [['', ''], ['12:00', '17:00']]);
  assert.equal(form.startTime, '11:00');
});
