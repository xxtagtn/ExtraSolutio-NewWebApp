import {
  activeEventAssignments,
  activeEventDayKeys,
  activeEventRequiredRoles,
  assignmentEventDay,
  eventDayKey,
} from './eventCancelledDays.js';
import { releasedTeamSlot } from './releasedTeamSlot.js';
import { eventRoleKey, isBillableEventAssignment } from './eventFinancialRules.js';
import { isInactiveAssignmentStatus } from '../../shared/assignmentStatus.js';

// Excluded rows retain their historical place, not a replacement vacancy.
// Derive the active plan without rewriting the original quantities or rates.
function roleRequirementsExcluding(event, roles, assignments, isExcluded) {
  const requirements = activeEventRequiredRoles(event, roles);
  // Released places have already been removed from the persisted requirements.
  const activeAssignments = activeEventAssignments(event, assignments).filter((row) => !releasedTeamSlot(row));
  const excluded = activeAssignments
    .filter((row) => (row.collaboratorId || row.collaborator?.id) && isExcluded(row));
  if (!excluded.length) return requirements;
  const days = activeEventDayKeys(event);
  const expanded = requirements.flatMap((item) => {
    const day = eventDayKey(item.day || item.date || item.workDate);
    return event.isContinuous ? (day ? [item] : days.map((date) => ({ ...item, day: date }))) : [item];
  });
  const keyFor = (role, day) => `${event.isContinuous ? day : ''}|${eventRoleKey(role)}`;
  const keyForAssignment = (assignment) => {
    const day = assignmentEventDay(assignment, event);
    const dayRoles = expanded.filter((item) => !event.isContinuous || eventDayKey(item.day || item.date || item.workDate) === day);
    let role = dayRoles.find((item) => eventRoleKey(item.role) === eventRoleKey(assignment.role))?.role;
    if (!role && dayRoles.length === 1) role = dayRoles[0].role;
    return role ? keyFor(role, day) : '';
  };
  const removed = new Map();
  for (const assignment of excluded) {
    const key = keyForAssignment(assignment);
    if (!key) continue;
    removed.set(key, (removed.get(key) || 0) + 1);
  }
  const activeByRole = new Map();
  for (const assignment of activeAssignments) {
    if (!(assignment.collaboratorId || assignment.collaborator?.id) || isExcluded(assignment)) continue;
    const key = keyForAssignment(assignment);
    if (key) activeByRole.set(key, (activeByRole.get(key) || 0) + 1);
  }
  const plannedByRole = new Map();
  for (const item of expanded) {
    const key = keyFor(item.role, eventDayKey(item.day || item.date || item.workDate));
    plannedByRole.set(key, (plannedByRole.get(key) || 0) + numericQuantity(item.qty));
  }
  for (const [key, count] of removed) {
    // A replacement or an already reduced plan must not remove the same place twice.
    removed.set(key, Math.min(count, Math.max(0, (plannedByRole.get(key) || 0) - (activeByRole.get(key) || 0))));
  }
  return expanded.map((item) => {
    const key = keyFor(item.role, eventDayKey(item.day || item.date || item.workDate));
    const qty = numericQuantity(item.qty);
    const reduction = Math.min(qty, removed.get(key) || 0);
    removed.set(key, Math.max(0, (removed.get(key) || 0) - reduction));
    return reduction ? { ...item, qty: qty - reduction } : item;
  });
}

export function effectiveServiceRoleRequirements(event = {}, roles = event.requiredRoles, assignments = event.assignments || []) {
  return roleRequirementsExcluding(event, roles, assignments, (row) => isInactiveAssignmentStatus(row.status));
}

export function effectiveFinancialRoleRequirements(event = {}, roles = event.requiredRoles, assignments = event.assignments || []) {
  return roleRequirementsExcluding(event, roles, assignments, (row) => !isBillableEventAssignment(row));
}

function safeJsonArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function numericQuantity(value) {
  const quantity = Number(value);
  return Number.isFinite(quantity) ? Math.max(0, quantity) : 0;
}

/**
 * Continuous events can have a different team on each day. In that case the
 * saved rows and empty drafts are the source of the total number of slots.
 */
export function requiredStaffTotal(event = {}) {
  const requiredRolesTotal = effectiveServiceRoleRequirements(event)
    .reduce((sum, role) => sum + numericQuantity(role?.qty), 0);

  if (!event.isContinuous) return requiredRolesTotal;

  const assignmentRows = activeEventAssignments(
    event,
    Array.isArray(event.assignments) ? event.assignments : [],
  );
  const draftRows = activeEventAssignments(event, safeJsonArray(event.assignmentDrafts));
  const plannedRows = [...assignmentRows, ...draftRows].filter((row) => Boolean(row?.role) && !releasedTeamSlot(row) && !isInactiveAssignmentStatus(row.status));

  return Math.max(requiredRolesTotal, plannedRows.length);
}
