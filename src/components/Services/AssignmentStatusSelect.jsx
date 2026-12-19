import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../UI/Modal.jsx';
import { ASSIGNMENT_STATUS_OPTIONS, assignmentStatusKey, assignmentStatusReason } from '../../../shared/assignmentStatus.js';
import './assignmentStatus.css';

export default function AssignmentStatusSelect({ assignment, onChange, disabled = false, name = '', onEditingChange }) {
  const [editing, setEditing] = useState(false);
  const key = assignmentStatusKey(assignment.status);
  const reason = assignmentStatusReason(assignment.status, assignment.statusReason);
  const supportsReason = ['withdrawn', 'missed', 'cancelled'].includes(key);
  const title = key === 'withdrawn' ? 'Desmarcação' : key === 'missed' ? 'Registar falta' : 'Cancelamento';
  const changeEditing = (next) => {
    setEditing(next);
    onEditingChange?.(next);
  };
  const close = () => changeEditing(false);

  function selectStatus(value) {
    changeEditing(['withdrawn', 'missed', 'cancelled'].includes(value));
    onChange({ status: value === 'missed' ? 'missed_unjustified' : value, statusReason: null });
  }

  return <>
    <span className="assignment-status-control" title={reason || undefined}>
      <select className="service-status-select"
        aria-label={name ? `Estado de ${name}` : 'Estado do colaborador'} title={reason || undefined}
        value={key} disabled={disabled} onChange={(event) => selectStatus(event.target.value)}>
        {ASSIGNMENT_STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {supportsReason && !disabled && <button type="button" className="icon-button assignment-status-edit"
        aria-label={name ? `Editar justificação de ${name}` : 'Editar justificação'} title="Editar justificação"
        onClick={() => changeEditing(true)}><Pencil size={13} /></button>}
    </span>
    {editing && createPortal(<Modal title={title} onClose={close} preventFocusScroll>
      <div className="assignment-status-dialog">
        {name && <strong>{name}</strong>}
        {key === 'missed' && <fieldset className="assignment-status-justification">
          <legend>Justificação</legend>
          <label><input type="radio" name="absence-justification" checked={assignment.status === 'missed_justified'}
            onChange={() => onChange({ status: 'missed_justified' })} />Com justificação</label>
          <label><input type="radio" name="absence-justification" checked={assignment.status === 'missed_unjustified'}
            onChange={() => onChange({ status: 'missed_unjustified' })} />Sem justificação</label>
        </fieldset>}
        <label className="assignment-status-reason"><span>Motivo / Justificação (opcional)</span>
          <textarea aria-label="Motivo / Justificação (opcional)" rows={4} maxLength={4000}
            value={assignment.statusReason || ''} onChange={(event) => onChange({ statusReason: event.target.value })} />
        </label>
        <footer><button type="button" className="secondary-button" onClick={close}>Fechar</button>
          <button type="button" className="primary-button" onClick={close}>Guardar justificação</button></footer>
      </div>
    </Modal>, document.body)}
  </>;
}
