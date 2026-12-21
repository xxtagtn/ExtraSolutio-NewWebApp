import { normalizePaymentNotes } from '../../src/utils/staffPaymentNotes.js';

export function visibleStaffInternalNote(assignment) {
  // Null means the row has never had a manual note; empty suppresses the legacy copy.
  return normalizePaymentNotes(assignment.internalStaffNote ?? assignment.paymentNotes);
}

export async function saveStaffInternalNote(db, id, note, collaboratorId) {
  const where = { id: Number(id) };
  if (!Number.isSafeInteger(where.id) || where.id <= 0 || (note !== null && typeof note !== 'string')) {
    throw Object.assign(new Error('Indica uma nota interna válida.'), { statusCode: 422, expose: true });
  }
  const existing = await db.eventAssignment.findUnique({ where, select: { collaboratorId: true, updatedAt: true, internalStaffNote: true } });
  if (!existing) return null;
  if (existing.collaboratorId !== collaboratorId) {
    throw Object.assign(new Error('O colaborador desta linha mudou. Fecha e volta a abrir a nota.'),
      { statusCode: 409, expose: true });
  }
  const paymentNotes = normalizePaymentNotes(note);
  const internalStaffNote = paymentNotes ?? '';
  if (existing.internalStaffNote !== internalStaffNote) {
    // Keep the assignment revision intact: a reminder does not edit the shift itself.
    const updated = await db.eventAssignment.updateMany({
      where: { ...where, collaboratorId, updatedAt: existing.updatedAt, internalStaffNote: existing.internalStaffNote },
      data: { internalStaffNote, updatedAt: existing.updatedAt },
    });
    if (!updated.count) {
      throw Object.assign(new Error('O registo foi alterado. Fecha e volta a abrir a nota antes de guardar.'),
        { statusCode: 409, expose: true });
    }
  }
  return { id: where.id, paymentNotes };
}
