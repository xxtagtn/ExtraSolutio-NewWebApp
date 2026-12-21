import { normalizeAssignmentDrafts } from './serviceAssignmentDrafts.js';
import { isStaffAcceptedValidationStatus } from './hourValidationStatus.js';
import { requiredStaffTotal } from './serviceRequirements.js';
import { isExternalOnlyService } from './externalServiceWorkflow.js';
import { serviceTeamCoverage } from './serviceTeamCoverage.js';
import { releasedTeamSlot } from './releasedTeamSlot.js';
import { eventScheduleDefaultsForDay } from './eventScheduleInheritance.js';

import { NON_BILLABLE_ASSIGNMENT_STATUS_CODES } from '../../shared/assignmentStatus.js';
const NON_BILLABLE_ASSIGNMENT_STATUSES = new Set(NON_BILLABLE_ASSIGNMENT_STATUS_CODES);
export const MANUAL_TEAM_ROLE = 'Sem função';

export function safeJsonArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function dateKey(value) {
  if (!value) return '';
  return String(value).slice(0, 10);
}

export function assignmentWorkDate(assignment = {}, event = {}) {
  return dateKey(assignment.assignmentDate || event.date);
}

function roleKey(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function isManualRole(value) {
  const normalized = roleKey(value);
  return !normalized || normalized === 'sem funcao' || normalized.startsWith('sem fun');
}

function normalizeStatus(value) {
  return String(value || '').trim().toLowerCase();
}

export function billableAssignments(assignments = []) {
  return assignments.filter((assignment) => (
    assignment?.collaboratorId
    && !NON_BILLABLE_ASSIGNMENT_STATUSES.has(normalizeStatus(assignment.status))
  ));
}

export function serviceDetailMetrics(event = {}) {
  const assignments = Array.isArray(event.assignments) ? event.assignments : [];
  const billable = billableAssignments(assignments);
  const requested = requiredStaffTotal(event);
  const team = serviceTeamCoverage(event);
  const confirmed = billable.filter((assignment) => normalizeStatus(assignment.status) === 'confirmed').length;
  const staffFilled = billable.filter((assignment) => assignment.checkIn && assignment.checkOut).length;
  const staffAccepted = billable.filter((assignment) => (
    isStaffAcceptedValidationStatus(assignment.validationStatus)
    || normalizeStatus(assignment.validationStatus) === 'validated'
  )).length;
  const clientFilled = billable.filter((assignment) => assignment.clientCheckIn && assignment.clientCheckOut).length;
  const validated = billable.filter((assignment) => normalizeStatus(assignment.validationStatus) === 'validated').length;

  return {
    requested,
    assigned: billable.length,
    confirmed,
    staffFilled,
    staffAccepted,
    clientFilled,
    validated,
    teamFilled: team.covered,
    missingStaff: team.missing,
    teamComplete: team.complete,
    staffHoursComplete: billable.length > 0 && staffFilled === billable.length,
    staffAcceptedComplete: billable.length > 0 && staffAccepted === billable.length,
    clientHoursComplete: billable.length > 0 && clientFilled === billable.length,
    validationComplete: billable.length > 0 && validated === billable.length,
  };
}

export function serviceChecklist(event = {}) {
  if (isExternalOnlyService(event)) {
    const completed = normalizeStatus(event.status) === 'finalized';
    return [
      { id: 'external', label: 'Execução por parceiro/custo externo', done: true, detail: 'Sem operação de Staff própria' },
      { id: 'execution', label: 'Serviço realizado', done: completed,
        detail: completed ? 'Serviço concluído' : 'A aguardar conclusão do serviço' },
    ];
  }
  const metrics = serviceDetailMetrics(event);
  return [
    {
      id: 'team',
      label: 'Equipa completa',
      done: metrics.teamComplete,
      detail: `${metrics.teamFilled}/${metrics.requested || metrics.assigned} lugares preenchidos`,
    },
    {
      id: 'staff',
      label: 'Horários Staff preenchidos',
      done: metrics.staffHoursComplete,
      detail: `${metrics.staffFilled}/${metrics.assigned} guardados · ${metrics.staffAccepted}/${metrics.assigned} aceites`,
    },
    {
      id: 'client',
      label: 'Horários Cliente preenchidos',
      done: metrics.clientHoursComplete,
      detail: `${metrics.clientFilled}/${metrics.assigned} registos`,
    },
    {
      id: 'validation',
      label: 'Validação concluída',
      done: metrics.validationComplete,
      detail: `${metrics.validated}/${metrics.assigned} validados`,
    },
    {
      id: 'finance',
      label: 'Pronto para Financeiro',
      done: metrics.validationComplete || normalizeStatus(event.status) === 'finalized',
      detail: metrics.validationComplete ? 'Dados prontos' : 'A aguardar validação',
    },
  ];
}

export function serviceAssignmentDays(event = {}) {
  const days = new Set();
  if (event.date) days.add(dateKey(event.date));
  if (event.endDate) {
    const start = new Date(dateKey(event.date));
    const end = new Date(dateKey(event.endDate));
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end >= start) {
      const cursor = new Date(start);
      // Date-only endpoints are UTC; iterate in UTC too so DST cannot skip a day.
      while (cursor <= end) {
        days.add(cursor.toISOString().slice(0, 10));
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    }
  }
  for (const assignment of event.assignments || []) {
    const key = assignmentWorkDate(assignment, event);
    if (key) days.add(key);
  }
  return [...days].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

function requirementDay(event = {}, requirement = {}) {
  if (!event.isContinuous) return '';
  return dateKey(requirement.day || requirement.date);
}

function requirementOrder(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : fallback;
}

/**
 * Older continuous events stored one global list of roles. Treat that list as
 * the starting plan for every event day. Explicit day entries take precedence.
 */
export function normalizeDailyRoleRequirements(event = {}) {
  const source = safeJsonArray(event.requiredRoles)
    .map((item, index) => ({
      ...item,
      role: String(item?.role || '').trim(),
      qty: Math.max(0, Number(item?.qty || 0)),
      agreedRate: item?.agreedRate ?? item?.rate ?? null,
      day: requirementDay(event, item),
      order: requirementOrder(item?.order, index),
    }))
    .filter((item) => item.role && item.qty > 0);

  if (!event.isContinuous) {
    const seen = new Set();
    return source
      .map((item) => ({ ...item, day: '' }))
      .filter((item) => {
        const key = roleKey(item.role);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((item, index) => ({ ...item, order: index }));
  }

  const eventDays = serviceAssignmentDays({ ...event, assignments: [] });
  const explicit = source.filter((item) => item.day);
  const legacy = source.filter((item) => !item.day);
  const expanded = [...explicit];

  for (const day of eventDays) {
    for (const item of legacy) {
      const exists = expanded.some((candidate) => (
        candidate.day === day && roleKey(candidate.role) === roleKey(item.role)
      ));
      if (!exists) expanded.push({ ...item, day });
    }
  }

  const seen = new Set();
  const deduplicated = expanded
    .filter((item) => {
      const key = `${item.day}|${roleKey(item.role)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (
      a.day.localeCompare(b.day)
      || a.order - b.order
      || a.role.localeCompare(b.role, 'pt')
    ));

  return deduplicated.map((item) => ({
    ...item,
    order: deduplicated.filter((candidate) => (
      candidate.day === item.day && (
        candidate.order < item.order
        || (candidate.order === item.order && candidate.role.localeCompare(item.role, 'pt') < 0)
      )
    )).length,
  }));
}

export function roleRequirementsForDay(event = {}, selectedDay = '', normalizedRoles) {
  const roles = Array.isArray(normalizedRoles)
    ? normalizedRoles
    : normalizeDailyRoleRequirements(event);
  const day = event.isContinuous ? dateKey(selectedDay || event.date) : '';
  return roles
    .filter((item) => (event.isContinuous ? item.day === day : true))
    .sort((a, b) => a.order - b.order || a.role.localeCompare(b.role, 'pt'));
}

export function resolveSelectedTeamDay({ isContinuous = false, days = [], selectedDay = '' } = {}) {
  if (!isContinuous || !days.length) return '';
  if (selectedDay && days.includes(selectedDay)) return selectedDay;
  return days[0] || '';
}

export function groupAssignmentsByRole(assignments = [], event = {}, selectedDate = '') {
  const groups = new Map();
  for (const assignment of assignments) {
    if (selectedDate && assignmentWorkDate(assignment, event) !== selectedDate) continue;
    const role = assignment.role || MANUAL_TEAM_ROLE;
    if (!groups.has(role)) groups.set(role, []);
    groups.get(role).push(assignment);
  }

  const requirements = roleRequirementsForDay(event, selectedDate);
  const roleOrder = new Map(requirements.map((item, index) => [roleKey(item.role), index]));

  return [...groups.entries()]
    .map(([role, rows]) => ({
      role,
      rows,
    }))
    .sort((a, b) => {
      const aOrder = roleOrder.get(roleKey(a.role));
      const bOrder = roleOrder.get(roleKey(b.role));
      if (aOrder != null || bOrder != null) return (aOrder ?? Number.MAX_SAFE_INTEGER) - (bOrder ?? Number.MAX_SAFE_INTEGER);
      if (isManualRole(a.role) !== isManualRole(b.role)) return isManualRole(a.role) ? 1 : -1;
      return a.role.localeCompare(b.role, 'pt');
    });
}

function numberValue(value) {
  const parsed = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : 0;
}

function rowDateKeyForRequirement(event = {}, required = {}) {
  return event.isContinuous ? dateKey(required.day || event.date) : '';
}

function rowDateMatchesRequirement(row = {}, event = {}, required = {}) {
  const expectedDate = rowDateKeyForRequirement(event, required);
  const rowDate = event.isContinuous ? dateKey(row.assignmentDate) : '';
  return roleKey(row.role) === roleKey(required.role) && rowDate === expectedDate;
}

function editableRowFromAssignment(assignment = {}) {
  return {
    ...assignment,
    rowKey: assignment.id ? `assignment-${assignment.id}` : `assignment-new-${Math.random().toString(36).slice(2)}`,
    collaboratorId: assignment.collaboratorId ? String(assignment.collaboratorId) : '',
    assignmentDate: dateKey(assignment.assignmentDate),
    plannedCheckIn: assignment.plannedCheckIn || '',
    plannedCheckOut: assignment.plannedCheckOut || '',
    hourlyRate: assignment.hourlyRate ?? '',
    workLocationId: assignment.workLocationId ? String(assignment.workLocationId) : '',
    status: assignment.status || 'pending_confirmation',
    clientSynced: Boolean(assignment.clientSynced),
    isDriver: Boolean(assignment.isDriver),
    isDraft: false,
  };
}

function editableRowFromDraft(draft = {}) {
  return {
    ...draft,
    id: '',
    rowKey: draft.draftId ? `draft-${draft.draftId}` : `draft-${Math.random().toString(36).slice(2)}`,
    collaboratorId: '',
    assignmentDate: dateKey(draft.assignmentDate),
    plannedCheckIn: draft.plannedCheckIn || '',
    plannedCheckOut: draft.plannedCheckOut || '',
    hourlyRate: draft.hourlyRate || '',
    workLocationId: draft.workLocationId ? String(draft.workLocationId) : '',
    status: draft.status || 'pending_confirmation',
    clientSynced: Boolean(draft.clientSynced),
    isDriver: Boolean(draft.isDriver),
    isDraft: true,
  };
}

function emptyEditableTeamRow(event = {}, required = {}, index = 0) {
  const assignmentDate = rowDateKeyForRequirement(event, required);
  const defaults = eventScheduleDefaultsForDay(event, assignmentDate, Boolean(required.start || required.end));
  return {
    rowKey: `required-${required.role}-${assignmentDate || 'single'}-${index}`,
    role: required.role,
    collaboratorId: '',
    assignmentDate,
    plannedCheckIn: required.start || defaults.startTime,
    plannedCheckOut: required.end || defaults.endTime,
    hourlyRate: '',
    workLocationId: '',
    status: 'pending_confirmation',
    clientSynced: false,
    isDriver: false,
    isDraft: true,
  };
}

export function createManualTeamRow(event = {}, { role = MANUAL_TEAM_ROLE, selectedDay = '', rowKey = '' } = {}) {
  const normalizedRole = role || MANUAL_TEAM_ROLE;
  const assignmentDate = event.isContinuous ? dateKey(selectedDay || event.date) : '';
  const requirement = event.isContinuous
    ? roleRequirementsForDay(event, assignmentDate).find((item) => roleKey(item.role) === roleKey(normalizedRole))
    : null;
  const defaults = eventScheduleDefaultsForDay(event, assignmentDate, Boolean(requirement?.start || requirement?.end));
  return {
    rowKey: rowKey || `manual-${normalizedRole}-${assignmentDate || 'single'}-${Date.now()}`,
    role: normalizedRole,
    collaboratorId: '',
    assignmentDate,
    plannedCheckIn: requirement?.start || defaults.startTime,
    plannedCheckOut: requirement?.end || defaults.endTime,
    hourlyRate: '',
    workLocationId: '',
    status: 'pending_confirmation',
    clientSynced: false,
    isDriver: false,
    isDraft: true,
  };
}

export function buildEditableTeamRows(event = {}) {
  const requirements = normalizeDailyRoleRequirements(event);
  const rows = [
    ...(event.assignments || []).map(editableRowFromAssignment),
    ...normalizeAssignmentDrafts(event.assignmentDrafts).map(editableRowFromDraft),
  ];

  for (const row of rows) {
    if (!isManualRole(row.role)) continue;
    const dayRequirements = roleRequirementsForDay(event, row.assignmentDate || event.date, requirements);
    const collaboratorRoles = safeJsonArray(row.collaborator?.roles)
      .concat(row.collaborator?.category ? [row.collaborator.category] : [])
      .map(roleKey);
    const compatible = dayRequirements.filter((required) => collaboratorRoles.includes(roleKey(required.role)));
    if (compatible.length === 1) row.role = compatible[0].role;
    else if (dayRequirements.length === 1) row.role = dayRequirements[0].role;
    else {
      const requirementWithVacancy = dayRequirements.find((required) => (
        rows.filter((candidate) => candidate !== row && rowDateMatchesRequirement(candidate, event, required)).length
        < Number(required.qty || 0)
      ));
      if (requirementWithVacancy) row.role = requirementWithVacancy.role;
    }
  }

  for (const required of requirements) {
    if (!required.role) continue;
    const target = Math.max(0, Number(required.qty || 0));
    const existing = rows.filter((row) => !releasedTeamSlot(row) && rowDateMatchesRequirement(row, event, required)).length;
    for (let index = existing; index < target; index += 1) {
      rows.push(emptyEditableTeamRow(event, required, index));
    }
  }

  return rows;
}

export function removeEditableTeamRow(rows = [], requirements = [], event = {}, rowKey = '') {
  const row = rows.find((item) => item.rowKey === rowKey);
  if (!row) return { rows, requirements };
  if (releasedTeamSlot(row)) return { rows: rows.filter((item) => item.rowKey !== rowKey), requirements };

  let requirementUpdated = false;
  const nextRequirements = requirements.flatMap((required) => {
    if (requirementUpdated || !rowDateMatchesRequirement(row, event, required)) return [required];
    requirementUpdated = true;
    const nextQuantity = Math.max(0, Number(required.qty || 0) - 1);
    return nextQuantity > 0 ? [{ ...required, qty: nextQuantity }] : [];
  });

  return {
    rows: rows.filter((item) => item.rowKey !== rowKey),
    requirements: nextRequirements,
  };
}

export function editableTeamRowsToAssignmentPayloads(rows = [], event = {}) {
  return rows
    .filter((row) => row.role && row.collaboratorId)
    .map((row) => {
      const payload = {
        eventId: Number(event.id),
        collaboratorId: Number(row.collaboratorId),
        assignmentDate: dateKey(row.assignmentDate) || null,
        role: row.role,
        plannedCheckIn: row.plannedCheckIn || null,
        plannedCheckOut: row.plannedCheckOut || null,
        hourlyRate: numberValue(row.hourlyRate),
        workLocationId: row.workLocationId ? Number(row.workLocationId) : null,
        status: row.status || 'pending_confirmation',
        clientSynced: Boolean(row.clientSynced),
        isDriver: Boolean(row.isDriver),
      };
      if (row.advancePayments !== undefined) payload.advancePayments = row.advancePayments;
      if (row.statusReason !== undefined) payload.statusReason = row.statusReason;
      if (row.id) payload.id = row.id;
      return payload;
    });
}

export function editableTeamRowsToAssignmentDrafts(rows = []) {
  return normalizeAssignmentDrafts(rows
    .filter((row) => row.role && !row.collaboratorId)
    .map((row) => ({
      draftId: row.rowKey,
      role: row.role,
      assignmentDate: dateKey(row.assignmentDate),
      plannedCheckIn: row.plannedCheckIn || '',
      plannedCheckOut: row.plannedCheckOut || '',
      hourlyRate: row.hourlyRate || '',
      workLocationId: row.workLocationId || '',
      status: row.status || 'pending_confirmation',
      ...(row.statusReason !== undefined ? { statusReason: row.statusReason } : {}),
      clientSynced: Boolean(row.clientSynced),
      isDriver: Boolean(row.isDriver),
      validationNotes: row.validationNotes || '',
    })));
}
