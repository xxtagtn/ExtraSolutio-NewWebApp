import { eventDayKey } from './eventCancelledDays.js';

const SCHEDULE_FIELDS = {
  startTime: { assignment: 'plannedCheckIn', requirement: 'start' },
  endTime: { assignment: 'plannedCheckOut', requirement: 'end' },
};

function hasDayRequirements(requiredRoles, date) {
  let roles = requiredRoles;
  if (typeof roles === 'string') {
    try { roles = JSON.parse(roles); } catch { return false; }
  }
  return Array.isArray(roles) && roles.some((role) => eventDayKey(role?.day || role?.date || role?.workDate) === date);
}

export function eventScheduleDefaultsForDay(event = {}, day = event.date, hasOwnSchedule = false) {
  const date = eventDayKey(day);
  // The event clocks can originate from the first day of a converted budget.
  if (event.isContinuous && date && date !== eventDayKey(event.date)
    && (hasOwnSchedule || hasDayRequirements(event.requiredRoles, date))) return { startTime: '', endTime: '' };
  return { startTime: event.startTime || '', endTime: event.endTime || '' };
}

export function eventScheduleDefaultsForAssignment(assignment = {}, event = {}) {
  return eventScheduleDefaultsForDay(event, assignment.assignmentDate || assignment.day || event.date,
    Boolean(assignment.plannedCheckIn || assignment.plannedCheckOut));
}

export function plannedAssignmentSchedule(assignment = {}, event = {}) {
  const defaults = eventScheduleDefaultsForAssignment(assignment, event);
  return {
    plannedCheckIn: assignment.plannedCheckIn || defaults.startTime,
    plannedCheckOut: assignment.plannedCheckOut || defaults.endTime,
  };
}

export function applyInheritedEventScheduleChange(form = {}, field, value) {
  const mapping = SCHEDULE_FIELDS[field];
  if (!mapping) return form;
  const previous = form[field] || '';

  return {
    ...form,
    [field]: value,
    assignments: (form.assignments || []).map((assignment) => {
      const current = assignment[mapping.assignment] || '';
      return !current || current === previous
        ? { ...assignment, [mapping.assignment]: value }
        : assignment;
    }),
    requiredRoles: (form.requiredRoles || []).map((requirement) => {
      const current = requirement[mapping.requirement] || '';
      return !current || current === previous
        ? { ...requirement, [mapping.requirement]: value }
        : requirement;
    }),
  };
}
