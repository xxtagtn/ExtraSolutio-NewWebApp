export const ASSIGNMENT_STATUS_OPTIONS = [
  { value: 'pending_confirmation', label: 'A aguardar' },
  { value: 'confirmed', label: 'Confirmado' },
  { value: 'cancelled', label: 'Cancelado' },
  { value: 'withdrawn', label: 'Desmarcou' },
  { value: 'transferred', label: 'Transferido' },
  { value: 'missed', label: 'Faltou' },
];

// The existing cancellation and absence codes retain their business rules.
export const INACTIVE_ASSIGNMENT_STATUS_CODES = ['cancelled', 'withdrawn', 'transferred'];
export const NON_BILLABLE_ASSIGNMENT_STATUS_CODES = [
  ...INACTIVE_ASSIGNMENT_STATUS_CODES, 'missed_justified', 'missed_unjustified',
];

export function isInactiveAssignmentStatus(status) {
  return INACTIVE_ASSIGNMENT_STATUS_CODES.includes(String(status || '').trim().toLowerCase());
}

export function assignmentStatusKey(status) {
  const value = String(status || '').trim().toLowerCase();
  if (['missed_justified', 'missed_unjustified'].includes(value)) return 'missed';
  return !value || value === 'assigned' ? 'pending_confirmation' : value;
}

export function assignmentStatusReason(status, reason) {
  return ['withdrawn', 'missed', 'cancelled'].includes(assignmentStatusKey(status))
    ? String(reason || '').trim() : '';
}
