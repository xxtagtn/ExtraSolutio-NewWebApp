import { qrPlannedSchedule } from '../../utils/qrConsultationSummary.js';

export default function QrPlannedSchedule({ service, label = 'Horário previsto' }) {
  const schedule = qrPlannedSchedule(service);
  return <div><dt>{schedule === 'A definir' ? 'Horário:' : label}</dt><dd>{schedule}</dd></div>;
}
