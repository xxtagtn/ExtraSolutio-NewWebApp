import { activeEventAssignments, eventDayKey } from './eventCancelledDays.js';
import { billableEventAssignments } from './eventFinancialRules.js';
import { durationHours } from './formatters.js';
import { clientChargeHours, clientRealHours, decimalValue, roundedBillableHours } from './serviceFinance.js';
import { eventScheduleDefaultsForAssignment } from './eventScheduleInheritance.js';

export const CLIENT_HOUR_BILLING_OPTIONS = [
  { value: 'rounded', label: 'Arredondamento atual · 30 minutos' },
  { value: 'minute', label: 'Ao minuto' },
];

export function clientHourBillingMode(event = {}, assignment = {}) {
  if (event.clientHourBillingMode !== 'minute') return 'rounded';
  const from = eventDayKey(event.clientHourBillingEffectiveFrom);
  const day = eventDayKey(assignment.assignmentDate || assignment.day || event.date);
  return !from || day && day >= from ? 'minute' : 'rounded';
}

function clockMinutes(value) {
  const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

const complete = (start, end) => clockMinutes(start) !== null && clockMinutes(end) !== null;

export function clientBillingClockHours(start, end, event = {}, assignment = {}) {
  if (clientHourBillingMode(event, assignment) !== 'minute') return roundedBillableHours(start, end);
  const first = clockMinutes(start), last = clockMinutes(end);
  if (first === null || last === null) return 0;
  // Keep integer minutes until rate multiplication, without rounding decimal hours.
  return (last - first + (last < first ? 1440 : 0)) / 60;
}

export function clientBillingRealHours(assignment = {}, event = {}) {
  // Persisted hour caches are shared with Staff. Read clocks for client policy; never rewrite those caches here.
  if (clientHourBillingMode(event, assignment) !== 'minute') return clientRealHours(assignment);
  if (complete(assignment.validatedCheckIn, assignment.validatedCheckOut)) {
    return clientBillingClockHours(assignment.validatedCheckIn, assignment.validatedCheckOut, event, assignment);
  }
  if (complete(assignment.clientCheckIn, assignment.clientCheckOut)) {
    return clientBillingClockHours(assignment.clientCheckIn, assignment.clientCheckOut, event, assignment);
  }
  if (complete(assignment.checkIn, assignment.checkOut)) {
    return clientBillingClockHours(assignment.checkIn, assignment.checkOut, event, assignment);
  }
  const explicit = decimalValue(assignment.clientRealHours) || 0;
  return Math.round(explicit * 60) / 60;
}

export function clientBillingChargeHours(assignment = {}, event = {}) {
  const defaults = eventScheduleDefaultsForAssignment(assignment, event);
  if (clientHourBillingMode(event, assignment) !== 'minute') {
    return clientChargeHours(assignment, defaults.startTime, defaults.endTime, event.minimumHoursSnapshot);
  }
  const minimum = Math.max(0, decimalValue(event.minimumHoursSnapshot) || 0);
  for (const [start, end] of [
    [assignment.validatedCheckIn, assignment.validatedCheckOut],
    [assignment.clientCheckIn, assignment.clientCheckOut],
    [assignment.checkIn, assignment.checkOut],
  ]) {
    if (complete(start, end)) return Math.max(clientBillingClockHours(start, end, event, assignment), minimum);
  }
  const explicit = decimalValue(assignment.clientBillableHours) || 0;
  if (explicit > 0) return Math.max(Math.round(explicit * 60) / 60, minimum);
  for (const [start, end] of [[assignment.plannedCheckIn, assignment.plannedCheckOut], [defaults.startTime, defaults.endTime]]) {
    if (complete(start, end)) return Math.max(clientBillingClockHours(start, end, event, assignment), minimum);
  }
  const worked = decimalValue(assignment.hoursWorked) || 0;
  return worked > 0 ? Math.max(Math.round(worked * 60) / 60, minimum) : 0;
}

export function clientBillingDuration(hours, event = {}) {
  if (event?.clientHourBillingMode !== 'minute') return durationHours(hours);
  const minutes = Math.max(0, Math.round(Number(hours || 0) * 60));
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
}

export function clientHourBillingLabel(event = {}, assignment) {
  return clientHourBillingMode(event, assignment) === 'minute' ? 'Ao minuto' : 'Arredondamento atual · 30 minutos';
}

export function clientHourBillingSummaryLabel(events = []) {
  const modes = new Set(events.flatMap((event) => {
    const assignments = billableEventAssignments(activeEventAssignments(event, event.assignments || []));
    return (assignments.length ? assignments : [{}]).map((assignment) => clientHourBillingMode(event, assignment));
  }));
  return modes.size > 1 ? 'Regras mistas' : modes.has('minute') ? 'Ao minuto' : '';
}
