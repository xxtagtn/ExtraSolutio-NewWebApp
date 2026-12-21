import { hasAnyPermission, hasPermission, PERMISSIONS } from './accessPermissions.js';

export function canEditStaffInternalNote(user) {
  return hasPermission(user, PERMISSIONS.FINANCE_VIEW_VALUES) && hasAnyPermission(user, [
    PERMISSIONS.SERVICES_ASSIGN_STAFF, PERMISSIONS.TIME_VALIDATION_UPDATE, PERMISSIONS.FINANCE_UPDATE_PAYMENTS,
  ]);
}

export function normalizePaymentNotes(value) {
  const normalized = String(value || '').trim();
  return normalized || null;
}

export function hasPaymentNotes(value) {
  return normalizePaymentNotes(value) !== null;
}

export function updateServiceStaffNote(services, eventId, { id, paymentNotes }) {
  return services.map((service) => Number(service.id) === Number(eventId) ? {
    ...service,
    assignments: service.assignments.map((row) => row.id === id ? { ...row, paymentNotes } : row),
  } : service);
}
