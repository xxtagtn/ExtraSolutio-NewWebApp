import { eventDayKey } from './eventCancelledDays.js';

export function hourBillingChangeNeedsConfirmation(previous, next) {
  if (!previous) return false;
  return (previous.mode || 'rounded') !== (next.mode || 'rounded')
    || eventDayKey(previous.effectiveFrom) !== eventDayKey(next.effectiveFrom);
}
