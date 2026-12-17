import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFinanceTablePageSize, readFinanceTablePageSize, saveFinanceTablePageSize } from './financeTablePageSize.js';

function memoryStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('finance table preferences survive reload and remain independent by user and area', () => {
  const storage = memoryStorage();
  assert.equal(readFinanceTablePageSize(1, 'clients', storage), 10);
  for (const size of [10, 25, 50, 100]) {
    assert.equal(saveFinanceTablePageSize(1, 'clients', size, storage), size);
    assert.equal(readFinanceTablePageSize(1, 'clients', storage), size);
    assert.equal(readFinanceTablePageSize(1, 'archive', storage), 10);
    assert.equal(readFinanceTablePageSize(2, 'clients', storage), 10);
  }
  saveFinanceTablePageSize(1, 'archive', 25, storage);
  assert.equal(readFinanceTablePageSize(1, 'clients', storage), 100);
  assert.equal(readFinanceTablePageSize(1, 'archive', storage), 25);
});

test('finance pagination tolerates invalid or unavailable preferences', () => {
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  for (const value of [null, '', -1, 0, 20, 'all', 'bad', 1000]) assert.equal(normalizeFinanceTablePageSize(value), 10);
  assert.equal(normalizeFinanceTablePageSize('25'), 25);
  assert.equal(readFinanceTablePageSize(1, 'archive', blocked), 10);
  assert.equal(saveFinanceTablePageSize(1, 'archive', 50, blocked), 50);
  for (const id of [null, 0, -1, 'bad']) {
    assert.equal(readFinanceTablePageSize(id, 'clients', blocked), 10);
    assert.equal(saveFinanceTablePageSize(id, 'clients', 100, blocked), 100);
  }
  assert.equal(readFinanceTablePageSize(1, 'unknown', blocked), 10);
});
