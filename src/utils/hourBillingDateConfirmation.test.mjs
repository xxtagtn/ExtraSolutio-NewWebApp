import test from 'node:test';
import assert from 'node:assert/strict';
import { hourBillingChangeNeedsConfirmation } from './hourBillingDateConfirmation.js';

test('every method change requires confirmation even when its effective date stays the same', () => {
  for (const mode of ['minute', 'rounded']) {
    const previous = { mode, effectiveFrom: '2026-10-01' };
    assert.equal(hourBillingChangeNeedsConfirmation(previous, { ...previous, mode: mode === 'minute' ? 'rounded' : 'minute' }), true);
    assert.equal(hourBillingChangeNeedsConfirmation(previous, { ...previous }), false);
  }
});

test('both earlier and later effective dates require confirmation in either calculation method', () => {
  for (const mode of ['minute', 'rounded']) {
    const previous = { mode, effectiveFrom: '2026-12-01' };
    for (const effectiveFrom of ['2026-11-01', '2027-01-01', '', null]) {
      assert.equal(hourBillingChangeNeedsConfirmation(previous, { mode, effectiveFrom }), true);
    }
    assert.equal(hourBillingChangeNeedsConfirmation({ mode, effectiveFrom: null }, previous), true);
  }
});

test('same-day persisted timestamps and empty legacy defaults do not trigger unrelated confirmations', () => {
  assert.equal(hourBillingChangeNeedsConfirmation({ mode: 'minute', effectiveFrom: new Date('2026-12-01') },
    { mode: 'minute', effectiveFrom: '2026-12-01' }), false);
  assert.equal(hourBillingChangeNeedsConfirmation({ effectiveFrom: null }, { mode: 'rounded', effectiveFrom: '' }), false);
  assert.equal(hourBillingChangeNeedsConfirmation(null, { mode: 'minute', effectiveFrom: '2026-11-01' }), false);
});
