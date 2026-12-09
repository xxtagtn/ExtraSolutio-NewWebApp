import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Hourglass } from 'lucide-react';
import Badge from '../UI/Badge.jsx';
import CommunicationPagination from '../UI/CommunicationPagination.jsx';
import EmptyState from '../UI/EmptyState.jsx';
import { paginateItems } from '../../utils/pagination.js';
import { durationHours } from '../../utils/formatters.js';
import { roundedBillableHours } from '../../utils/serviceFinance.js';
import { clientBillingClockHours, clientBillingDuration } from '../../utils/clientHourBilling.js';
import { consultationRowStatus, groupConsultationEvents, plannedEntryComparison } from '../../utils/timeValidationConsultation.js';
import './collaboratorConsultation.css';

const pair = (start, end) => `${start || '--:--'} → ${end || '--:--'}`;

export default function CollaboratorConsultation({ rows, loading, filterKey, onOpenEvent }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const groups = useMemo(() => groupConsultationEvents(rows), [rows]);
  const pagination = paginateItems(groups, page, pageSize);
  useEffect(() => { setPage(1); }, [filterKey]);
  return (
    <div className="validation-consultation validation-history-list">
      {!loading && !groups.length ? <EmptyState compact icon={Hourglass} title="Sem registos encontrados" /> : null}
      {pagination.items.map((group) => (
        <article className="validation-history-item" key={group.key}>
          <div>
            <strong>{group.event.name || '-'}</strong>
            <small>{group.event.client?.name || group.event.clientName || '-'} · {group.rows[0].workDateLabel} a {group.rows.at(-1).workDateLabel}</small>
          </div>
          <div><span>Registos</span><strong>{group.rows.length}</strong></div>
          <div className="validation-history-actions">
            <button type="button" className="secondary-button" onClick={() => onOpenEvent(group.event)}>
              <ArrowRight size={14} /> Abrir Evento/Serviço
            </button>
          </div>
          <div className="validation-history-details">
            <div className="table-wrap">
              <table className="validation-history-table validation-consultation-table">
                <thead><tr>
                  <th>Colaborador</th><th>Data</th><th>Função</th><th>Previsto</th><th>Staff</th><th>Cliente</th><th>Entrada vs. previsto</th><th>Notas</th>
                </tr></thead>
                <tbody>{group.rows.map((row) => {
                  const assignment = row.assignment;
                  const entry = plannedEntryComparison(row.plannedCheckIn, assignment.checkIn);
                  const status = consultationRowStatus(row);
                  const clientComplete = Boolean(assignment.clientCheckIn && assignment.clientCheckOut);
                  return (
                    <tr className={`validation-row${entry.tone === 'warning' ? ' validation-row--warning' : ''}`} key={`${group.key}-${row.id}`}>
                      <td><div className="validation-history-cell-content">
                        <strong>{row.collaboratorName || '-'}</strong><small>{row.collaboratorFilterIdentity.nif || '-'}</small>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </div></td>
                      <td>{row.workDateLabel}</td>
                      <td><div className="validation-history-cell-content">{assignment.role || '-'}{row.workLocationLabel ? <small>{row.workLocationLabel}</small> : null}</div></td>
                      <td>{row.plannedCheckIn || row.plannedCheckOut ? pair(row.plannedCheckIn, row.plannedCheckOut) : 'A definir'}</td>
                      <td><div className="validation-history-cell-content">
                        <strong>{pair(assignment.checkIn, assignment.checkOut)}</strong>
                        {assignment.checkIn && assignment.checkOut ? <small>{durationHours(roundedBillableHours(assignment.checkIn, assignment.checkOut))}</small> : null}
                      </div></td>
                      <td><div className="validation-history-cell-content">
                        <strong>{pair(assignment.clientCheckIn, assignment.clientCheckOut)}</strong>
                        <small>{clientComplete ? clientBillingDuration(clientBillingClockHours(assignment.clientCheckIn, assignment.clientCheckOut, row.event, assignment), row.event) : 'Por receber'}</small>
                      </div></td>
                      <td><div className="validation-history-cell-content"><Badge tone={entry.tone}>{entry.label}</Badge></div></td>
                      <td>{assignment.validationNotes || '-'}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </div>
        </article>
      ))}
      {groups.length > 0 ? <CommunicationPagination label="Paginação da consulta por colaborador"
        payload={{ total: pagination.totalItems, totalPages: pagination.totalPages, page: pagination.currentPage }}
        page={pagination.currentPage} pageSize={pageSize} loading={loading} onPageChange={setPage}
        onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} /> : null}
    </div>
  );
}
