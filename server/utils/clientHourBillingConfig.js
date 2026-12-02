function invalid(message) {
  return Object.assign(new Error(message), { statusCode: 422, expose: true });
}

export function normalizeHourBillingMode(value) {
  if (value === undefined) return undefined;
  if (!['rounded', 'minute'].includes(value)) throw invalid('Seleciona uma regra de cálculo de horas válida.');
  return value;
}

export function normalizeHourBillingDate(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const key = String(value).slice(0, 10), date = new Date(`${key}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== key) {
    throw invalid('Indica uma data de início válida para a regra de cálculo de horas.');
  }
  return date;
}

export function clientHourBillingSnapshot(input, client, existing = null) {
  const changedClient = existing && Number(existing.clientId || 0) !== Number(input.clientId ?? existing.clientId ?? 0);
  const source = !existing || changedClient ? {
    clientHourBillingMode: client?.hourBillingMode || 'rounded',
    clientHourBillingEffectiveFrom: client?.hourBillingEffectiveFrom || null,
  } : existing;
  return {
    clientHourBillingMode: input.clientHourBillingMode ?? source.clientHourBillingMode ?? 'rounded',
    clientHourBillingEffectiveFrom: input.clientHourBillingEffectiveFrom !== undefined
      ? input.clientHourBillingEffectiveFrom : source.clientHourBillingEffectiveFrom ?? null,
  };
}
