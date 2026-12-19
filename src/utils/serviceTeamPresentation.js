import { assignmentStatusKey } from '../../shared/assignmentStatus.js';

export const TEAM_LIST_STATUS_OPTIONS = [
  { value: 'current', label: 'Equipa atual' },
  { value: 'all', label: 'Todos os estados' },
  { value: 'confirmed', label: 'Confirmado' },
  { value: 'pending_confirmation', label: 'A aguardar' },
  { value: 'missed', label: 'Faltou' },
  { value: 'withdrawn', label: 'Desmarcou' },
  { value: 'cancelled', label: 'Cancelado' },
  { value: 'transferred', label: 'Transferido' },
];

export function isTeamHistoryRow(row) {
  return ['missed', 'withdrawn', 'cancelled', 'transferred'].includes(assignmentStatusKey(row.status));
}

function normalized(value) {
  return String(value || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLocaleLowerCase('pt-PT');
}

export function teamHistorySummary(rows) {
  return [
    ['missed', 'falta', 'faltas'], ['withdrawn', 'desmarcação', 'desmarcações'],
    ['cancelled', 'cancelamento', 'cancelamentos'], ['transferred', 'transferência', 'transferências'],
  ].flatMap(([key, singular, plural]) => {
    const count = rows.filter((row) => assignmentStatusKey(row.status) === key).length;
    return count ? [`${count} ${count === 1 ? singular : plural}`] : [];
  }).join(' · ');
}

// These partitions are for rendering only; saving and financial totals use all team rows.
export function presentTeamGroups(groups, { search = '', status = 'current', collaborators = [], editing = null } = {}) {
  const query = normalized(search);
  const byId = new Map(collaborators.map((person) => [String(person.id), person]));
  return groups.flatMap((group) => {
    const currentRows = [], historyRows = [];
    for (const row of group.rows) {
      const pinned = editing?.rowKey === row.rowKey;
      const person = byId.get(String(row.collaboratorId)) || row.collaborator || {};
      const matchesSearch = !query || [person.name, person.shortName, person.nif].some((value) => normalized(value).includes(query));
      const matchesStatus = ['current', 'all'].includes(status) || assignmentStatusKey(row.status) === status;
      if (!pinned && (!matchesSearch || !matchesStatus)) continue;
      const historical = pinned ? editing.history : isTeamHistoryRow(row);
      (historical ? historyRows : currentRows).push(row);
    }
    if (!currentRows.length && !historyRows.length) return [];
    const historyOpen = Boolean(query || status !== 'current');
    return [{ ...group, currentRows, historyRows, historyOpen,
      historySummary: teamHistorySummary(historyRows),
      currentTotal: group.rows.filter((row) => !isTeamHistoryRow(row)).length,
      historyTotal: group.rows.filter(isTeamHistoryRow).length,
      visibleCount: currentRows.length + (historyOpen ? historyRows.length : 0),
    }];
  });
}
