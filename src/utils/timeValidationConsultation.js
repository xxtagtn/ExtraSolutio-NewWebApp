import { compareTimeValidationRowsChronological, rowsForValidationStage, TIME_VALIDATION_STAGE } from './timeValidationWorkflow.js';

export const ALL_CONSULTATION_STATES = 'all';

export function consultationRowsForStage(rows = [], stage = ALL_CONSULTATION_STATES) {
  return stage === ALL_CONSULTATION_STATES ? rows : rowsForValidationStage(rows, stage);
}

export function groupConsultationEvents(rows = []) {
  const groups = new Map();
  for (const row of [...rows].sort(compareTimeValidationRowsChronological)) {
    const key = String(row.event.id);
    if (!groups.has(key)) groups.set(key, { key, event: row.event, rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()];
}

function clockMinutes(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

// A signed clock comparison is informational only; it never changes payable hours.
export function plannedEntryComparison(planned, actual) {
  const expected = clockMinutes(planned), recorded = clockMinutes(actual);
  if (expected === null) return { minutes: null, label: 'Sem entrada prevista', tone: 'neutral' };
  if (recorded === null) return { minutes: null, label: 'Sem picagem de entrada', tone: 'neutral' };
  let minutes = recorded - expected;
  if (minutes > 720) minutes -= 1440;
  if (minutes < -720) minutes += 1440;
  if (!minutes) return { minutes: 0, label: 'Sem diferença', tone: 'neutral' };
  const absolute = Math.abs(minutes);
  const duration = absolute < 60 ? `${absolute} min` : `${Math.floor(absolute / 60)}h${String(absolute % 60).padStart(2, '0')}`;
  return { minutes, label: `Entrou ${duration} ${minutes < 0 ? 'antes' : 'depois'}`, tone: absolute > 15 ? 'warning' : 'neutral' };
}

export function consultationRowStatus(row) {
  if (row.workflowStage === TIME_VALIDATION_STAGE.finalized) return { label: 'Finalizado', tone: 'success' };
  if (row.workflowStage === TIME_VALIDATION_STAGE.ready) return { label: 'Horas validadas', tone: 'success' };
  if (row.workflowStage === TIME_VALIDATION_STAGE.staffPending) return { label: 'Por preencher Staff', tone: 'neutral' };
  return { label: 'Aguardar Cliente', tone: 'info' };
}
