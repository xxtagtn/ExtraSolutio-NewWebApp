const PAGE_SIZES = [10, 25, 50, 100];

function storageKey(userId, scope) {
  const id = Number(userId);
  return Number.isSafeInteger(id) && id > 0 && ['clients', 'archive'].includes(scope)
    ? `extrasolutio.finance.${scope}.pageSize:${id}` : null;
}

export function normalizeFinanceTablePageSize(value) {
  return PAGE_SIZES.includes(Number(value)) ? Number(value) : 10;
}

export function readFinanceTablePageSize(userId, scope, storage) {
  const key = storageKey(userId, scope);
  if (!key) return 10;
  try {
    return normalizeFinanceTablePageSize((storage || globalThis.localStorage).getItem(key));
  } catch {
    return 10;
  }
}

export function saveFinanceTablePageSize(userId, scope, value, storage) {
  const size = normalizeFinanceTablePageSize(value);
  const key = storageKey(userId, scope);
  if (key) {
    try {
      (storage || globalThis.localStorage).setItem(key, String(size));
    } catch {
      // Browser preferences must not block financial consultation.
    }
  }
  return size;
}
