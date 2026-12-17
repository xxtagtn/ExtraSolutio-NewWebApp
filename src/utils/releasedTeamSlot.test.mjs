import test from 'node:test';
import assert from 'node:assert/strict';
import { canReleaseTeamSlot, releasedTeamSlot } from './releasedTeamSlot.js';
import { serviceTeamCoverage } from './serviceTeamCoverage.js';
import { buildEditableTeamRows, removeEditableTeamRow, normalizeDailyRoleRequirements } from './serviceDetail.js';

const marker = { version: 1, releasedAt: '2026-12-17T12:00:00Z', requirement: { role: 'Emp.Mesa', qty: 4, day: '2026-12-17' } };
test('only cancelled, withdrawn and the two missed variants can use valid released slot metadata', () => {
  for (const status of ['cancelled', 'withdrawn', 'missed_justified', 'missed_unjustified']) {
    assert.equal(canReleaseTeamSlot({ status }), true);
    assert.deepEqual(releasedTeamSlot({ status, slotRelease: JSON.stringify(marker) }), marker);
    assert.deepEqual(releasedTeamSlot({ status, slotRelease: marker }), marker);
    for (const slotRelease of [null, '{}', 'invalid', { ...marker, version: 2 }, { ...marker, releasedAt: 'invalid' }]) {
      assert.equal(releasedTeamSlot({ status, slotRelease }), null);
    }
  }
  for (const status of ['confirmed', 'pending_confirmation', 'transferred', 'unknown', undefined]) {
    assert.equal(canReleaseTeamSlot({ status }), false);
    assert.equal(releasedTeamSlot({ status, slotRelease: marker }), null);
  }
});

for (const status of ['withdrawn', 'missed_justified', 'missed_unjustified']) {
  test(`${status}: screenshot team keeps history without reintroducing a released place or a draft vacancy`, () => {
    const event = { date: '2026-12-17', endDate: '2026-12-17', isContinuous: true,
      requiredRoles: [{ role: 'Emp.Mesa', qty: 3, day: '2026-12-17' }],
      assignments: Array.from({ length: 4 }, (_, i) => ({ id: i + 1, collaboratorId: i + 1, role: 'Emp.Mesa',
        assignmentDate: '2026-12-17', status: i === 3 ? status : 'confirmed', ...(i === 3 ? { slotRelease: marker } : {}) })),
    };
    const before = structuredClone(event);
    assert.equal(serviceTeamCoverage(event).required, 3);
    assert.equal(serviceTeamCoverage(event).covered, 3);
    assert.equal(serviceTeamCoverage(event).missing, 0);
    const rows = buildEditableTeamRows(event), historical = rows.find((row) => row.id === 4);
    assert.equal(rows.length, 4);
    const roles = normalizeDailyRoleRequirements(event);
    assert.deepEqual(removeEditableTeamRow(rows, roles, event, historical.rowKey).requirements, roles);
    assert.deepEqual(event, before);
    const increased = { ...event, requiredRoles: [{ ...event.requiredRoles[0], qty: 4 }] };
    assert.equal(buildEditableTeamRows(increased).filter((row) => !row.collaboratorId).length, 1);
    assert.equal(serviceTeamCoverage(increased).missing, 1, 'Separate genuinely empty places remain visible');
  });
}
