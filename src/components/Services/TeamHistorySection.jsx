import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';

export default function TeamHistorySection({ count, summary, openKey, children }) {
  const [open, setOpen] = useState(Boolean(openKey));
  useEffect(() => { setOpen(Boolean(openKey)); }, [openKey]);
  return <details className="service-team-history" open={open}>
    <summary onClick={(event) => { event.preventDefault(); setOpen((current) => !current); }}>
      <ChevronDown size={17} className="service-team-history-chevron" />
      <span className="service-team-history-heading">
        <strong>Registos fora da operação <span className="service-detail-role-count">{count}</span></strong>
        <small>{summary}</small>
      </span>
      <span className="service-team-history-action">{open ? 'Recolher registos' : 'Mostrar registos'}</span>
    </summary>
    {children}
  </details>;
}
