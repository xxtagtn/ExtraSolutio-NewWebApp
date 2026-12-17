export function canReleaseTeamSlot(assignment = {}) {
  return ['cancelled', 'withdrawn', 'missed_justified', 'missed_unjustified']
    .includes(String(assignment.status || '').trim().toLowerCase());
}

export function releasedTeamSlot(assignment = {}) {
  if (!canReleaseTeamSlot(assignment) || !assignment.slotRelease) return null;
  try {
    const record = typeof assignment.slotRelease === 'string' ? JSON.parse(assignment.slotRelease) : assignment.slotRelease;
    return record?.version === 1 && Number.isFinite(Date.parse(record.releasedAt)) && record.requirement?.role
      ? record : null;
  } catch {
    return null;
  }
}
