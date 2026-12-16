import { isStaffAcceptedValidationStatus } from './hourValidationStatus.js';
import { serviceTeamCoverage } from './serviceTeamCoverage.js';
import { activeEventDayKeys } from './eventCancelledDays.js';
import { externalServiceCanArchive, isExternalOnlyService } from './externalServiceWorkflow.js';

import { NON_BILLABLE_ASSIGNMENT_STATUS_CODES } from '../../shared/assignmentStatus.js';
const NON_BILLABLE_ASSIGNMENT_STATUSES = new Set(NON_BILLABLE_ASSIGNMENT_STATUS_CODES);
const RETIRED_FINAL_STATUSES = new Set(['completed', 'invoiced', 'paid']);

export const SERVICE_STATUS = {
  drafting: 'drafting',
  teamComplete: 'team_complete',
  inProgress: 'in_progress',
  toValidateStaff: 'to_validate_staff',
  toValidateClient: 'to_validate_client',
  finalized: 'finalized',
};

export const operationalStatusOptions = [
  { value: SERVICE_STATUS.drafting, label: 'A preencher' },
  { value: SERVICE_STATUS.teamComplete, label: 'Equipa completa' },
  { value: SERVICE_STATUS.inProgress, label: 'Em execução' },
  { value: SERVICE_STATUS.toValidateStaff, label: 'Por validar horários (Staff)' },
  { value: SERVICE_STATUS.toValidateClient, label: 'Validação de horários (Cliente)' },
  { value: SERVICE_STATUS.finalized, label: 'Finalizado' },
];

function normalizeStatus(value) {
  const status = String(value || '').trim().toLowerCase();
  if (RETIRED_FINAL_STATUSES.has(status)) return SERVICE_STATUS.finalized;
  return status || SERVICE_STATUS.drafting;
}

function dateOnly(value) {
  if (!value) return '';
  return String(value).slice(0, 10);
}

function parseDateOnly(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const raw = dateOnly(value);
  if (!raw) return null;
  const date = new Date(`${raw}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function eventEndDate(event) {
  if (!event?.isContinuous) return event?.date;
  return activeEventDayKeys(event).at(-1) || event?.endDate || event?.date;
}

function assignmentStatus(value) {
  return String(value || '').trim().toLowerCase();
}

function billableAssignments(assignments = []) {
  return assignments.filter((assignment) => !NON_BILLABLE_ASSIGNMENT_STATUSES.has(assignmentStatus(assignment.status)));
}

export function eventHasCompleteStaffSchedule(event) {
  const assignments = billableAssignments(event?.assignments || []);
  return assignments.length > 0 && assignments.every((assignment) => Boolean(
    assignment.checkIn
    && assignment.checkOut
    && (
      isStaffAcceptedValidationStatus(assignment.validationStatus)
      || assignment.validationStatus === 'validated'
    ),
  ));
}

export function eventHasCompleteClientSchedule(event) {
  const assignments = billableAssignments(event?.assignments || []);
  return assignments.length > 0 && assignments.every((assignment) => (
    assignment.checkIn
    && assignment.checkOut
    && assignment.clientCheckIn
    && assignment.clientCheckOut
  ));
}

function eventHasReadyTeam(event) {
  const team = serviceTeamCoverage(event);
  return team.required > 0 ? team.complete : team.covered > 0 && team.covered === team.assigned;
}

function serviceDateState(event, now = new Date()) {
  const start = parseDateOnly(event?.date);
  const end = parseDateOnly(eventEndDate(event));
  const reference = parseDateOnly(now);
  if (!start || !end || !reference) return 'unknown';
  if (reference > end) return 'after';
  if (reference >= start) return 'current';
  return 'future';
}

export function nextAutomaticServiceStatus(event = {}, now = new Date()) {
  const current = normalizeStatus(event.status);
  const dateState = serviceDateState(event, now);
  const hasReadyTeam = eventHasReadyTeam(event);

  if (current === SERVICE_STATUS.finalized || current === 'cancelled') return current;
  if (isExternalOnlyService(event)) {
    if (externalServiceCanArchive(event, now)) return SERVICE_STATUS.finalized;
    return dateState === 'current' || dateState === 'after' ? SERVICE_STATUS.inProgress : SERVICE_STATUS.drafting;
  }
  if (current === SERVICE_STATUS.toValidateClient) return current;

  if (current === SERVICE_STATUS.toValidateStaff) {
    if (dateState === 'after' && hasReadyTeam) return current;
    if (dateState === 'current') return SERVICE_STATUS.inProgress;
    if (hasReadyTeam) return SERVICE_STATUS.teamComplete;
    return SERVICE_STATUS.drafting;
  }

  if (dateState === 'after') {
    if (current === SERVICE_STATUS.inProgress || current === SERVICE_STATUS.teamComplete || hasReadyTeam) {
      return SERVICE_STATUS.toValidateStaff;
    }
    return SERVICE_STATUS.drafting;
  }
  if (dateState === 'current') return SERVICE_STATUS.inProgress;
  if (hasReadyTeam) return SERVICE_STATUS.teamComplete;
  return SERVICE_STATUS.drafting;
}

export function serviceStatusForDisplay(event = {}, now = new Date()) {
  if (externalServiceCanArchive(event, now)) return SERVICE_STATUS.finalized;
  if (String(event?.statusMode || '').trim().toLowerCase() === 'manual') {
    return normalizeStatus(event.status);
  }
  return nextAutomaticServiceStatus(event, now);
}

export function nextTimeValidationServiceStatus(event = {}) {
  const current = normalizeStatus(event.status);
  const assignments = billableAssignments(event?.assignments || []);

  if (current === 'cancelled') return current;
  if (current === SERVICE_STATUS.finalized) return current;
  if (isExternalOnlyService(event)) return nextAutomaticServiceStatus(event);
  if (eventHasCompleteStaffSchedule(event)) return SERVICE_STATUS.toValidateClient;
  if (current === SERVICE_STATUS.toValidateClient) {
    const legacyClientStageIsStillComplete = assignments.length > 0
      && assignments.every((assignment) => assignment.checkIn && assignment.checkOut)
      && assignments.every((assignment) => assignment.validationStatus !== 'reopened');
    if (legacyClientStageIsStillComplete) return current;
  }
  return SERVICE_STATUS.toValidateStaff;
}

export function deriveServiceWorkflowStatus(event = {}, now = new Date(), timeZone = 'Europe/Lisbon') {
  const status = normalizeStatus(event.status);
  if (externalServiceCanArchive(event, now, timeZone)) return SERVICE_STATUS.finalized;
  if (event.statusMode === 'manual') return status;
  if (status === SERVICE_STATUS.finalized || status === 'cancelled') return status;
  if (isExternalOnlyService(event)) return nextAutomaticServiceStatus({ ...event, status }, now);
  return status === SERVICE_STATUS.toValidateStaff || status === SERVICE_STATUS.toValidateClient
    ? nextTimeValidationServiceStatus({ ...event, status })
    : nextAutomaticServiceStatus({ ...event, status }, now);
}

export function servicesNeedingWorkflowSync(events = [], now = new Date()) {
  return events.filter((event) => event.statusMode !== 'manual'
    && deriveServiceWorkflowStatus(event, now) !== event.status);
}

export function isArchivedService(event = {}, now = new Date()) {
  if (isExternalOnlyService(event)) return externalServiceCanArchive(event, now);
  return normalizeStatus(event.status) === SERVICE_STATUS.finalized;
}

export function statusLabel(status) {
  const normalized = normalizeStatus(status);
  const option = operationalStatusOptions.find((item) => item.value === normalized);
  if (option) return option.label;
  if (normalized === 'partial') return 'Parcialmente preenchido';
  if (normalized === 'pending') return 'Pendente';
  if (normalized === 'confirmed') return 'Confirmado';
  if (normalized === 'ongoing') return 'Em curso';
  if (normalized === 'to_validate') return 'Por validar';
  if (normalized === 'cancelled') return 'Cancelado';
  return normalized || '-';
}
