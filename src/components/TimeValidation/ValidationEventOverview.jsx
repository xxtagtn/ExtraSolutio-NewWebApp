import { ChevronRight, Hourglass } from 'lucide-react';
import Badge from '../UI/Badge.jsx';
import CommunicationPagination from '../UI/CommunicationPagination.jsx';
import EmptyState from '../UI/EmptyState.jsx';
import { TIME_VALIDATION_STAGE } from '../../utils/timeValidationWorkflow.js';

function ValidationCount({ value, total }) {
  return <strong className={value === total ? 'validation-count-complete' : 'validation-count-pending'}>{value}/{total}</strong>;
}

export default function ValidationEventOverview({ events, pagination, pageSize, stage, loading, onPageChange, onPageSizeChange, onOpen, listRef }) {
  const pendingFor = (item) => (stage === TIME_VALIDATION_STAGE.staffPending
    ? item.stageCounts[TIME_VALIDATION_STAGE.staffPending]
    : item.total - item.validated);
  const pendingCount = events.reduce((sum, item) => sum + pendingFor(item), 0);

  if (!events.length) return !loading && (
    <EmptyState compact icon={Hourglass} title="Sem eventos nesta fase"
      description="Ajusta o período, cliente ou estado para procurar outros registos." />
  );

  return (
    <section className="validation-overview" ref={listRef} aria-labelledby="validation-overview-title">
      <header className="validation-overview-head">
        <h2 id="validation-overview-title">Eventos por validar <span>{events.length}</span></h2>
        <small>{pendingCount} {pendingCount === 1 ? 'horário por validar' : 'horários por validar'}</small>
      </header>
      <table className="validation-overview-table">
        <thead>
          <tr>
            <th scope="col">Evento/Serviço</th>
            <th scope="col">Datas</th>
            <th scope="col">Staff preenchido</th>
            <th scope="col">Cliente preenchido</th>
            <th scope="col">Divergências</th>
            <th scope="col">Por validar</th>
            <th scope="col">Ação</th>
          </tr>
        </thead>
        <tbody>
          {pagination.items.map((item) => {
            const days = item.workDateKeys.size;
            return (
              <tr key={item.event.id}>
                <th scope="row">
                  <strong>{item.event.name || '-'}</strong>
                  <small>{item.event.client?.name || item.event.clientName || '-'}</small>
                </th>
                <td className="validation-overview-date">
                  <strong>{item.dateLabel}</strong>
                  <small>{days ? (days === 1 ? '1 dia' : `${days} dias`) : null}</small>
                </td>
                <td data-label="Staff preenchido"><ValidationCount value={item.staffComplete} total={item.total} /></td>
                <td data-label="Cliente preenchido"><ValidationCount value={item.clientComplete} total={item.total} /></td>
                <td data-label="Divergências">{item.differences ? <Badge tone="danger">{item.differences} a rever</Badge> : '0'}</td>
                <td data-label="Por validar"><strong>{pendingFor(item)}</strong></td>
                <td className="validation-overview-action">
                  <button className="secondary-button" type="button" data-validation-open-event={item.event.id}
                    aria-label={`Ver horários: ${item.event.name || '-'}`} onClick={() => onOpen(item.event.id)}>
                    Ver horários <ChevronRight size={14} aria-hidden="true" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {events.length > 10 ? (
        <CommunicationPagination
          payload={{ total: pagination.totalItems, totalPages: pagination.totalPages, page: pagination.currentPage }}
          page={pagination.currentPage} pageSize={pageSize} loading={loading}
          onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} label="Paginação dos eventos por validar"
        />
      ) : <p className="validation-overview-footer">A mostrar 1–{events.length} de {events.length} eventos</p>}
    </section>
  );
}
