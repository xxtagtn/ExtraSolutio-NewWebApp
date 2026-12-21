import { NotebookPen, Save } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../utils/api.js';
import { date } from '../../utils/formatters.js';
import { normalizePaymentNotes } from '../../utils/staffPaymentNotes.js';
import Modal from './Modal.jsx';

export function StaffInternalNoteButton({ assignment, onClick }) {
  const note = normalizePaymentNotes(assignment.paymentNotes);
  const label = note ? 'Consultar notas internas' : 'Adicionar nota interna';
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewId = useId();
  const trigger = useRef(null);
  const preview = useRef(null);
  const closeTimer = useRef(null);
  const keyboardFocus = useRef(false);
  const showingPreview = Boolean(note && previewOpen);

  function showPreview() {
    window.clearTimeout(closeTimer.current);
    if (note) setPreviewOpen(true);
  }

  function closePreview() {
    window.clearTimeout(closeTimer.current);
    setPreviewOpen(false);
  }

  function scheduleClose() {
    window.clearTimeout(closeTimer.current);
    if (!keyboardFocus.current) closeTimer.current = window.setTimeout(closePreview, 180);
  }

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  useLayoutEffect(() => {
    if (!showingPreview) return undefined;
    function positionPreview() {
      if (!trigger.current || !preview.current) return;
      const anchor = trigger.current.getBoundingClientRect();
      const { width, height } = preview.current.getBoundingClientRect();
      const padding = 8, gap = 6;
      const left = Math.min(Math.max(padding, anchor.left), window.innerWidth - width - padding);
      const below = window.innerHeight - anchor.bottom;
      const top = below >= height + gap + padding || below >= anchor.top ? anchor.bottom + gap : anchor.top - height - gap;
      const visible = anchor.bottom > 0 && anchor.top < window.innerHeight;
      Object.assign(preview.current.style, {
        left: `${left}px`,
        top: `${Math.max(padding, Math.min(top, window.innerHeight - height - padding))}px`,
        visibility: visible ? 'visible' : 'hidden',
      });
    }
    positionPreview();
    window.addEventListener('scroll', positionPreview, true);
    window.addEventListener('resize', positionPreview);
    return () => {
      window.removeEventListener('scroll', positionPreview, true);
      window.removeEventListener('resize', positionPreview);
    };
  }, [showingPreview, note]);

  useEffect(() => {
    if (!showingPreview) return undefined;
    function dismiss(event) {
      if (event.key === 'Escape') {
        window.clearTimeout(closeTimer.current);
        setPreviewOpen(false);
      }
    }
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [showingPreview]);

  return <>
    <button type="button" className={`icon-button finance-note-button${note ? ' finance-note-button--active' : ''}`}
      ref={trigger} title={note ? undefined : label} aria-label={label} aria-describedby={showingPreview ? previewId : undefined}
      onPointerEnter={(event) => { if (event.pointerType === 'mouse') showPreview(); }} onPointerLeave={scheduleClose}
      onFocus={(event) => {
        keyboardFocus.current = event.currentTarget.matches(':focus-visible');
        if (keyboardFocus.current) showPreview();
      }}
      onBlur={() => { keyboardFocus.current = false; closePreview(); }}
      onClick={() => { closePreview(); onClick(); }}>
      <NotebookPen size={14} />
      {note && <span className="finance-note-indicator" aria-hidden="true" />}
    </button>
    {showingPreview && createPortal(
      <div className="staff-internal-note-preview" id={previewId} role="tooltip" ref={preview}
        onPointerEnter={showPreview} onPointerLeave={scheduleClose}>{note}</div>,
      document.body,
    )}
  </>;
}

export default function StaffInternalNote({ assignment, onSaved, onClose }) {
  const [draft, setDraft] = useState(assignment.paymentNotes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const shiftDate = assignment.assignmentDate || assignment.event?.date;

  function close() {
    if (!busy.current) onClose();
  }

  async function save(event) {
    event.preventDefault();
    if (busy.current) return;
    const paymentNotes = normalizePaymentNotes(draft);
    if (paymentNotes === normalizePaymentNotes(assignment.paymentNotes)) {
      onClose();
      return;
    }
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await api(`/assignments/${assignment.id}/internal-note`, {
        method: 'PUT', body: JSON.stringify({ paymentNotes, collaboratorId: Number(assignment.collaboratorId) }),
      });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err.message || 'Não foi possível guardar a nota interna.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal title="Nota interna do serviço" onClose={close} preventFocusScroll>
      <form className="resource-form finance-payment-notes-form staff-internal-note-form" onSubmit={save}>
        <div className="finance-payment-notes-context">
          <span className="finance-payment-notes-context__icon" aria-hidden="true"><NotebookPen size={18} /></span>
          <div>
            <strong>{assignment.collaborator?.shortName || assignment.collaborator?.name || 'Colaborador'}</strong>
            <span>{[assignment.event?.name, shiftDate && date.format(new Date(shiftDate)), assignment.role].filter(Boolean).join(' · ')}</span>
          </div>
        </div>
        <div className="finance-payment-notes-editor">
          <textarea aria-label="Nota interna" value={draft} disabled={saving}
            placeholder="Escreve aqui a nota interna..." onChange={(event) => setDraft(event.target.value)} />
          {error && <p className="notice" role="alert">{error}</p>}
        </div>
        <footer className="form-actions form-actions--save-cancel finance-payment-notes-actions">
          {draft && <button className="secondary-button staff-internal-note-clear" type="button" disabled={saving}
            onClick={() => setDraft('')}>Limpar nota</button>}
          <button className="secondary-button" type="button" onClick={close} disabled={saving}>Cancelar</button>
          <button className="command-button" type="submit" disabled={saving}>
            <Save size={16} />{saving ? 'A guardar...' : 'Guardar nota'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
