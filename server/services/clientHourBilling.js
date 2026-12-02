import { eventDayKey } from '../../src/utils/eventCancelledDays.js';
import { clientPaymentSummary } from '../../src/utils/clientPayment.js';
import { readClientPaymentRecord } from '../../src/utils/clientPaymentRecord.js';
import { eventRevenueIsLocked, issuedInvoiceForEvent } from '../utils/eventInvoiceProtection.js';
import { checkedEventFinancialTotals } from './eventFinancialChange.js';

export async function updateClientWithHourBilling(db, { id, data, include }) {
  const policyWrite = data.hourBillingMode !== undefined || data.hourBillingEffectiveFrom !== undefined;
  if (!policyWrite) return db.client.update({ where: { id }, data, include });

  try {
    return await db.$transaction(async (tx) => {
      const previous = await tx.client.findUnique({ where: { id } });
      const client = await tx.client.update({ where: { id }, data, include });
      // Re-saving an already configured minute rule also repairs older event snapshots.
      if (client.hourBillingMode !== 'minute' && previous.hourBillingMode !== 'minute') return client;
      const from = client.hourBillingMode === 'minute'
        ? client.hourBillingEffectiveFrom : previous.hourBillingEffectiveFrom;
      const events = await tx.event.findMany({
        where: {
          clientId: id,
          ...(from ? { OR: [
            { date: { gte: from } },
            { isContinuous: true, endDate: { gte: from } },
          ] } : {}),
        },
        orderBy: { id: 'asc' },
        include: { assignments: { include: { collaborator: true } }, invoices: true },
      });
      for (const event of events) {
        const record = readClientPaymentRecord(event.clientPaymentRecord);
        const payment = clientPaymentSummary(event);
        if (event.status === 'cancelled' || event.status === 'paid' || event.billingStatus === 'paid'
          || eventRevenueIsLocked(event) || record?.commercialStatus === 'invoiced'
          || record?.financeArchive?.archivedAt || record?.settledFinancials
          || (event.clientPaymentRecord && !record)
          || (payment.total > 0 && payment.received >= payment.total)
          || await issuedInvoiceForEvent(tx, event.id, event.invoices)) continue;

        const policy = {
          clientHourBillingMode: client.hourBillingMode,
          clientHourBillingEffectiveFrom: client.hourBillingEffectiveFrom,
        };
        let totals;
        try {
          totals = checkedEventFinancialTotals(event, { ...event, ...policy });
        } catch (error) {
          if (error.expose) error.message = `${event.name} (#${event.id}): ${error.message}`;
          throw error;
        }
        // Never synchronize assignments/workflow here: their rounded caches also feed Staff pay.
        const patch = {
          ...policy,
          totalRevenue: totals.totalRevenue,
          taxAmount: totals.taxAmount,
          realHours: totals.realHours,
          billableHours: totals.billableHours,
        };
        if (event.clientHourBillingMode === policy.clientHourBillingMode
          && eventDayKey(event.clientHourBillingEffectiveFrom) === eventDayKey(policy.clientHourBillingEffectiveFrom)
          && ['totalRevenue', 'taxAmount', 'realHours', 'billableHours'].every((key) => Number(event[key]) === patch[key])) continue;
        await tx.event.update({ where: { id: event.id }, data: patch });
      }
      return client;
    }, { isolationLevel: 'Serializable', timeout: 30000 });
  } catch (error) {
    if (error.code === 'P2034') {
      error.message = 'Os dados foram alterados durante o recálculo. Atualiza a página e volta a guardar a regra do cliente.';
      error.statusCode = 409;
      error.expose = true;
    }
    throw error;
  }
}
