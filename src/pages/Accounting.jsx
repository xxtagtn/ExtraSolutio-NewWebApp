import {
  Banknote,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  FileSpreadsheet,
  Landmark,
  NotebookPen,
  Pencil,
  Plus,
  ReceiptText,
  TrendingUp,
  CheckCircle2,
  Hourglass,
  TriangleAlert,
  Archive,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Badge from '../components/UI/Badge.jsx';
import { clientBillingDuration, clientHourBillingLabel, clientHourBillingSummaryLabel } from '../utils/clientHourBilling.js';
import Card from '../components/UI/Card.jsx';
import CommunicationPagination from '../components/UI/CommunicationPagination.jsx';
import { clientPaymentSummary } from '../utils/clientPayment.js';
import { clientBillingAdjustment } from '../utils/clientPaymentTotal.js';
import { clientFinancialState } from '../utils/clientFinancialState.js';
import { canExportArchivedEvent, downloadArchiveEventExcel } from '../utils/archiveEventExcel.js';
import { paymentInvoiceEventIds, withInvoicePaymentCoverage } from '../../shared/invoicePaymentCoverage.js';
import { shouldShowClientPaymentAlert } from '../utils/clientPaymentAlert.js';
import { clientPaymentDeadline } from '../utils/clientPaymentDeadline.js';
import { buildClientFinanceSnapshot } from '../utils/clientFinanceSnapshot.js';
import { readClientPaymentRecord } from '../utils/clientPaymentRecord.js';
import { clientPaymentAdjustment } from '../utils/clientPaymentAdjustment.js';
import { clientReceiptTaxSummary } from '../utils/clientReceiptTax.js';
import ClientReceiptManager from '../components/Finance/ClientReceiptManager.jsx';
import Modal from '../components/UI/Modal.jsx';
import Stats from '../components/UI/Stats.jsx';
import { useApi } from '../hooks/useApi.js';
import { useAuth } from '../hooks/useAuth.jsx';
import { hasPermission, PERMISSIONS } from '../utils/accessPermissions.js';
import { api, isSessionExpiredError } from '../utils/api.js';
import {
  billingEventIdsForRow,
  billingPaymentDateForRow,
  billingStatusForRow,
  billingValueForRow,
  clientBillingRowsForActiveEvents,
  expandClientBillingRows,
  externalClientBillingRows,
  filterBillingGroupsByPeriod,
  filterInvoicesByPeriod,
  filterServicesByPeriod,
  splitClientBillingRows,
} from '../utils/clientBilling.js';
import { externalCostsTotals, normalizeExternalCosts } from '../utils/externalCosts.js';
import { isExternalOnlyService } from '../utils/externalServiceWorkflow.js';
import { eventTaxAmount } from '../utils/eventTax.js';
import { buildFinanceEventDescriptors } from '../utils/financeEventIdentity.js';
import { splitFinanceReadiness } from '../utils/financeReadiness.js';
import { date, durationHours, money } from '../utils/formatters.js';
import { decimalValue, staffPaymentHours } from '../utils/serviceFinance.js';
import { staffAssignmentCostTotal, staffAssignmentOutstandingPay, staffAssignmentPaymentBalance } from '../utils/staffPayment.js';
import { staffAdjustmentGainAmount, staffAdjustmentReduction } from '../utils/staffAdjustmentGain.js';
import { roundMoney } from '../../shared/money.js';
import StaffPaymentAmount from '../components/Finance/StaffPaymentAmount.jsx';
import StaffTravelSummary from '../components/StaffTravelSummary.jsx';
import InternalCostAmount from '../components/Finance/InternalCostAmount.jsx';
import { eventInternalCosts } from '../utils/eventInternalCosts.js';
import {
  buildClientEventReconciliation,
  buildClientFinancialSummary,
} from '../utils/clientFinancialSummary.js';
import { paginateItems } from '../utils/pagination.js';
import { readFinanceTablePageSize, saveFinanceTablePageSize } from '../utils/financeTablePageSize.js';
import {
  calculateFinancialMargin,
  isBillableEventAssignment,
} from '../utils/eventFinancialRules.js';
import { statusLabel as operationalStatusLabel } from '../utils/serviceStatus.js';
import {
  normalizeStaffAdvances,
  staffAdvancesTotal,
  staffCarAdvancesTotal,
} from '../utils/staffAdvances.js';
import {
  effectiveInvoiceDueDate,
  invoiceIsIssued,
  invoiceIsPaid,
} from '../../shared/invoiceLifecycle.js';
import { buildStaffPaymentStatusPayload } from '../utils/staffPaymentBulk.js';
import { staffPaymentLinkSelection } from '../utils/deepLinks.js';
import {
  createStaffPaymentGroupSnapshot,
  groupStaffPaymentEntries,
  restoreStaffPaymentSnapshotGroups,
  staffDebtsWithDeferredPayments,
  summarizeStaffPaymentAmounts,
} from '../utils/staffPaymentGroups.js';
import {
  assignmentWorkDateValue,
  isStaffPaymentDeferredDate,
  staffPaymentRequiresAttention,
  staffPaymentTiming,
  validatedClientScheduleLabel,
} from '../utils/staffPayment.js';
import { hasPaymentNotes, normalizePaymentNotes } from '../utils/staffPaymentNotes.js';
import {
  countStaffPaymentTabs,
  sumStaffPaymentTabs,
  STAFF_PAYMENT_WORKFLOW_TABS,
  staffPaymentSearchMatches,
  staffPaymentWorkflowTab,
} from '../utils/staffPaymentWorkflow.js';

const AREA_TABS = [
  { id: 'overview', label: 'Visão Geral' },
  { id: 'clients', label: 'Clientes' },
  { id: 'staff', label: 'Staff' },
  { id: 'margins', label: 'Margens' },
  { id: 'archive', label: 'Arquivo' },
];

const PAYMENT_STATUS = [
  { value: 'unpaid', label: 'Por pagar' },
  { value: 'validated_es', label: 'Validado ES' },
  { value: 'paid', label: 'Pago' },
  { value: 'awaiting_data', label: 'Aguardar por RV' },
  { value: 'penhorado', label: 'Penhorado' },
  { value: 'ganho', label: 'Ganho' },
];

const STAFF_PAYMENT_TABS = [
  { id: 'all', label: 'Todos os serviços', countBy: 'services' },
  ...STAFF_PAYMENT_WORKFLOW_TABS,
];

const BILLING_STATUS = [
  { value: 'pending', label: 'Pendente' },
  { value: 'partial70', label: 'Sinalização' },
  { value: 'invoiced', label: 'Faturado' },
  { value: 'paid', label: 'Pago' },
];

const INVOICE_STATUS = [
  { value: 'draft', label: 'Rascunho' },
  { value: 'issued', label: 'Emitida' },
  { value: 'paid', label: 'Paga' },
  { value: 'cancelled', label: 'Anulada' },
];

const BILLING_METHOD_LABELS = {
  unconfigured: 'Por configurar',
  prepaid: 'Pré-pagamento',
  per_event: 'Por evento',
  biweekly: 'Quinzenal',
  monthly: 'Mensal',
  custom: 'Personalizado',
};

const EXPENSE_CATEGORIES = [
  'Combustível',
  'Portagens',
  'Google Ads',
  'ChatGPT',
  'Telecomunicações',
  'Software',
  'Material escritório',
  'Vestuário',
  'Formação',
  'Outros',
];

const CLOSED_BILLING_STATUSES = new Set(['partial70', 'invoiced', 'paid']);
const MONTH_OPTIONS = [
  { value: '00', label: 'Todos os meses' },
  { value: '01', label: 'Janeiro' },
  { value: '02', label: 'Fevereiro' },
  { value: '03', label: 'Marco' },
  { value: '04', label: 'Abril' },
  { value: '05', label: 'Maio' },
  { value: '06', label: 'Junho' },
  { value: '07', label: 'Julho' },
  { value: '08', label: 'Agosto' },
  { value: '09', label: 'Setembro' },
  { value: '10', label: 'Outubro' },
  { value: '11', label: 'Novembro' },
  { value: '12', label: 'Dezembro' },
];

function num(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function monthInputValue(value = new Date()) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
}

function monthDate(month) {
  const [year, monthNumber] = String(month || monthInputValue()).split('-').map(Number);
  return new Date(year, monthNumber - 1, 1);
}

function monthLabel(month) {
  const [year, monthNumber] = String(month || monthInputValue()).split('-').map(Number);
  if (monthNumber === 0) return `Todos os meses de ${year}`;
  return new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(monthDate(month));
}

function deferredPaymentDateLabel(dateValue) {
  return dateValue.split('-').reverse().join('/');
}

function dateInputValue(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isSameMonth(value, month) {
  if (!value) return false;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return false;
  const [selectedYear, selectedMonth] = String(month || monthInputValue()).split('-').map(Number);
  if (selectedMonth === 0) return d.getFullYear() === selectedYear;
  return monthInputValue(d) === month;
}

function monthKey(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Sem data';
  return monthInputValue(d);
}

function dayDiffFromToday(value) {
  if (!value) return 0;
  const target = new Date(value);
  if (Number.isNaN(target.getTime())) return 0;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetDay = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  return Math.round((today.getTime() - targetDay.getTime()) / 86_400_000);
}

function billableAssignments(event) {
  return (event.assignments || []).filter(isBillableEventAssignment);
}

function assignmentHours(assignment) {
  return staffPaymentHours(assignment);
}

function assignmentAdvances(assignment) {
  return normalizeStaffAdvances(assignment.advancePayments);
}

function assignmentAdvanceTotal(assignment) {
  return staffAdvancesTotal(assignmentAdvances(assignment));
}

function assignmentCarAdvanceTotal(assignment) {
  return staffCarAdvancesTotal(assignmentAdvances(assignment));
}

function assignmentStaffCostTotal(assignment) {
  return staffAssignmentCostTotal(assignment);
}

function assignmentOutstandingPay(assignment) {
  return staffAssignmentOutstandingPay(assignment);
}

function adjustmentInputValue(value) {
  const parsed = decimalValue(value) || 0;
  if (parsed === 0) return '';
  return `${parsed > 0 ? '+' : ''}${parsed.toFixed(2).replace('.', ',')}`;
}

function paymentMonthMatches(assignment, period) {
  const paymentMonth = staffPaymentTiming(assignment).paymentMonth;
  if (!paymentMonth) return false;
  const [year, month] = String(period || monthInputValue()).split('-');
  if (month === '00') return paymentMonth.startsWith(`${year}-`);
  return paymentMonth === period;
}

function assignmentWorkDateInputValue(assignment) {
  return dateInputValue(assignmentWorkDateValue(assignment));
}

function staffFilterPeriodMatches(assignment, period, workDate) {
  return paymentMonthMatches(assignment, period)
    || Boolean(workDate && assignmentWorkDateInputValue(assignment) === workDate);
}

function assignmentWorkDateTimestamp(assignment) {
  const value = assignmentWorkDateValue(assignment);
  const parsed = new Date(value || 0);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

function clientRateGroupsForDay(day = {}) {
  const groups = new Map();
  for (const entry of day.entries || []) {
    const role = String(entry.role || '-').trim() || '-';
    const rate = num(entry.clientRate);
    const key = `${role.toLocaleLowerCase('pt-PT')}|${rate}`;
    const group = groups.get(key) || {
      role,
      rate,
      hours: 0,
      value: 0,
      priced: true,
      assignments: 0,
    };
    group.hours += num(entry.billableHours);
    group.value += num(entry.billableValue);
    group.priced = group.priced && Boolean(entry.hasBillableRate && rate > 0);
    group.assignments += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((left, right) => (
    left.role.localeCompare(right.role, 'pt-PT', { sensitivity: 'base' })
    || left.rate - right.rate
  ));
}

function signedMoney(value) {
  const amount = num(value);
  if (amount > 0) return `+${money.format(amount)}`;
  if (amount < 0) return `−${money.format(Math.abs(amount))}`;
  return money.format(0);
}

function eventStaffCost(event) {
  const total = billableAssignments(event).reduce((sum, assignment) => sum + assignmentStaffCostTotal({ ...assignment, event }), 0);
  if (total > 0) return total;
  return Math.max(0, num(event.totalCost) - externalCostsTotals(event.externalCosts).costAmount);
}

function eventRevenue(event) {
  return num(event.totalRevenue);
}

function eventFinancialRow(event, invoices, expenses) {
  const eventInvoices = invoices.filter((invoice) => invoiceIncludesEvent(invoice, event.id));
  const linkedExpenses = expenses.filter((expense) => Number(expense.referenceId) === Number(event.id));
  const revenue = eventRevenue(event);
  const staff = eventStaffCost(event);
  const costParts = eventInternalCosts(event, staff);
  const externalTotals = externalCostsTotals(event.externalCosts);
  const tax = eventTaxAmount(event);
  const operational = externalTotals.costAmount
    + linkedExpenses.reduce((sum, expense) => sum + num(expense.amount), 0)
    + tax;
  const { margin, marginPct } = calculateFinancialMargin(revenue, staff, operational);
  const paidByInvoice = eventInvoices.filter(invoiceIsPaid).reduce((sum, invoice) => sum + num(invoice.total), 0);
  const paidBySignal = num(event.paidAmount);
  const received = Math.max(paidByInvoice, clientPaymentSummary(event).received, paidBySignal);
  const receivable = Math.max(0, clientPaymentSummary(event).total - received);
  return {
    ...event,
    financial: {
      revenue,
      staff,
      travel: costParts.travelCost,
      costBreakdownComplete: costParts.costBreakdownComplete,
      operational,
      tax,
      margin,
      marginPct,
      received,
      receivable,
      invoiceCount: eventInvoices.length,
      hasInvoice: eventInvoices.length > 0,
      linkedExpenses,
    },
  };
}

function parseInvoiceEventIds(invoice) {
  if (invoice.eventIds) {
    try {
      return JSON.parse(invoice.eventIds).map(Number);
    } catch {
      return [];
    }
  }
  return invoice.eventId ? [Number(invoice.eventId)] : [];
}

function invoiceIncludesEvent(invoice, eventId) {
  if (invoice.status === 'cancelled') return false;
  return parseInvoiceEventIds(invoice).includes(Number(eventId));
}

function groupKeyForEvent(event, period) {
  const client = event.client || {};
  const periodic = ['monthly', 'biweekly'].includes(period.method);
  return { key: `${client.id || event.clientId}:${period.key}${periodic ? '' : `:${event.id}`}`,
    label: `${client.name || event.clientName || 'Cliente'} · ${periodic ? `${date.format(new Date(`${period.start}T12:00:00`))} - ${date.format(new Date(`${period.end}T12:00:00`))}` : event.name}`,
    issueDate: period.referenceDate ? new Date(`${period.referenceDate}T12:00:00`) : null };
}

function buildBillingGroups(events, invoices) {
  const groups = new Map();
  for (const event of events) {
    const total = eventRevenue(event);
    if (!event.clientId || !event.client?.id || !event.date || total <= 0) continue;
    if (invoices.some((invoice) => invoiceIncludesEvent(invoice, event.id))) continue;
    if (CLOSED_BILLING_STATUSES.has(String(event.billingStatus || ''))) continue;

    const method = String(event.client?.billingMethod || '').trim() || 'unconfigured';
    const finance = event.clientFinance || buildClientFinanceSnapshot(event);
    for (const period of finance.periods) {
      const info = groupKeyForEvent(event, period);
      const current = groups.get(info.key) || {
        key: info.key,
        client: event.client,
        method,
        label: info.label,
        issueDate: info.issueDate,
        events: [],
        total: 0,
      };
      current.events.push({ ...event, billingPeriod: period });
      current.total += Number(period.total || 0);
      current.allocationRequired = current.allocationRequired || period.total === null;
      groups.set(info.key, current);
    }
  }
  return [...groups.values()].sort((a, b) => new Date(a.issueDate || 0).getTime() - new Date(b.issueDate || 0).getTime());
}

function statusLabel(options, value) {
  return options.find((option) => option.value === value)?.label || value || '-';
}

function ClientFinancialEventTable({
  row,
  exportSelection,
  onManageReceipts,
  onArchiveService,
  onInvoiceStatusChange,
  clientAdjustmentDraftFor,
  onClientAdjustmentDraftChange,
  onClientAdjustmentSave,
  updatingInvoiceId,
  updatingClientAdjustmentEventId,
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canArchive = hasPermission(user, PERMISSIONS.SERVICES_UPDATE) && hasPermission(user, PERMISSIONS.FINANCE_UPDATE_PAYMENTS);
  const [selectedEventRecord, setSelectedEvent] = useState(null);
  const events = row?.events || [];
  const selectedEvent = selectedEventRecord
    ? events.find((event) => String(event.id) === String(selectedEventRecord.id) && event.billingPeriod?.key === selectedEventRecord.billingPeriod?.key) || selectedEventRecord : null;
  const eventDescriptors = buildFinanceEventDescriptors(events);
  const linkedInvoiceIds = new Set(events.map((event) => event.invoice?.id).filter(Boolean));
  const standaloneInvoices = (row?.invoices || []).filter((invoice) => !linkedInvoiceIds.has(invoice.id));

  const statusSelect = (value, options, className, disabled, onChange) => (
    <select
      className={className}
      value={value}
      disabled={disabled}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => {
        event.stopPropagation();
        onChange(event.target.value);
      }}
    >
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );

  const renderEvent = (event) => {
    const invoice = event.invoice;
    const payment = clientFinancialState(event);
    const finance = event.clientFinance || buildClientFinanceSnapshot(event);
    const part = event.billingPeriod;
    const receiptLabel = finance.paymentStatus === 'prepaid' ? finance.paymentLabel : part?.outstanding === 0 && part.total > 0 ? 'Pago' : part?.received > 0 ? 'Parcialmente pago' : finance.paymentLabel;
    const showPaymentAlert = shouldShowClientPaymentAlert(event, { payment });
    const paymentTax = clientReceiptTaxSummary(event, payment.received);
    const adjustment = clientPaymentAdjustment(event, payment.received);
    const billingAdjustment = clientBillingAdjustment(event);
    const deadline = clientPaymentDeadline(event, { payment });
    const eventStatus = operationalStatusLabel(event.status || event.operationalStatus || event.serviceStatus);
    const descriptor = eventDescriptors.get(String(event.id)) || {};
    const operationalSummary = descriptor.operationalSummary || {};
    const eventDateLabel = event.date ? date.format(new Date(event.date)) : '';
    const detailParts = [
      eventDateLabel,
      descriptor.location,
    ].filter(Boolean);
    const operationalParts = [
      operationalSummary.scheduleCount > 0
        ? `${operationalSummary.scheduleCount} ${operationalSummary.scheduleCount === 1 ? 'horário' : 'horários'}`
        : '',
      operationalSummary.collaboratorCount > 0
        ? `${operationalSummary.collaboratorCount} ${operationalSummary.collaboratorCount === 1 ? 'colaborador' : 'colaboradores'}`
        : '',
      operationalSummary.billableHours > 0
        ? `${clientBillingDuration(operationalSummary.billableHours, event)} faturadas`
        : '',
    ].filter(Boolean);

    const openEventSummary = () => setSelectedEvent(event);
    const selectable = exportSelection?.eligible.has(String(event.id));
    const selectedForExport = selectable && exportSelection.ids.has(String(event.id));

    return (
      <article
        key={`event-${event.id}-${part?.key || ''}`}
        className="finance-client-event-row"
        data-export-selected={selectedForExport || undefined}
      >
        <div className={selectable ? 'finance-client-event-name finance-client-event-name--selectable' : 'finance-client-event-name'}>
          {selectable ? <input type="checkbox" className="finance-archive-checkbox"
            aria-label={`Selecionar ${event.name || 'evento'}`} checked={selectedForExport} disabled={exportSelection.busy}
            onChange={(change) => exportSelection.toggle(String(event.id), change.target.checked)} /> : null}
          <button
            className="finance-client-event-open"
            type="button"
            aria-label={`Ver resumo de ${event.name || 'Evento/Serviço'}`}
            onClick={openEventSummary}
          >
            {event.name || 'Evento/Serviço'}
          </button>
          {event.serviceReference ? (
            <span className="finance-client-event-reference">Ref. interna: {event.serviceReference}</span>
          ) : null}
          <small className="finance-client-event-meta">
            {detailParts.join(' · ') || '-'}
          </small>
          {operationalParts.length ? (
            <small className="finance-client-event-operational">{operationalParts.join(' · ')}</small>
          ) : null}
          {part && finance.periods.length > 1 ? <small className="finance-client-event-meta">{date.format(new Date(`${part.days[0]}T12:00:00`))}{part.days[0] !== part.days.at(-1) ? ` - ${date.format(new Date(`${part.days.at(-1)}T12:00:00`))}` : ''}</small> : null}
        </div>
        <div className="finance-client-event-adjustment" onClick={(clickEvent) => clickEvent.stopPropagation()}>
          <strong>{event.displayValue === null ? 'Por repartir' : money.format(event.displayValue)}</strong>
          {invoice ? (
            <span className="muted" title="A fatura já foi emitida.">-</span>
          ) : (
            <input
              className="payment-adjustment-input finance-client-adjustment-input"
              inputMode="decimal"
              placeholder="+2,50 / -2,43"
              value={clientAdjustmentDraftFor(event)}
              disabled={updatingClientAdjustmentEventId === event.id}
              aria-label={`Ajuste de faturação de ${event.name || 'evento'}`}
              title={`Ajuste sem IVA; aplica a configuração do evento (${billingAdjustment.rate}%).`}
              onClick={(clickEvent) => clickEvent.stopPropagation()}
              onChange={(changeEvent) => onClientAdjustmentDraftChange(event.id, changeEvent.target.value)}
              onBlur={() => onClientAdjustmentSave(event)}
              onKeyDown={(keyboardEvent) => {
                if (keyboardEvent.key === 'Enter') keyboardEvent.currentTarget.blur();
              }}
            />
          )}
          {billingAdjustment.base !== 0 && <small className="finance-client-event-meta">{money.format(billingAdjustment.base)} + {money.format(billingAdjustment.tax)} IVA</small>}
        </div>
        <strong className="finance-client-received">{part?.received === null ? 'Por repartir' : money.format(part?.received ?? finance.payment.received)}</strong>
        <div className={`finance-client-outstanding${showPaymentAlert ? ' finance-client-missing' : ''}`}><strong>{part?.outstanding === null ? 'Por repartir' : money.format(part?.outstanding ?? finance.payment.outstanding)}</strong>
          {payment.missingPayment && paymentTax.outstanding && finance.periods.length < 2 ? <small>{money.format(paymentTax.outstanding.base)} + {money.format(paymentTax.outstanding.tax)} IVA</small> : null}</div>
        <div><span className="finance-client-payment-state">{finance.billingLabel}</span>
          <Badge tone={showPaymentAlert ? 'danger' : finance.paymentStatus === 'paid' ? 'success' : 'warning'}>{showPaymentAlert ? <><TriangleAlert size={13} />{finance.afterAdjustment || finance.prepaid && !finance.overdue ? 'Pagamento em falta' : 'Fatura vencida'}</> : receiptLabel}</Badge>
          {adjustment?.available ? <small className="finance-client-payment-state">Ajuste após validação de horas</small> : null}</div>
        <div className="finance-client-deadline" data-deadline-status={deadline.status}>
          {deadline.issueDate ? <small>Fat.: {date.format(new Date(`${deadline.issueDate}T12:00:00`))}</small> : null}
          <span>{deadline.dueDate ? date.format(deadline.dueDate) : '-'}</span>
          {deadline.label && deadline.status !== 'paid' ? <small>{deadline.label}</small> : null}
        </div>
        <span className="finance-client-event-status">{eventStatus}</span>
        <div className="finance-client-event-action">
          <button className="secondary-button" type="button" onClick={() => onManageReceipts(event.id)}><ReceiptText size={15} />Gerir recebimentos</button>
          {canArchive && finance.archive.needsConfirmation ? <button className="command-button" type="button" onClick={() => onArchiveService(event)}><Archive size={15} />Arquivar serviço</button> : null}
        </div>
      </article>
    );
  };

  const selectedDescriptor = selectedEvent
    ? eventDescriptors.get(String(selectedEvent.id)) || {}
    : {};
  const selectedOperationalSummary = selectedDescriptor.operationalSummary || {
    scheduleCount: 0,
    collaboratorCount: 0,
    billableHours: 0,
    scheduleGroups: [],
    days: [],
  };
  const selectedReconciliation = selectedEvent
    ? buildClientEventReconciliation(selectedEvent, selectedOperationalSummary)
    : null;
  const selectedExternalCosts = selectedEvent
    ? normalizeExternalCosts(selectedEvent.externalCosts)
    : [];
  const showEventTax = Boolean(
    selectedReconciliation?.tax > 0
    || num(selectedEvent?.vatRateSnapshot) > 0,
  );
  const minimumHoursSnapshot = num(selectedEvent?.minimumHoursSnapshot);

  return (
    <div className="finance-client-event-table">
      <div className="finance-client-event-head">
        <span>Evento/Serviço</span>
        <span>Valor total</span>
        <span>Recebido</span>
        <span>Por receber</span>
        <span>Pagamento</span>
        <span>Vencimento</span>
        <span>Estado do evento</span>
        <span>Ação</span>
      </div>
      {events.map(renderEvent)}
      {standaloneInvoices.map((invoice) => (
        <article key={`invoice-${invoice.id}`} className="finance-client-event-row finance-client-event-row--invoice">
          <div className="finance-client-event-name">
            <strong>{invoice.number || invoice.description || `Fatura #${invoice.id}`}</strong>
            <small>Fatura sem evento associado no período</small>
          </div>
          <strong>{money.format(invoice.total)}</strong>
          <strong>{money.format(invoiceIsPaid(invoice) ? invoice.total : 0)}</strong>
          <strong>{money.format(invoiceIsPaid(invoice) ? 0 : invoice.total)}</strong>
          <span><Badge tone={invoiceIsPaid(invoice) ? 'success' : 'warning'}>{statusLabel(INVOICE_STATUS, invoice.status)}</Badge></span>
          <span>{effectiveInvoiceDueDate(invoice, invoice.client) ? date.format(effectiveInvoiceDueDate(invoice, invoice.client)) : '-'}</span>
          <span className="muted">-</span>
          <div className="finance-client-event-action">
            {statusSelect(
              invoice.status || 'issued',
              INVOICE_STATUS,
              `payment-state payment-state--${invoice.status === 'paid' ? 'paid' : invoice.status === 'issued' ? 'pending' : 'awaiting_data'} finance-client-status-select`,
              updatingInvoiceId === invoice.id,
              (nextStatus) => onInvoiceStatusChange(invoice, nextStatus),
            )}
          </div>
        </article>
      ))}
      {!events.length && !standaloneInvoices.length ? <p className="muted finance-client-empty">Sem eventos ou faturas no período selecionado.</p> : null}
      {selectedEvent ? (
        <Modal title="Resumo do Evento/Serviço" size="wide" onClose={() => setSelectedEvent(null)}>
          <div className="finance-event-summary">
            <div className="finance-event-summary__heading">
              <div>
                <span className="finance-event-summary__eyebrow">Evento/Serviço</span>
                <h3>{selectedEvent.name || 'Evento/Serviço'}</h3>
              </div>
              <strong>{money.format(selectedEvent.displayValue)}</strong>
            </div>

            <div className="finance-event-summary__grid">
              <div><span>Cliente</span><strong>{selectedEvent.client?.name || selectedEvent.clientName || row?.client?.name || '-'}</strong></div>
              <div><span>Data</span><strong>{selectedEvent.date ? date.format(new Date(selectedEvent.date)) : '-'}</strong></div>
              <div><span>Local</span><strong>{selectedDescriptor.location || '-'}</strong></div>
              <div><span>Horários</span><strong>
                {selectedOperationalSummary.scheduleCount > 0
                  ? `${selectedOperationalSummary.scheduleCount} ${selectedOperationalSummary.scheduleCount === 1 ? 'horário' : 'horários'}`
                  : '-'}
              </strong></div>
              <div><span>Colaboradores</span><strong>{selectedOperationalSummary.collaboratorCount || '-'}</strong></div>
              <div><span>Horas faturadas</span><strong>
                {selectedOperationalSummary.billableHours > 0
                  ? clientBillingDuration(selectedOperationalSummary.billableHours, selectedEvent)
                  : '-'}
              </strong></div>
              <div><span>Estado do evento</span><strong>{operationalStatusLabel(selectedEvent.status || selectedEvent.operationalStatus || selectedEvent.serviceStatus)}</strong></div>
              <div><span>Faturação</span><strong>{statusLabel(BILLING_STATUS, selectedEvent.billingStatus || 'pending')}</strong></div>
              {selectedEvent.clientHourBillingMode === 'minute' ? <>
                <div><span>Cálculo das horas a faturar</span><strong>{clientHourBillingSummaryLabel([selectedEvent]) || clientHourBillingLabel(selectedEvent)}</strong></div>
                <div><span>Regra aplicada desde</span><strong>{selectedEvent.clientHourBillingEffectiveFrom ? date.format(new Date(selectedEvent.clientHourBillingEffectiveFrom)) : '-'}</strong></div>
              </> : null}
            </div>

            <section className="finance-event-schedules">
              <div className="finance-event-schedules__heading">
                <div>
                  <span className="finance-event-summary__eyebrow">Resumo dos horários</span>
                  <h4>Resumo por dia</h4>
                </div>
                <Badge tone="info">
                  {selectedOperationalSummary.days.length} {selectedOperationalSummary.days.length === 1 ? 'dia' : 'dias'}
                </Badge>
              </div>

              {selectedOperationalSummary.days.length ? (
                <div className="finance-event-schedules__list">
                  {selectedOperationalSummary.days.map((day, dayIndex) => (
                    <details key={day.workDate || 'undated'} className="finance-event-day-row">
                      <summary
                        className="finance-event-day-summary"
                        aria-controls={`finance-event-day-${selectedEvent.id}-${dayIndex}`}
                      >
                        <div className="finance-event-day-summary__date">
                          <strong>
                            {day.workDate
                              ? date.format(new Date(`${day.workDate}T12:00:00`))
                              : 'Data não registada'}
                          </strong>
                          <small>{day.collaboratorCount} {day.collaboratorCount === 1 ? 'colaborador' : 'colaboradores'}</small>
                        </div>
                        <span>{clientBillingDuration(day.billableHours, selectedEvent)} faturadas</span>
                        <div className="finance-event-day-summary__value">
                          <small>Serviços a cobrar</small>
                          <strong>{day.pricingComplete ? money.format(day.billableValue) : '-'}</strong>
                        </div>
                        <ChevronDown size={16} aria-hidden="true" />
                      </summary>
                      <div id={`finance-event-day-${selectedEvent.id}-${dayIndex}`} className="finance-event-day-details">
                        <ul className="finance-event-day-entries">
                          {day.entries.map((entry) => (
                            <li key={entry.key}>
                              <strong>{entry.collaboratorName}</strong>
                              <span>{entry.role} · {entry.validatedScheduleLabel}</span>
                              <small>
                                {entry.hasBillableRate && entry.clientRate > 0
                                  ? `${clientBillingDuration(entry.billableHours, selectedEvent)} × ${money.format(entry.clientRate)}/h = ${money.format(entry.billableValue)}`
                                  : `${clientBillingDuration(entry.billableHours, selectedEvent)} faturadas · tarifa por configurar`}
                              </small>
                            </li>
                          ))}
                        </ul>
                        {day.entries.length ? (
                          <div className="finance-event-day-pricing">
                            <strong>Horas e tarifas por função</strong>
                            <ul>
                              {clientRateGroupsForDay(day).map((group) => (
                                <li key={`${group.role}-${group.rate}`}>
                                  <span>
                                    {group.role}
                                    {group.priced
                                      ? ` · ${clientBillingDuration(group.hours, selectedEvent)} × ${money.format(group.rate)}/h`
                                      : ` · ${clientBillingDuration(group.hours, selectedEvent)} · tarifa por configurar`}
                                  </span>
                                  <strong>{group.priced ? money.format(group.value) : '-'}</strong>
                                </li>
                              ))}
                            </ul>
                            {minimumHoursSnapshot > 0 ? (
                              <p>
                                Mínimo contratual: {durationHours(minimumHoursSnapshot)} por serviço.
                                As horas faturáveis acima já respeitam este mínimo quando aplicável.
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </details>
                  ))}
                </div>
              ) : (
                <p className="muted finance-event-schedules__empty">Sem horários validados para apresentar.</p>
              )}

              <footer className="finance-event-schedules__totals">
                <span>Total colaboradores <strong>{selectedOperationalSummary.collaboratorCount}</strong></span>
                <span>Total horas faturadas <strong>{clientBillingDuration(selectedOperationalSummary.billableHours, selectedEvent)}</strong></span>
              </footer>
            </section>

            <details className="finance-event-reconciliation" aria-labelledby="finance-event-reconciliation-title" open>
              <summary className="finance-event-reconciliation__heading">
                <div>
                  <span className="finance-event-summary__eyebrow">Reconciliação financeira</span>
                  <h4 id="finance-event-reconciliation-title">Composição do total do evento</h4>
                  <p>Valores apresentados conforme a origem e o âmbito em que estão registados.</p>
                </div>
                <Badge tone="info">Total atual</Badge>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>

              <div className="finance-event-reconciliation__grid">
                <div className="finance-event-reconciliation__components">
                  <div className="finance-event-reconciliation__component">
                    <div>
                      <strong>Serviços detalhados por dia</strong>
                      <small>
                        {selectedReconciliation.dailyPricingComplete
                          ? 'Soma dos subtotais diários, agrupados por função e tarifa.'
                          : 'Soma das tarifas identificáveis nos horários; qualquer diferença fica discriminada abaixo.'}
                      </small>
                    </div>
                    <strong>{money.format(selectedReconciliation.dailyServiceSubtotal)}</strong>
                  </div>

                  {selectedEvent.travelExpenseEnabled ? (
                    <div className="finance-event-reconciliation__component">
                      <div>
                        <strong>Deslocação faturável ao cliente</strong>
                        <small>Valor do evento; separado da compensação de deslocação do staff.</small>
                        <span className="finance-event-reconciliation__scope">Evento</span>
                      </div>
                      <strong>{signedMoney(selectedReconciliation.travel)}</strong>
                    </div>
                  ) : null}

                  {selectedExternalCosts.length || selectedReconciliation.externalCharge > 0 ? (
                    <div className="finance-event-reconciliation__component">
                      <div>
                        <strong>Extras faturáveis</strong>
                        {selectedExternalCosts.length ? (
                          <small>
                            {selectedExternalCosts.map((cost) => (
                              `${cost.type || cost.description || 'Extra'}: ${money.format(cost.chargeAmount)}`
                            )).join(' · ')}
                          </small>
                        ) : <small>Extras associados ao evento.</small>}
                        <span className="finance-event-reconciliation__scope">Evento</span>
                      </div>
                      <strong>{signedMoney(selectedReconciliation.externalCharge)}</strong>
                    </div>
                  ) : null}

                  {showEventTax ? (
                    <div className="finance-event-reconciliation__component">
                      <div>
                        <strong>IVA / impostos</strong>
                        <small>Valor registado para o evento e extras, conforme a configuração fiscal.</small>
                        <span className="finance-event-reconciliation__scope">Evento</span>
                      </div>
                      <strong>{signedMoney(selectedReconciliation.tax)}</strong>
                    </div>
                  ) : null}

                  {Math.abs(selectedReconciliation.adjustment) >= 0.01 ? (
                    <div className="finance-event-reconciliation__component">
                      <div>
                        <strong>Ajuste de faturação</strong>
                        <small>Diferença aplicada ao valor apresentado no Financeiro.</small>
                        <span className="finance-event-reconciliation__scope">Evento</span>
                      </div>
                      <strong className={selectedReconciliation.adjustment < 0 ? 'is-negative' : ''}>
                        {signedMoney(selectedReconciliation.adjustment)}
                      </strong>
                    </div>
                  ) : null}

                  {Math.abs(selectedReconciliation.undiscriminated) >= 0.01 ? (
                    <div className="finance-event-reconciliation__component finance-event-reconciliation__component--unmapped">
                      <div>
                        <strong>Valor sem detalhe nestas linhas</strong>
                        <small>
                          Diferença necessária para reconciliar os componentes visíveis com o total guardado.
                          Pode refletir necessidades ainda sem atribuição, funções/tarifas em falta ou totais históricos sem decomposição.
                        </small>
                      </div>
                      <strong className={selectedReconciliation.undiscriminated < 0 ? 'is-negative' : ''}>
                        {signedMoney(selectedReconciliation.undiscriminated)}
                      </strong>
                    </div>
                  ) : null}
                </div>

                <aside className="finance-event-reconciliation__total">
                  <strong>Reconciliação</strong>
                  <div>
                    <span>Serviços por dia</span>
                    <strong>{money.format(selectedReconciliation.dailyServiceSubtotal)}</strong>
                  </div>
                  {selectedEvent.travelExpenseEnabled ? (
                    <div><span>Deslocação</span><strong>{signedMoney(selectedReconciliation.travel)}</strong></div>
                  ) : null}
                  {selectedExternalCosts.length || selectedReconciliation.externalCharge > 0 ? (
                    <div><span>Extras</span><strong>{signedMoney(selectedReconciliation.externalCharge)}</strong></div>
                  ) : null}
                  {showEventTax ? (
                    <div><span>IVA / impostos</span><strong>{signedMoney(selectedReconciliation.tax)}</strong></div>
                  ) : null}
                  {Math.abs(selectedReconciliation.adjustment) >= 0.01 ? (
                    <div>
                      <span>Ajuste</span>
                      <strong className={selectedReconciliation.adjustment < 0 ? 'is-negative' : ''}>
                        {signedMoney(selectedReconciliation.adjustment)}
                      </strong>
                    </div>
                  ) : null}
                  {Math.abs(selectedReconciliation.undiscriminated) >= 0.01 ? (
                    <div>
                      <span>Sem detalhe</span>
                      <strong className={selectedReconciliation.undiscriminated < 0 ? 'is-negative' : ''}>
                        {signedMoney(selectedReconciliation.undiscriminated)}
                      </strong>
                    </div>
                  ) : null}
                  <div className="finance-event-reconciliation__grand-total">
                    <span>Total do evento</span>
                    <strong>{money.format(selectedReconciliation.total)}</strong>
                  </div>
                </aside>
              </div>

              <p className="finance-event-reconciliation__note">
                <span aria-hidden="true">i</span>
                Deslocações, extras e ajustes sem uma data própria mantêm-se ao nível do evento;
                não são distribuídos artificialmente pelos dias.
              </p>
            </details>

            <footer className="finance-event-summary__actions">
              <button className="secondary-button" type="button" onClick={() => setSelectedEvent(null)}>Fechar</button>
              <button className="command-button" type="button" onClick={() => navigate(`/services/${selectedEvent.id}`)}>
                Abrir Evento/Serviço
              </button>
            </footer>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function ClientSummaryAmount({ total, base, pending, rounding = 0 }) {
  if (pending) return <strong>Por repartir</strong>;
  return <div className="finance-client-amount">
    <strong title={base == null ? 'Sem IVA por discriminar' : 'Sem IVA'}
      aria-label={base == null ? 'Valor sem IVA por discriminar' : `${money.format(base)} sem IVA`}>
      {base == null ? '—' : money.format(base)}
    </strong>
    <small title={rounding ? `IVA apurado por período de faturação. Arredondamento face aos serviços: ${signedMoney(rounding)}.` : undefined}>{money.format(total)} c/ IVA</small>
  </div>;
}

function ClientFinancialWorkspace({
  rows,
  period,
  canExport,
  onManageReceipts,
  onArchiveService,
  options,
  selectedClientKey,
  onClientChange,
  expandedClientKey,
  onToggleClient,
  onInvoiceStatusChange,
  clientAdjustmentDraftFor,
  onClientAdjustmentDraftChange,
  onClientAdjustmentSave,
  updatingInvoiceId,
  updatingClientAdjustmentEventId,
}) {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => readFinanceTablePageSize(user?.id, 'clients'));
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  useEffect(() => {
    setSelecting(false);
    setSelectedIds(new Set());
    setExportError('');
  }, [period, selectedClientKey]);
  const visibleRows = selectedClientKey === 'all'
    ? rows
    : rows.filter((row) => row.key === selectedClientKey);
  const pagination = paginateItems(visibleRows, page, pageSize);
  useEffect(() => { setPage(pagination.currentPage); }, [pagination.currentPage]);
  useEffect(() => { setPage(1); }, [period, selectedClientKey, pageSize]);
  const eligible = new Map();
  if (canExport) for (const row of visibleRows) {
    for (const event of row.events) {
      const id = String(event.id);
      if (event.id != null && !eligible.has(id)) eligible.set(id, event);
    }
  }
  const selectedEvents = selecting ? [...selectedIds].map((id) => eligible.get(id)).filter(Boolean) : [];
  function cancelExportSelection() {
    setSelecting(false);
    setSelectedIds(new Set());
    setExportError('');
  }
  const exportSelection = selecting && canExport ? {
    eligible, ids: selectedIds, busy: exportBusy,
    toggle(id, checked) {
      setExportError('');
      setSelectedIds((previous) => {
        const next = new Set(previous);
        if (checked) next.add(id); else next.delete(id);
        return next;
      });
    },
  } : undefined;
  async function exportSelectedEvents() {
    if (exportBusy || !selectedEvents.length) return;
    setExportError('');
    setExportBusy(true);
    try {
      await downloadArchiveEventExcel(selectedEvents, { archived: false });
    } catch {
      setExportError('Não foi possível exportar o resumo Excel. Tenta novamente.');
    } finally {
      setExportBusy(false);
    }
  }
  const selectedOption = options.find((option) => option.key === selectedClientKey);
  const selectedRow = selectedClientKey === 'all'
    ? null
    : visibleRows[0] || {
      key: selectedClientKey,
      clientName: selectedOption?.label || 'Cliente',
      eventCount: 0,
      pendingBilling: 0,
      pendingBillingBase: 0,
      adjustments: 0,
      billedOpen: 0,
      received: 0,
      total: 0,
      totalBase: 0,
      events: [],
      invoices: [],
    };
  const totals = visibleRows.reduce((summary, row) => ({
    events: summary.events + row.eventCount,
    pendingBilling: summary.pendingBilling + row.pendingBilling,
    pendingBillingBase: summary.pendingBillingBase == null || row.pendingBillingBase == null ? null : summary.pendingBillingBase + row.pendingBillingBase,
    adjustments: summary.adjustments + row.adjustments,
    billedOpen: summary.billedOpen + row.billedOpen,
    received: summary.received + row.received,
    total: summary.total + row.total,
    totalBase: summary.totalBase == null || row.totalBase == null ? null : summary.totalBase + row.totalBase,
    billingVatRounding: summary.billingVatRounding + (row.billingVatRounding || 0),
  }), { events: 0, pendingBilling: 0, pendingBillingBase: 0, adjustments: 0, billedOpen: 0, received: 0, total: 0, totalBase: 0, billingVatRounding: 0 });
  const hasPendingAllocation = visibleRows.some((row) => row.allocationRequired);
  const periodValue = (value, pending = hasPendingAllocation) => pending ? 'Por repartir' : money.format(value);

  return (
    <section className="finance-client-workspace">
      <div className="finance-client-workspace-heading">
        <div>
          <strong>Resumo por cliente</strong>
          <small>{selectedClientKey === 'all' ? 'Todos os clientes do período selecionado' : 'Eventos e faturação do cliente selecionado'}</small>
        </div>
        <div className="finance-client-heading-controls">
          <label className="finance-client-filter">
            <span>Cliente</span>
            <select value={selectedClientKey} onChange={(event) => onClientChange(event.target.value)}>
              <option value="all">Todos os clientes</option>
              {options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
          </label>
          {eligible.size > 0 && (!selecting || !selectedEvents.length) ? (
            <button type="button" className="secondary-button" aria-pressed={selecting}
              onClick={() => { if (selecting) cancelExportSelection(); else setSelecting(true); }}>
              <FileSpreadsheet size={15} aria-hidden="true" />{selecting ? 'Cancelar seleção' : 'Selecionar eventos'}
            </button>
          ) : null}
        </div>
      </div>

      <div className="finance-client-summary-grid">
        <div className="finance-client-summary-card"><span>Eventos/Serviços</span><strong>{totals.events}</strong></div>
        <div className="finance-client-summary-card finance-client-summary-card--pending"><span>Por faturar</span><ClientSummaryAmount total={totals.pendingBilling} base={totals.pendingBillingBase} pending={hasPendingAllocation} rounding={totals.billingVatRounding} /></div>
        <div className="finance-client-summary-card"><span>Ajustes</span><strong>{money.format(totals.adjustments)}</strong></div>
        <div className="finance-client-summary-card finance-client-summary-card--open"><span>Faturado em aberto</span><strong>{periodValue(totals.billedOpen)}</strong></div>
        <div className="finance-client-summary-card finance-client-summary-card--received"><span>Recebido</span><strong>{periodValue(totals.received)}</strong></div>
        <div className="finance-client-summary-card finance-client-summary-card--total"><span>Total do período</span><ClientSummaryAmount total={totals.total} base={totals.totalBase} pending={hasPendingAllocation} rounding={totals.billingVatRounding} /></div>
      </div>

      {selectedEvents.length > 0 ? <div className="finance-archive-selection finance-client-export-selection">
        <strong aria-live="polite">{selectedEvents.length === 1 ? '1 evento selecionado' : `${selectedEvents.length} eventos selecionados`}</strong>
        <div className="finance-archive-actions">
          <button type="button" className="secondary-button" onClick={cancelExportSelection} disabled={exportBusy}>Cancelar</button>
          <button type="button" className="command-button" title="Exportar os eventos completos em Excel" onClick={exportSelectedEvents} disabled={exportBusy}>
            <FileSpreadsheet size={15} aria-hidden="true" />
            {exportBusy ? 'A exportar...' : selectedEvents.length === 1 ? 'Exportar 1 evento' : `Exportar ${selectedEvents.length} eventos`}
          </button>
        </div>
      </div> : null}
      {exportError ? <p role="alert">{exportError}</p> : null}

      {selectedRow ? (
        <section className="finance-client-selected-detail">
          <header>
            <div><strong>{selectedRow.clientName}</strong><small>{selectedRow.eventCount} evento(s)/serviço(s) incluído(s)</small></div>
          </header>
          <ClientFinancialEventTable
            row={selectedRow}
            exportSelection={exportSelection}
            onManageReceipts={onManageReceipts}
            onArchiveService={onArchiveService}
            onInvoiceStatusChange={onInvoiceStatusChange}
            clientAdjustmentDraftFor={clientAdjustmentDraftFor}
            onClientAdjustmentDraftChange={onClientAdjustmentDraftChange}
            onClientAdjustmentSave={onClientAdjustmentSave}
            updatingInvoiceId={updatingInvoiceId}
            updatingClientAdjustmentEventId={updatingClientAdjustmentEventId}
          />
        </section>
      ) : (
        <div className="finance-client-financial-table">
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Eventos/Serviços</th>
                <th>Por faturar</th>
                <th>Ajustes</th>
                <th>Faturado em aberto</th>
                <th>Recebido</th>
                <th>Total do período</th>
              </tr>
            </thead>
            <tbody>
              {pagination.items.map((row) => {
                const isExpanded = expandedClientKey === row.key;
                return (
                  <Fragment key={row.key}>
                    <tr
                      className="finance-client-summary-row"
                      tabIndex={0}
                      role="button"
                      onClick={() => onToggleClient(row.key)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          onToggleClient(row.key);
                        }
                      }}
                    >
                      <td data-label="Cliente"><span className="finance-client-summary-name">{isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}<strong>{row.clientName}</strong>{clientHourBillingSummaryLabel(row.events) ? <Badge tone="info">{clientHourBillingSummaryLabel(row.events)}</Badge> : null}</span></td>
                      <td data-label="Eventos/Serviços">{row.eventCount}</td>
                      <td data-label="Por faturar"><ClientSummaryAmount total={row.pendingBilling} base={row.pendingBillingBase} pending={row.allocationRequired} rounding={row.billingVatRounding} /></td>
                      <td data-label="Ajustes">{money.format(row.adjustments)}</td>
                      <td data-label="Faturado em aberto">{periodValue(row.billedOpen, row.allocationRequired)}</td>
                      <td data-label="Recebido">{periodValue(row.received, row.allocationRequired)}</td>
                      <td data-label="Total do período"><ClientSummaryAmount total={row.total} base={row.totalBase} pending={row.allocationRequired} rounding={row.billingVatRounding} /></td>
                    </tr>
                    {isExpanded ? (
                      <tr className="finance-client-summary-detail-row">
                        <td colSpan={7}>
                          <ClientFinancialEventTable
                            row={row}
                            exportSelection={exportSelection}
                            onManageReceipts={onManageReceipts}
                              onArchiveService={onArchiveService}
                            onInvoiceStatusChange={onInvoiceStatusChange}
                            clientAdjustmentDraftFor={clientAdjustmentDraftFor}
                            onClientAdjustmentDraftChange={onClientAdjustmentDraftChange}
                            onClientAdjustmentSave={onClientAdjustmentSave}
                            updatingInvoiceId={updatingInvoiceId}
                            updatingClientAdjustmentEventId={updatingClientAdjustmentEventId}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {!visibleRows.length ? <p className="muted finance-client-empty">Sem clientes com movimentos no período selecionado.</p> : null}
        </div>
      )}
      {!selectedRow && visibleRows.length > 0 ? (
        <CommunicationPagination
          label="Paginação dos clientes no Financeiro"
          payload={{ total: pagination.totalItems, totalPages: pagination.totalPages, page: pagination.currentPage }}
          page={pagination.currentPage}
          pageSize={pageSize}
          loading={false}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(saveFinanceTablePageSize(user?.id, 'clients', size));
            setPage(1);
          }}
        />
      ) : null}
    </section>
  );
}

function emptyExpense() {
  return {
    date: todayIso(),
    supplier: '',
    category: 'Outros',
    amount: '',
    vatAmount: '',
    referenceId: '',
    description: '',
    documentName: '',
    documentData: '',
    sentToAccountant: false,
  };
}

function topItems(items, count = 5) {
  return items.slice(0, count);
}

export default function Accounting() {
  const { user } = useAuth();
  const canExportFinance = hasPermission(user, PERMISSIONS.FINANCE_EXPORT) && hasPermission(user, PERMISSIONS.FINANCE_VIEW_VALUES);
  const canDesignateStaffGain = hasPermission(user, PERMISSIONS.FINANCE_UPDATE_PAYMENTS)
    && hasPermission(user, PERMISSIONS.FINANCE_VIEW_VALUES);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: services, loading, error, reload } = useApi('/services', [], { revalidateOnFocus: true });
  const { data: invoices, reload: reloadInvoices } = useApi('/invoices', []);
  const { data: clients } = useApi('/clients', []);
  const { data: transactions, reload: reloadTransactions } = useApi('/transactions', []);
  const [activeArea, setActiveArea] = useState(() => {
    const area = searchParams.get('area');
    return AREA_TABS.some((tab) => tab.id === area) ? area : 'overview';
  });
  const [selectedMonth, setSelectedMonth] = useState(() => monthInputValue());
  const [selectedFinanceClientKey, setSelectedFinanceClientKey] = useState('all');
  const [expandedFinanceClientKey, setExpandedFinanceClientKey] = useState(null);
  const [managedEventId, setManagedEventId] = useState(null);
  const [archiveMonth, setArchiveMonth] = useState(() => `${new Date().getFullYear()}-00`);
  const [archiveClientId, setArchiveClientId] = useState('all');
  const [archivePage, setArchivePage] = useState(1);
  const [archivePageSize, setArchivePageSize] = useState(() => readFinanceTablePageSize(user?.id, 'archive'));
  const [staffFilters, setStaffFilters] = useState({ eventId: 'all', collaboratorId: 'all', date: '' });
  const [staffPaymentTab, setStaffPaymentTab] = useState('unpaid');
  const [staffPaymentSearch, setStaffPaymentSearch] = useState('');
  const [staffPaymentPage, setStaffPaymentPage] = useState(1);
  const [staffPaymentPageSize, setStaffPaymentPageSize] = useState('10');
  const [expandedStaffPaymentGroupKey, setExpandedStaffPaymentGroupKey] = useState(null);
  const [staffPaymentPresentationSnapshot, setStaffPaymentPresentationSnapshot] = useState(null);
  const [pendingStaffAssignmentLink, setPendingStaffAssignmentLink] = useState('');
  const [staffPaymentDrafts, setStaffPaymentDrafts] = useState({});
  const [selectedStaffPaymentIds, setSelectedStaffPaymentIds] = useState([]);
  const [bulkPaymentStatus, setBulkPaymentStatus] = useState('paid');
  const [bulkPaymentDate, setBulkPaymentDate] = useState(todayIso());
  const [bulkUpdatingPayments, setBulkUpdatingPayments] = useState(false);
  const [paymentNotesAssignment, setPaymentNotesAssignment] = useState(null);
  const [paymentDeferral, setPaymentDeferral] = useState(null);
  const [paymentDeferralSaving, setPaymentDeferralSaving] = useState(false);
  const [paymentDeferralError, setPaymentDeferralError] = useState('');
  const [paymentDeferralNotice, setPaymentDeferralNotice] = useState('');
  const [staffAdjustment, setStaffAdjustment] = useState(null);
  const [savingStaffAdjustment, setSavingStaffAdjustment] = useState(false);
  const [staffAdjustmentError, setStaffAdjustmentError] = useState('');
  const [paymentNotesDraft, setPaymentNotesDraft] = useState('');
  const [paymentNotesOverrides, setPaymentNotesOverrides] = useState({});
  const [savingPaymentNotes, setSavingPaymentNotes] = useState(false);
  const [expandedEventId, setExpandedEventId] = useState(null);
  const [expandedClientId, setExpandedClientId] = useState(null);
  const [expandedArchiveClientId, setExpandedArchiveClientId] = useState(null);
  const [archiveSelection, setArchiveSelection] = useState(() => new Set());
  const [archiveExportBusy, setArchiveExportBusy] = useState(false);
  const [archiveExportError, setArchiveExportError] = useState('');
  const [updatingAssignmentId, setUpdatingAssignmentId] = useState(null);
  const [updatingInvoiceId, setUpdatingInvoiceId] = useState(null);
  const [updatingEventId, setUpdatingEventId] = useState(null);
  const [clientAdjustmentDrafts, setClientAdjustmentDrafts] = useState({});
  const [updatingClientAdjustmentEventId, setUpdatingClientAdjustmentEventId] = useState(null);
  const [expenseForm, setExpenseForm] = useState(emptyExpense());
  const [expenseError, setExpenseError] = useState('');
  const [savingExpense, setSavingExpense] = useState(false);
  const [bankBalance, setBankBalance] = useState('');
  const [savingBankBalance, setSavingBankBalance] = useState(false);
  const [selectedYear, selectedMonthNumber] = String(selectedMonth || monthInputValue()).split('-');
  const [archiveYear, archiveMonthNumber] = String(archiveMonth || `${new Date().getFullYear()}-00`).split('-');

  useEffect(() => {
    const area = searchParams.get('area');
    if (AREA_TABS.some((tab) => tab.id === area) && area !== activeArea) {
      setActiveArea(area);
    }
  }, [activeArea, searchParams]);

  useEffect(() => {
    const eventId = searchParams.get('eventId');
    const invoiceId = searchParams.get('invoiceId');
    if (!eventId && !invoiceId) return;

    if (eventId) {
      const event = services.find((item) => String(item.id) === String(eventId));
      if (event?.date) setSelectedMonth(monthInputValue(new Date(event.date)));
    }

    if (invoiceId) {
      const invoice = invoices.find((item) => String(item.id) === String(invoiceId));
      const invoiceDate = invoice?.issueDate || invoice?.dueDate || invoice?.createdAt;
      if (invoiceDate) setSelectedMonth(monthInputValue(new Date(invoiceDate)));
    }
  }, [invoices, searchParams, services]);

  function selectArea(area) {
    setActiveArea(area);
    const nextParams = new window.URLSearchParams(searchParams);
    if (area === 'overview') nextParams.delete('area');
    else nextParams.set('area', area);
    setSearchParams(nextParams, { replace: true });
  }

  const { readyEvents: financeServices, forecastEvents: forecastServices } = useMemo(
    () => splitFinanceReadiness(services),
    [services],
  );

  const expenses = useMemo(
    () => (transactions || []).filter((transaction) => transaction.type === 'expense'),
    [transactions],
  );

  const latestBankBalance = useMemo(
    () => [...(transactions || [])]
      .filter((transaction) => transaction.type === 'treasury_balance' && transaction.category === 'bank_balance')
      .sort((a, b) => new Date(b.date || b.createdAt).getTime() - new Date(a.date || a.createdAt).getTime())[0],
    [transactions],
  );

  useEffect(() => {
    if (latestBankBalance) setBankBalance(String(num(latestBankBalance.amount)));
  }, [latestBankBalance]);

  const currentMonthInvoices = useMemo(
    () => invoices.filter((invoice) => isSameMonth(invoice.issueDate, selectedMonth)),
    [invoices, selectedMonth],
  );

  const currentMonthExpenses = useMemo(
    () => expenses.filter((expense) => isSameMonth(expense.date, selectedMonth)),
    [expenses, selectedMonth],
  );

  const yearOptions = useMemo(() => {
    const years = new Set([String(new Date().getFullYear())]);
    if (selectedYear) years.add(selectedYear);
    for (const event of services) {
      if (event?.date) years.add(String(new Date(event.date).getFullYear()));
      for (const assignment of billableAssignments(event)) {
        const paymentMonth = staffPaymentTiming({ ...assignment, event }).paymentMonth;
        if (paymentMonth) years.add(paymentMonth.slice(0, 4));
      }
    }
    for (const invoice of invoices) {
      if (invoice?.issueDate) years.add(String(new Date(invoice.issueDate).getFullYear()));
    }
    for (const expense of expenses) {
      if (expense?.date) years.add(String(new Date(expense.date).getFullYear()));
    }
    return [...years].sort((a, b) => Number(b) - Number(a));
  }, [services, invoices, expenses, selectedYear]);

  const eventRows = useMemo(
    () => financeServices.map((event) => eventFinancialRow(event, invoices, expenses)),
    [financeServices, invoices, expenses],
  );

  const forecastEventRows = useMemo(
    () => forecastServices.map((event) => eventFinancialRow(event, invoices, expenses)),
    [forecastServices, invoices, expenses],
  );

  const currentEventRows = useMemo(
    () => filterServicesByPeriod(eventRows, selectedMonth),
    [eventRows, selectedMonth],
  );

  const currentForecastEventRows = useMemo(
    () => filterServicesByPeriod(forecastEventRows, selectedMonth),
    [forecastEventRows, selectedMonth],
  );

  const billingGroups = useMemo(
    () => buildBillingGroups(financeServices, invoices),
    [financeServices, invoices],
  );

  const forecastBillingGroups = useMemo(
    () => buildBillingGroups(forecastEventRows, invoices),
    [forecastEventRows, invoices],
  );

  const currentBillingGroups = useMemo(
    () => filterBillingGroupsByPeriod(billingGroups, selectedMonth),
    [billingGroups, selectedMonth],
  );

  const currentForecastBillingGroups = useMemo(
    () => filterBillingGroupsByPeriod(forecastBillingGroups, selectedMonth),
    [forecastBillingGroups, selectedMonth],
  );

  const dashboard = useMemo(() => {
    const issued = currentMonthInvoices
      .filter(invoiceIsIssued)
      .reduce((sum, invoice) => sum + num(invoice.total), 0);
    const received = currentEventRows.reduce((sum, event) => sum + event.financial.received, 0);
    const staff = currentEventRows.reduce((sum, event) => sum + event.financial.staff, 0);
    const operational = currentMonthExpenses.reduce((sum, expense) => sum + num(expense.amount), 0);
    const vatLiquidated = currentMonthInvoices.filter(invoiceIsIssued).reduce((sum, invoice) => sum + num(invoice.taxAmount), 0);
    const vatSupported = currentMonthExpenses.reduce((sum, expense) => sum + num(expense.vatAmount), 0);
    return {
      issued,
      received,
      staff,
      operational,
      provisionalResult: received - staff - operational,
      vatLiquidated,
      vatSupported,
      vatEstimated: vatLiquidated - vatSupported,
    };
  }, [currentMonthInvoices, currentEventRows, currentMonthExpenses]);

  const buildClientRowsForPeriod = useCallback((period, sourceEventRows = eventRows, sourceBillingGroups = billingGroups) => {
    const periodEventRows = filterServicesByPeriod(sourceEventRows, period);
    const regularEventRows = periodEventRows.filter((event) => !isExternalOnlyService(event));

    const registeredClientRows = clients.flatMap((client) => {
      const clientInvoices = invoices.filter((invoice) => Number(invoice.clientId) === Number(client.id));
      const periodInvoices = filterInvoicesByPeriod(clientInvoices, period);
      const issuedInvoices = periodInvoices.filter(invoiceIsIssued);
      const unpaidInvoices = issuedInvoices.filter((invoice) => !invoiceIsPaid(invoice));
      const clientGroups = filterBillingGroupsByPeriod(
        sourceBillingGroups.filter((group) => Number(group.client?.id) === Number(client.id)).map((group) => {
          const events = group.events.filter((event) => !isExternalOnlyService(event));
          return events.length === group.events.length ? group : { ...group, events,
            total: events.reduce((sum, event) => sum + eventRevenue(event), 0) };
        }).filter((group) => group.events.length),
        period,
      );
      const overdue = unpaidInvoices
        .map((invoice) => {
          const dueDate = effectiveInvoiceDueDate(invoice, client);
          return { invoice, dueDate, days: dueDate ? dayDiffFromToday(dueDate) : 0 };
        })
        .filter((item) => item.days > 0)
        .sort((a, b) => b.days - a.days)[0];
      const invoiceDebt = unpaidInvoices.reduce((sum, invoice) => sum + num(invoice.total), 0);
      const pendingBilling = clientGroups.reduce((sum, group) => sum + num(group.total), 0);
      const nonInvoicedServices = regularEventRows
        .filter((event) => Number(event.clientId) === Number(client.id) && !event.financial.hasInvoice)
        .sort((a, b) => new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime());
      const actionableService = nonInvoicedServices[0] || null;
      const totalOpen = invoiceDebt + pendingBilling;
      const actionableInvoice = unpaidInvoices
        .sort((a, b) => new Date(a.issueDate || 0).getTime() - new Date(b.issueDate || 0).getTime())[0] || null;
      const nextDueDate = unpaidInvoices
        .map((invoice) => effectiveInvoiceDueDate(invoice, client))
        .filter(Boolean)
        .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0] || null;
      const clientRow = {
        ...client,
        invoices: issuedInvoices
          .sort((a, b) => new Date(b.issueDate || 0).getTime() - new Date(a.issueDate || 0).getTime()),
        billingGroups: clientGroups,
        nonInvoicedServices,
        actionableInvoice,
        actionableService,
        invoicesCount: issuedInvoices.length,
        invoiceDebt,
        pendingBilling,
        billedOpen: invoiceDebt,
        totalOpen,
        overdueDays: overdue?.days || 0,
        nextDueDate,
      };
      return expandClientBillingRows(clientRow, { overdueDaysFromDate: dayDiffFromToday });
    });

    const unregisteredEventRows = regularEventRows
      .filter((event) => !event.clientId && String(event.clientName || '').trim())
      .map((event) => {
        const displayName = String(event.clientName).trim();
        const revenue = num(event.financial?.revenue);
        const pendingBilling = revenue;
        const pseudoClient = {
          id: `unregistered-${event.id}`,
          name: displayName,
          billingMethod: '',
          paymentTerm: '',
        };
        const group = {
          key: `unregistered:unconfigured:${event.id}`,
          client: pseudoClient,
          method: 'unconfigured',
          label: `${displayName} · ${event.name || 'Evento/Serviço'}`,
          issueDate: null,
          dueDate: null,
          events: [event],
          total: pendingBilling,
        };

        return {
          ...pseudoClient,
          isUnregisteredClient: true,
          rowId: `unregistered-event:${event.id}`,
          invoices: [],
          billingGroups: [group],
          nonInvoicedServices: [event],
          actionableInvoice: null,
          actionableService: event,
          invoicesCount: 0,
          invoiceDebt: 0,
          pendingBilling,
          billedOpen: 0,
          totalOpen: pendingBilling,
          overdueDays: 0,
          nextDueDate: null,
        };
      });

    const invoicedEventRows = invoices.filter(invoiceIsIssued).flatMap((invoice) => {
      const linked = regularEventRows.filter((event) => invoiceIncludesEvent(invoice, event.id));
      if (!linked.length) return [];
      const client = clients.find((item) => Number(item.id) === Number(invoice.clientId)) || linked[0].client || {};
      return [{ ...client, rowId: `invoice-events:${invoice.id}`, invoices: [invoice], billingGroups: [],
        nonInvoicedServices: linked.map((event) => ({ ...event, invoices: [invoice] })),
        actionableInvoice: invoice, actionableService: linked[0], invoicesCount: 1, invoiceDebt: invoiceIsPaid(invoice) ? 0 : num(invoice.total),
        pendingBilling: 0, totalOpen: invoiceIsPaid(invoice) ? 0 : num(invoice.total), nextDueDate: effectiveInvoiceDueDate(invoice, client) }];
    });
    return [...registeredClientRows, ...unregisteredEventRows, ...invoicedEventRows, ...externalClientBillingRows(periodEventRows, invoices)].sort((a, b) => {
      const aDate = a.nextDueDate ? new Date(a.nextDueDate).getTime() : Number.POSITIVE_INFINITY;
      const bDate = b.nextDueDate ? new Date(b.nextDueDate).getTime() : Number.POSITIVE_INFINITY;
      const dateDiff = aDate - bDate;
      if (dateDiff) return dateDiff;
      return b.totalOpen - a.totalOpen;
    });
  }, [billingGroups, clients, eventRows, invoices]);

  const selectedPeriodClientRows = useMemo(
    () => buildClientRowsForPeriod(selectedMonth),
    [buildClientRowsForPeriod, selectedMonth],
  );

  const selectedForecastClientRows = useMemo(
    () => buildClientRowsForPeriod(selectedMonth, forecastEventRows, forecastBillingGroups),
    [buildClientRowsForPeriod, forecastBillingGroups, forecastEventRows, selectedMonth],
  );

  const { activeRows: activeClientRows } = useMemo(
    () => splitClientBillingRows(selectedPeriodClientRows),
    [selectedPeriodClientRows],
  );

  const { activeRows: activeForecastClientRows } = useMemo(
    () => splitClientBillingRows(selectedForecastClientRows),
    [selectedForecastClientRows],
  );

  const clientRows = useMemo(
    () => clientBillingRowsForActiveEvents(activeClientRows),
    [activeClientRows],
  );

  useEffect(() => {
    if (activeArea !== 'clients') return;

    const eventId = searchParams.get('eventId');
    const invoiceId = searchParams.get('invoiceId');
    if (!eventId && !invoiceId) return;

    const targetRow = clientRows.find((row) => {
      if (eventId) {
        if (billingEventIdsForRow(row).some((id) => String(id) === String(eventId))) return true;
        if ((row.nonInvoicedServices || []).some((event) => String(event.id) === String(eventId))) return true;
      }
      if (invoiceId && (row.invoices || []).some((invoice) => String(invoice.id) === String(invoiceId))) return true;
      return false;
    });

    if (targetRow) setExpandedClientId(targetRow.rowId || targetRow.id);
  }, [activeArea, clientRows, searchParams]);

  const forecastClientRows = useMemo(
    () => clientBillingRowsForActiveEvents(activeForecastClientRows),
    [activeForecastClientRows],
  );

  const archivePeriodClientRows = useMemo(
    () => buildClientRowsForPeriod(archiveMonth),
    [archiveMonth, buildClientRowsForPeriod],
  );

  const { archivedRows: archivedClientRows } = useMemo(
    () => splitClientBillingRows(archivePeriodClientRows),
    [archivePeriodClientRows],
  );

  const archiveClientOptions = useMemo(() => {
    const map = new Map();
    for (const row of archivedClientRows) {
      map.set(String(row.id), row.name);
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  }, [archivedClientRows]);

  const archiveRows = useMemo(
    () => archivedClientRows.filter((row) => archiveClientId === 'all' || String(row.id) === archiveClientId),
    [archiveClientId, archivedClientRows],
  );
  const archivePagination = useMemo(
    () => paginateItems(archiveRows, archivePage, archivePageSize),
    [archiveRows, archivePage, archivePageSize],
  );
  useEffect(() => { setArchivePage(archivePagination.currentPage); }, [archivePagination.currentPage]);
  useEffect(() => { setArchivePage(1); }, [archiveMonth, archiveClientId, archivePageSize]);
  const exportableArchive = useMemo(() => {
    const result = new Map();
    if (!canExportFinance || activeArea !== 'archive') return result;
    const archivedIds = new Set(archiveRows.flatMap((row) => [
      ...row.nonInvoicedServices, ...row.billingGroups.flatMap((group) => group.events),
    ]).map((event) => Number(event.id)));
    const linkedInvoices = new Map();
    for (const invoice of withInvoicePaymentCoverage(invoices, eventRows)) {
      for (const id of paymentInvoiceEventIds(invoice)) {
        if (!linkedInvoices.has(id)) linkedInvoices.set(id, []);
        linkedInvoices.get(id).push(invoice);
      }
    }
    for (const event of eventRows) {
      const id = Number(event.id);
      if (!archivedIds.has(id)) continue;
      const full = { ...event, invoices: linkedInvoices.get(id) || event.invoices || [] };
      if (canExportArchivedEvent(full)) result.set(id, full);
    }
    return result;
  }, [activeArea, archiveRows, canExportFinance, eventRows, invoices]);
  const selectedArchiveIds = [...archiveSelection].filter((id) => exportableArchive.has(id));

  async function exportArchivedEvents(ids) {
    const events = [...new Set(ids)].map((id) => exportableArchive.get(id)).filter(Boolean);
    if (archiveExportBusy || !events.length) return;
    setArchiveExportError('');
    setArchiveExportBusy(true);
    try {
      await downloadArchiveEventExcel(events);
    } catch {
      setArchiveExportError('Não foi possível exportar o resumo Excel. Tenta novamente.');
    } finally {
      setArchiveExportBusy(false);
    }
  }

  function archiveCheckbox(service) {
    const id = Number(service.id);
    return exportableArchive.has(id) ? <input className="finance-archive-checkbox" type="checkbox"
      aria-label={`Selecionar ${service.name}`} checked={archiveSelection.has(id)} disabled={archiveExportBusy}
      onChange={(event) => {
        const checked = event.target.checked;
        setArchiveSelection((previous) => {
          const next = new Set(previous);
          if (checked) next.add(id); else next.delete(id);
          return next;
        });
      }} /> : null;
  }

  function archiveExcelButton(service) {
    const id = Number(service.id);
    return exportableArchive.has(id) ? <button type="button" className="secondary-button"
      aria-label={`Exportar Excel: ${service.name}`} title="Exportar resumo Excel" disabled={archiveExportBusy}
      onClick={() => exportArchivedEvents([id])}><FileSpreadsheet size={15} aria-hidden="true" />Excel</button> : null;
  }

  const clientFinancialRows = useMemo(() => {
    const archived = splitClientBillingRows(selectedPeriodClientRows).archivedRows;
    const archivedIds = new Set(archived.flatMap((row) => billingEventIdsForRow(row)));
    return buildClientFinancialSummary({
      events: eventRows.filter((event) => !archivedIds.has(Number(event.id))),
      invoices: invoices.filter((invoice) => {
        const ids = parseInvoiceEventIds(invoice);
        return !ids.length || !ids.every((id) => archivedIds.has(Number(id)));
      }), clients, period: selectedMonth,
    });
  }, [clients, eventRows, invoices, selectedMonth, selectedPeriodClientRows]);

  const clientFinancialOptions = useMemo(() => {
    const optionMap = new Map();
    for (const client of clients) if (client?.status !== 'inactive') optionMap.set(`client:${client.id}`, { key: `client:${client.id}`, label: client.name });
    for (const row of clientFinancialRows) if (row.clientStatus !== 'inactive') optionMap.set(row.key, { key: row.key, label: row.clientName });
    return [...optionMap.values()].sort((a, b) => a.label.localeCompare(b.label, 'pt-PT', { sensitivity: 'base' }));
  }, [clientFinancialRows, clients]);

  useEffect(() => {
    if (selectedFinanceClientKey !== 'all' && !clientFinancialOptions.some((option) => option.key === selectedFinanceClientKey)) setSelectedFinanceClientKey('all');
    if (expandedFinanceClientKey && !clientFinancialRows.some((row) => row.key === expandedFinanceClientKey)) setExpandedFinanceClientKey(null);
  }, [clientFinancialOptions, clientFinancialRows, expandedFinanceClientKey, selectedFinanceClientKey]);

  const allPaymentStaffEntries = useMemo(() => financeServices
    .flatMap((event) => billableAssignments(event).map((assignment) => ({ ...assignment, event, _financeReady: true })))
    .sort((a, b) => assignmentWorkDateTimestamp(a) - assignmentWorkDateTimestamp(b)),
  [financeServices]);

  const staffDebtsAcrossMonths = useMemo(() => staffDebtsWithDeferredPayments(allPaymentStaffEntries), [allPaymentStaffEntries]);

  const selectedPaymentStaffEntries = useMemo(() => allPaymentStaffEntries
    .filter((assignment) => paymentMonthMatches(assignment, selectedMonth)),
  [allPaymentStaffEntries, selectedMonth]);

  const allForecastPaymentStaffEntries = useMemo(() => forecastServices
    .flatMap((event) => billableAssignments(event).map((assignment) => ({ ...assignment, event, _financeReady: false })))
    .sort((a, b) => assignmentWorkDateTimestamp(a) - assignmentWorkDateTimestamp(b)),
  [forecastServices]);

  const forecastPaymentStaffEntries = useMemo(() => allForecastPaymentStaffEntries
    .filter((assignment) => paymentMonthMatches(assignment, selectedMonth)),
  [allForecastPaymentStaffEntries, selectedMonth]);

  const allPaymentWorkflowEntries = useMemo(
    () => [...allPaymentStaffEntries, ...allForecastPaymentStaffEntries]
      .sort((a, b) => assignmentWorkDateTimestamp(a) - assignmentWorkDateTimestamp(b)),
    [allForecastPaymentStaffEntries, allPaymentStaffEntries],
  );

  const selectedPaymentWorkflowEntries = useMemo(() => allPaymentWorkflowEntries
    .filter((assignment) => paymentMonthMatches(assignment, selectedMonth)),
  [allPaymentWorkflowEntries, selectedMonth]);

  const staffFilterWorkflowEntries = useMemo(() => allPaymentWorkflowEntries
    .filter((assignment) => staffFilterPeriodMatches(assignment, selectedMonth, staffFilters.date)),
  [allPaymentWorkflowEntries, selectedMonth, staffFilters.date]);

  const staffEventOptions = useMemo(
    () => [...new Map(staffFilterWorkflowEntries.map((assignment) => [String(assignment.event.id), assignment.event])).values()]
      .sort((a, b) => new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime())
      .map((event) => ({
        id: String(event.id),
        label: `${event.date ? date.format(new Date(event.date)) : '-'} · ${event.name}`,
      })),
    [staffFilterWorkflowEntries],
  );

  const staffCollaboratorOptions = useMemo(() => {
    const map = new Map();
    for (const assignment of staffFilterWorkflowEntries) {
      if (!assignment.collaboratorId || map.has(String(assignment.collaboratorId))) continue;
      map.set(String(assignment.collaboratorId), {
        id: String(assignment.collaboratorId),
        label: `${assignment.collaborator?.shortName || assignment.collaborator?.name || '-'} | ${assignment.collaborator?.nif || '-'}`,
      });
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, 'pt'));
  }, [staffFilterWorkflowEntries]);

  useEffect(() => {
    const area = searchParams.get('area');
    const assignmentId = searchParams.get('assignmentId');
    if (area !== 'staff' || !assignmentId) return;

    const target = allPaymentWorkflowEntries.find((assignment) => String(assignment.id) === String(assignmentId));
    if (!target) return;

    const timing = staffPaymentTiming(target);
    const fallbackDate = assignmentWorkDateValue(target) || target.event?.date;
    const targetMonth = timing.paymentMonth
      || timing.defaultMonth
      || (fallbackDate ? monthKey(fallbackDate) : '');
    if (targetMonth && targetMonth !== selectedMonth) setSelectedMonth(targetMonth);
    setPendingStaffAssignmentLink(String(target.id));
  }, [allPaymentWorkflowEntries, searchParams, selectedMonth]);

  useEffect(() => {
    if (!pendingStaffAssignmentLink) return;
    const target = selectedPaymentWorkflowEntries.find((assignment) => String(assignment.id) === pendingStaffAssignmentLink);
    if (!target) return;

    const timing = staffPaymentTiming(target);
    const linkState = staffPaymentLinkSelection(target, {
      paymentMonth: timing.paymentMonth || timing.defaultMonth || selectedMonth,
      workDate: assignmentWorkDateInputValue(target),
    });
    if (!linkState) return;

    setActiveArea('staff');
    setSelectedMonth(linkState.selectedMonth || selectedMonth);
    setStaffFilters(linkState.staffFilters);
    setStaffPaymentTab(linkState.staffPaymentTab);
    setSelectedStaffPaymentIds(linkState.selectedStaffPaymentIds);
    setPendingStaffAssignmentLink('');

    const nextParams = new window.URLSearchParams(searchParams);
    nextParams.delete('assignmentId');
    setSearchParams(nextParams, { replace: true });
  }, [pendingStaffAssignmentLink, searchParams, selectedMonth, selectedPaymentWorkflowEntries, setSearchParams]);

  useEffect(() => {
    if (staffFilters.eventId !== 'all' && !staffEventOptions.some((event) => event.id === staffFilters.eventId)) {
      setStaffFilters((prev) => ({ ...prev, eventId: 'all' }));
    }
  }, [staffEventOptions, staffFilters.eventId]);

  useEffect(() => {
    if (archiveClientId !== 'all' && !archiveClientOptions.some((client) => client.id === archiveClientId)) {
      setArchiveClientId('all');
    }
  }, [archiveClientId, archiveClientOptions]);

  useEffect(() => {
    if (staffFilters.collaboratorId !== 'all' && !staffCollaboratorOptions.some((collaborator) => collaborator.id === staffFilters.collaboratorId)) {
      setStaffFilters((prev) => ({ ...prev, collaboratorId: 'all' }));
    }
  }, [staffCollaboratorOptions, staffFilters.collaboratorId]);

  const filteredStaffEntries = useMemo(() => allPaymentStaffEntries
    .filter((assignment) => {
      if (!staffFilterPeriodMatches(assignment, selectedMonth, staffFilters.date)) return false;
      if (staffFilters.eventId !== 'all' && String(assignment.event.id) !== staffFilters.eventId) return false;
      if (staffFilters.date && assignmentWorkDateInputValue(assignment) !== staffFilters.date) return false;
      if (staffFilters.collaboratorId !== 'all' && String(assignment.collaboratorId) !== staffFilters.collaboratorId) return false;
      return true;
    }),
  [allPaymentStaffEntries, selectedMonth, staffFilters]);

  const filteredPaymentWorkflowEntries = useMemo(() => staffFilterWorkflowEntries
    .filter((assignment) => {
      if (staffFilters.eventId !== 'all' && String(assignment.event.id) !== staffFilters.eventId) return false;
      if (staffFilters.date && assignmentWorkDateInputValue(assignment) !== staffFilters.date) return false;
      if (staffFilters.collaboratorId !== 'all' && String(assignment.collaboratorId) !== staffFilters.collaboratorId) return false;
      return true;
    }),
  [staffFilterWorkflowEntries, staffFilters]);

  const filteredForecastPaymentStaffEntries = useMemo(
    () => filteredPaymentWorkflowEntries.filter((assignment) => assignment._financeReady === false),
    [filteredPaymentWorkflowEntries],
  );

  const filteredReadyStaffUnpaidEntries = useMemo(
    () => filteredStaffEntries.filter((assignment) => assignment.paymentStatus !== 'paid'),
    [filteredStaffEntries],
  );

  const filteredReadyStaffCollaboratorCount = useMemo(() => {
    const ids = new Set(filteredStaffEntries
      .map((assignment) => assignment.collaboratorId)
      .filter((id) => id !== null && id !== undefined && id !== '')
      .map(String));
    return ids.size;
  }, [filteredStaffEntries]);

  const filteredReadyStaffEventCount = useMemo(() => new Set(
    filteredStaffEntries
      .map((assignment) => assignment.event?.id)
      .filter((id) => id !== null && id !== undefined && id !== '')
      .map(String),
  ).size, [filteredStaffEntries]);

  const filteredForecastStaffEventCount = useMemo(() => new Set(
    filteredForecastPaymentStaffEntries
      .map((assignment) => assignment.event?.id)
      .filter((id) => id !== null && id !== undefined && id !== '')
      .map(String),
  ).size, [filteredForecastPaymentStaffEntries]);

  const filteredForecastStaffTotal = useMemo(
    () => filteredForecastPaymentStaffEntries.reduce((sum, assignment) => sum + assignmentOutstandingPay(assignment), 0),
    [filteredForecastPaymentStaffEntries],
  );

  const filteredReadyStaffTotal = useMemo(
    () => filteredReadyStaffUnpaidEntries.reduce((sum, assignment) => sum + assignmentOutstandingPay(assignment), 0),
    [filteredReadyStaffUnpaidEntries],
  );

  const currentStaffCollaboratorCount = useMemo(() => {
    const ids = new Set();
    for (const assignment of selectedPaymentStaffEntries) {
      if (assignment.collaboratorId) ids.add(String(assignment.collaboratorId));
    }
    return ids.size;
  }, [selectedPaymentStaffEntries]);

  const currentMonthUnpaidAssignments = useMemo(() => selectedPaymentStaffEntries
    .filter((assignment) => assignment.paymentStatus !== 'paid')
    .sort((a, b) => assignmentWorkDateTimestamp(a) - assignmentWorkDateTimestamp(b)), [selectedPaymentStaffEntries]);

  const paymentWorkflowEntries = useMemo(() => filteredPaymentWorkflowEntries
    .map((assignment) => ({
      ...assignment,
      paymentStatus: staffPaymentDrafts[assignment.id]?.paymentStatus || assignment.paymentStatus || 'unpaid',
      paymentDate: staffPaymentDrafts[assignment.id]?.paymentDate ?? assignment.paymentDate,
    }))
    .sort((a, b) => assignmentWorkDateTimestamp(a) - assignmentWorkDateTimestamp(b)),
  [filteredPaymentWorkflowEntries, staffPaymentDrafts]);

  const searchedPaymentWorkflowEntries = useMemo(() => paymentWorkflowEntries
    .filter((assignment) => staffPaymentSearchMatches(assignment, staffPaymentSearch)),
  [paymentWorkflowEntries, staffPaymentSearch]);

  const staffPaymentTabCounts = useMemo(
    () => countStaffPaymentTabs(searchedPaymentWorkflowEntries, STAFF_PAYMENT_TABS),
    [searchedPaymentWorkflowEntries],
  );
  const staffPaymentTabTotals = useMemo(
    () => sumStaffPaymentTabs(searchedPaymentWorkflowEntries, STAFF_PAYMENT_TABS, (assignment) => (
      assignmentOutstandingPay({
        ...assignment,
        paymentAdjustment: staffPaymentDrafts[assignment.id]?.paymentAdjustment ?? assignment.paymentAdjustment,
      })
    )),
    [searchedPaymentWorkflowEntries, staffPaymentDrafts],
  );

  const staffPaymentPresentationScopeKey = JSON.stringify([
    activeArea,
    selectedMonth,
    staffFilters.eventId,
    staffFilters.collaboratorId,
    staffFilters.date,
    staffPaymentSearch,
    staffPaymentTab,
  ]);
  const visibleStaffPayments = useMemo(() => searchedPaymentWorkflowEntries
    .filter((assignment) => staffPaymentTab === 'all' || staffPaymentWorkflowTab(assignment) === staffPaymentTab),
  [searchedPaymentWorkflowEntries, staffPaymentTab]);
  const staffPaymentGroupsForDisplay = useMemo(() => {
    if (staffPaymentPresentationSnapshot?.scopeKey !== staffPaymentPresentationScopeKey) {
      return groupStaffPaymentEntries(visibleStaffPayments);
    }
    return restoreStaffPaymentSnapshotGroups(
      searchedPaymentWorkflowEntries,
      staffPaymentPresentationSnapshot.groups,
      (assignment) => staffPaymentTab === 'all' || staffPaymentWorkflowTab(assignment) === staffPaymentTab,
    );
  }, [
    searchedPaymentWorkflowEntries,
    staffPaymentPresentationScopeKey,
    staffPaymentPresentationSnapshot,
    staffPaymentTab,
    visibleStaffPayments,
  ]);
  const visibleStaffPaymentGroups = useMemo(() => staffPaymentGroupsForDisplay.map((group) => {
    const amounts = summarizeStaffPaymentAmounts(group.assignments.map((assignment) => ({
      ...assignment, paymentAdjustment: staffPaymentDrafts[assignment.id]?.paymentAdjustment
        ?? adjustmentInputValue(assignment.paymentAdjustment),
    })));
    const summary = {
      ...group,
      hours: 0,
      total: amounts.total.total,
      amounts,
      adjustments: 0,
      paid: amounts.paid.total,
      outstanding: amounts.outstanding.total,
      statusCounts: new Map(),
    };
    for (const assignment of group.assignments) {
      const adjustment = staffPaymentDrafts[assignment.id]?.paymentAdjustment
        ?? adjustmentInputValue(assignment.paymentAdjustment);
      const status = staffPaymentWorkflowTab(assignment);
      summary.hours += assignmentHours(assignment);
      summary.adjustments += decimalValue(adjustment) || 0;
      summary.statusCounts.set(status, (summary.statusCounts.get(status) || 0) + 1);
    }
    return summary;
  }), [staffPaymentGroupsForDisplay, staffPaymentDrafts]);
  const staffPaymentPagination = useMemo(() => {
    const pageSize = staffPaymentPageSize === 'all'
      ? Math.max(visibleStaffPaymentGroups.length, 1)
      : Number(staffPaymentPageSize);
    return paginateItems(visibleStaffPaymentGroups, staffPaymentPage, pageSize);
  }, [staffPaymentPage, staffPaymentPageSize, visibleStaffPaymentGroups]);
  const staffPaymentTabActionable = staffPaymentTab !== 'awaiting_validation';
  const visibleStaffPaymentIds = useMemo(
    () => (staffPaymentTabActionable
      ? visibleStaffPayments
        .filter((assignment) => staffPaymentWorkflowTab(assignment) !== 'awaiting_validation')
        .map((assignment) => String(assignment.id))
      : []),
    [staffPaymentTabActionable, visibleStaffPayments],
  );
  const visibleStaffPaymentIdSet = useMemo(
    () => new Set(visibleStaffPaymentIds),
    [visibleStaffPaymentIds],
  );
  const selectedStaffPaymentIdSet = useMemo(
    () => new Set(selectedStaffPaymentIds),
    [selectedStaffPaymentIds],
  );
  const allVisibleStaffPaymentsSelected = visibleStaffPaymentIds.length > 0
    && visibleStaffPaymentIds.every((id) => selectedStaffPaymentIdSet.has(id));
  const selectedVisibleStaffPayments = useMemo(
    () => visibleStaffPayments.filter((assignment) => selectedStaffPaymentIdSet.has(String(assignment.id))),
    [selectedStaffPaymentIdSet, visibleStaffPayments],
  );
  const selectedStaffOutstanding = useMemo(() => summarizeStaffPaymentAmounts(selectedVisibleStaffPayments.map((assignment) => ({
    ...assignment,
    paymentAdjustment: staffPaymentDrafts[assignment.id]?.paymentAdjustment ?? assignment.paymentAdjustment,
  }))).outstanding.total, [selectedVisibleStaffPayments, staffPaymentDrafts]);

  useEffect(() => {
    setSelectedStaffPaymentIds((prev) => prev.filter((id) => visibleStaffPaymentIds.includes(id)));
  }, [visibleStaffPaymentIds]);

  useEffect(() => {
    setStaffPaymentPage(1);
    setExpandedStaffPaymentGroupKey(null);
    setStaffPaymentPresentationSnapshot(null);
  }, [activeArea, selectedMonth, staffFilters.collaboratorId, staffFilters.date, staffFilters.eventId, staffPaymentSearch, staffPaymentTab]);

  useEffect(() => {
    setExpandedStaffPaymentGroupKey(null);
    if (staffPaymentPage !== staffPaymentPagination.currentPage) {
      setStaffPaymentPage(staffPaymentPagination.currentPage);
    }
  }, [staffPaymentPage, staffPaymentPagination.currentPage]);

  const vatByCategory = useMemo(() => {
    const map = new Map();
    for (const expense of currentMonthExpenses) {
      map.set(expense.category, (map.get(expense.category) || 0) + num(expense.vatAmount));
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [currentMonthExpenses]);

  const expenseByCategory = useMemo(() => {
    const map = new Map();
    for (const expense of currentMonthExpenses) {
      map.set(expense.category, (map.get(expense.category) || 0) + num(expense.amount));
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [currentMonthExpenses]);

  const treasury = useMemo(() => {
    const invoiceReceivable = invoices
      .filter((invoice) => invoiceIsIssued(invoice) && !invoiceIsPaid(invoice))
      .reduce((sum, invoice) => sum + num(invoice.total), 0);
    const pendingBilling = billingGroups.reduce((sum, group) => sum + num(group.total), 0);
    const payable = financeServices.reduce((sum, event) => sum + billableAssignments(event)
      .filter((assignment) => assignment.paymentStatus !== 'paid')
      .reduce((assignmentSum, assignment) => assignmentSum + assignmentOutstandingPay(assignment), 0), 0);
    const bank = num(bankBalance || latestBankBalance?.amount);
    return {
      bank,
      receivable: invoiceReceivable + pendingBilling,
      payable,
      projected: bank + invoiceReceivable + pendingBilling - payable,
    };
  }, [invoices, billingGroups, financeServices, bankBalance, latestBankBalance]);

  const alerts = useMemo(() => {
    const overdueInvoices = invoices
      .filter((invoice) => invoiceIsIssued(invoice) && !invoiceIsPaid(invoice))
      .map((invoice) => {
        const dueDate = effectiveInvoiceDueDate(invoice, invoice.client);
        return { invoice, dueDate, days: dueDate ? dayDiffFromToday(dueDate) : 0 };
      })
      .filter((item) => item.days > 0);
    const overdue30 = overdueInvoices.filter((item) => item.days >= 30);
    const unpaidStaff = currentMonthUnpaidAssignments.reduce((sum, assignment) => sum + assignmentOutstandingPay(assignment), 0);
    return [
      {
        tone: overdue30.length ? 'danger' : overdueInvoices.length ? 'warning' : 'success',
        label: overdue30.length ? 'Faturas vencidas há 30+ dias' : overdueInvoices.length ? 'Faturas vencidas' : 'Faturas sem atraso crítico',
        value: overdueInvoices.length ? `${overdueInvoices.length} fatura(s)` : 'OK',
      },
      {
        tone: currentBillingGroups.length ? 'warning' : 'success',
        label: 'Pronto / pendente faturar',
        value: money.format(currentBillingGroups.reduce((sum, group) => sum + group.total, 0)),
      },
      {
        tone: unpaidStaff > 0 ? 'warning' : 'success',
        label: 'Staff por pagar este mês',
        value: money.format(unpaidStaff),
      },
      {
        tone: dashboard.vatEstimated > 0 ? 'info' : 'success',
        label: 'IVA estimado',
        value: money.format(dashboard.vatEstimated),
      },
    ];
  }, [invoices, currentMonthUnpaidAssignments, currentBillingGroups, dashboard.vatEstimated]);

  async function updatePaymentStatus(
    assignment,
    paymentStatus,
    paymentDate = assignment.paymentDate || null,
    paymentAdjustment = assignment.paymentAdjustment || 0,
  ) {
    setUpdatingAssignmentId(assignment.id);
    try {
      await api(`/assignments/${assignment.id}`, {
        method: 'PUT',
        body: JSON.stringify(buildStaffPaymentStatusPayload({
          paymentStatus,
          paymentDate,
          paymentAdjustment,
        }, todayIso())),
      });
      reload({ background: true });
    } finally {
      setUpdatingAssignmentId(null);
    }
  }

  function openPaymentDeferral(assignment) {
    const timing = staffPaymentTiming(assignment);
    setPaymentDeferral({
      assignment,
      date: timing.deferredDate || (timing.deferred ? dateInputValue(timing.end) : ''),
      timing,
    });
    setPaymentDeferralError('');
    setPaymentDeferralNotice('');
  }

  async function savePaymentDeferral(dateValue) {
    if (!paymentDeferral || paymentDeferralSaving) return;
    if (dateValue !== null && !isStaffPaymentDeferredDate(dateValue)) return;
    const { assignment } = paymentDeferral;
    setPaymentDeferralSaving(true);
    setPaymentDeferralError('');
    try {
      await api(`/assignments/${assignment.id}/payment-deferral`, {
        method: 'PUT',
        body: JSON.stringify({ date: dateValue, updatedAt: assignment.updatedAt }),
      });
      await reload({ background: true });
      setPaymentDeferralNotice(dateValue
        ? `Pagamento adiado até ${deferredPaymentDateLabel(dateValue)}.`
        : `Pagamento reposto em ${monthLabel(paymentDeferral.timing.defaultMonth)}.`);
      setPaymentDeferral(null);
    } catch (error) {
      if (!isSessionExpiredError(error)) {
        setPaymentDeferralError(error?.message || 'Não foi possível alterar a data do pagamento.');
        await reload({ background: true });
      }
    } finally {
      setPaymentDeferralSaving(false);
    }
  }

  function paymentDraftFor(assignment) {
    const current = staffPaymentDrafts[assignment.id] || {};
    return {
      paymentStatus: current.paymentStatus || assignment.paymentStatus || 'unpaid',
      paymentDate: current.paymentDate ?? (assignment.paymentDate ? String(assignment.paymentDate).slice(0, 10) : ''),
      paymentAdjustment: current.paymentAdjustment ?? adjustmentInputValue(assignment.paymentAdjustment),
    };
  }

  function updatePaymentDraft(assignmentId, patch) {
    setStaffPaymentDrafts((prev) => ({
      ...prev,
      [assignmentId]: { ...(prev[assignmentId] || {}), ...patch },
    }));
  }

  function preserveStaffPaymentListPosition() {
    const snapshot = {
      scopeKey: staffPaymentPresentationScopeKey,
      groups: createStaffPaymentGroupSnapshot(visibleStaffPaymentGroups),
    };
    setStaffPaymentPresentationSnapshot((current) => (
      current?.scopeKey === snapshot.scopeKey ? current : snapshot
    ));
  }

  async function changePaymentStatus(assignment, paymentStatus) {
    const assignmentId = String(assignment.id);
    const draft = paymentDraftFor(assignment);
    const paymentDate = paymentStatus === 'paid' ? (draft.paymentDate || todayIso()) : '';

    if (draft.paymentStatus !== paymentStatus) preserveStaffPaymentListPosition();
    setSelectedStaffPaymentIds((prev) => prev.filter((id) => id !== assignmentId));

    try {
      await updatePaymentStatus(
        assignment,
        paymentStatus,
        paymentDate || null,
        draft.paymentAdjustment,
      );
      updatePaymentDraft(assignment.id, { paymentStatus, paymentDate });
    } catch (error) {
      if (!isSessionExpiredError(error)) window.alert(error?.message || 'Não foi possível alterar o estado do pagamento.');
    }
  }

  async function confirmMoveToPaid(assignment) {
    await changePaymentStatus(assignment, 'paid');
  }

  function toggleStaffPaymentSelection(assignmentId, checked) {
    const id = String(assignmentId);
    setSelectedStaffPaymentIds((prev) => {
      const current = new Set(prev);
      if (checked) current.add(id);
      else current.delete(id);
      return [...current];
    });
  }

  function toggleAllVisibleStaffPayments(checked) {
    setSelectedStaffPaymentIds(checked ? visibleStaffPaymentIds : []);
  }

  function toggleStaffPaymentGroupSelection(group, checked) {
    const groupIds = group.assignments
      .map((assignment) => String(assignment.id))
      .filter((id) => visibleStaffPaymentIdSet.has(id));
    setSelectedStaffPaymentIds((prev) => {
      const next = new Set(prev);
      for (const id of groupIds) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return [...next];
    });
  }

  async function applyBulkPaymentStatus() {
    if (!selectedVisibleStaffPayments.length || bulkUpdatingPayments) return;
    preserveStaffPaymentListPosition();
    const paymentDate = bulkPaymentStatus === 'paid' ? (bulkPaymentDate || todayIso()) : '';
    setSelectedStaffPaymentIds([]);
    setBulkUpdatingPayments(true);
    try {
      const updates = selectedVisibleStaffPayments.map((assignment) => {
        const draft = paymentDraftFor(assignment);
        return {
          id: assignment.id,
          data: buildStaffPaymentStatusPayload({
            paymentStatus: bulkPaymentStatus,
            paymentDate,
            paymentAdjustment: draft.paymentAdjustment,
          }, todayIso()),
        };
      });
      await api('/assignments/bulk', {
        method: 'PUT',
        body: JSON.stringify({ updates }),
      });
      setStaffPaymentDrafts((prev) => {
        const next = { ...prev };
        for (const assignment of selectedVisibleStaffPayments) {
          next[assignment.id] = {
            ...(next[assignment.id] || {}),
            paymentStatus: bulkPaymentStatus,
            paymentDate,
          };
        }
        return next;
      });
      reload({ background: true });
    } catch (error) {
      setSelectedStaffPaymentIds(selectedVisibleStaffPayments.map((assignment) => String(assignment.id)));
      if (!isSessionExpiredError(error)) window.alert(error?.message || 'Não foi possível alterar os pagamentos selecionados.');
    } finally {
      setBulkUpdatingPayments(false);
    }
  }

  async function savePaymentAdjustment(assignment) {
    const draft = paymentDraftFor(assignment);
    const parsed = decimalValue(draft.paymentAdjustment) || 0;
    setUpdatingAssignmentId(assignment.id);
    try {
      await api(`/assignments/${assignment.id}`, {
        method: 'PUT',
        body: JSON.stringify({ paymentAdjustment: parsed }),
      });
      updatePaymentDraft(assignment.id, { paymentAdjustment: adjustmentInputValue(parsed) });
      reload({ background: true });
    } finally {
      setUpdatingAssignmentId(null);
    }
  }

  function openStaffAdjustment(assignment) {
    setStaffAdjustmentError('');
    setStaffAdjustment({ assignment, value: adjustmentInputValue(assignment.paymentAdjustment) });
  }

  const editingStaffAssignment = staffAdjustment?.assignment;
  const staffAdjustmentAmount = staffAdjustment?.value.trim() === '' ? 0 : decimalValue(staffAdjustment?.value);
  const validStaffAdjustment = staffAdjustmentAmount !== null && Math.abs(staffAdjustmentAmount) <= 9999999999.99
    && staffAdjustmentAmount === roundMoney(staffAdjustmentAmount);
  const staffAdjustmentBalance = editingStaffAssignment && validStaffAdjustment
    ? staffAssignmentPaymentBalance({ ...editingStaffAssignment, paymentAdjustment: staffAdjustmentAmount }).total : null;
  const canSaveAsStaffGain = Boolean(editingStaffAssignment && validStaffAdjustment && staffAdjustmentAmount < 0
    && (editingStaffAssignment.paymentStatus !== 'paid'
      || staffAdjustmentAmount === decimalValue(editingStaffAssignment.paymentAdjustment))
    && staffAdjustmentReduction(editingStaffAssignment, editingStaffAssignment.event, staffAdjustmentAmount) >= -staffAdjustmentAmount);
  const savedStaffGain = editingStaffAssignment
    ? staffAdjustmentGainAmount(editingStaffAssignment, editingStaffAssignment.event) : 0;

  async function saveStaffAdjustment(asGain) {
    if (!editingStaffAssignment || savingStaffAdjustment || !validStaffAdjustment || (asGain && !canSaveAsStaffGain)) return;
    setSavingStaffAdjustment(true);
    setStaffAdjustmentError('');
    try {
      await api(`/assignments/${editingStaffAssignment.id}/payment-adjustment`, {
        method: 'PUT',
        body: JSON.stringify({ amount: staffAdjustmentAmount, asGain, updatedAt: editingStaffAssignment.updatedAt }),
      });
      await reload({ background: true });
      setStaffAdjustment(null);
    } catch (err) {
      if (!isSessionExpiredError(err)) setStaffAdjustmentError(err.message || 'Não foi possível guardar o ajuste.');
    } finally {
      setSavingStaffAdjustment(false);
    }
  }

  function clientAdjustmentDraftFor(event) {
    const key = String(event.id);
    if (Object.prototype.hasOwnProperty.call(clientAdjustmentDrafts, key)) {
      return clientAdjustmentDrafts[key];
    }
    return adjustmentInputValue(event.billingAdjustment);
  }

  function updateClientAdjustmentDraft(eventId, value) {
    setClientAdjustmentDrafts((prev) => ({
      ...prev,
      [String(eventId)]: value,
    }));
  }

  async function saveClientBillingAdjustment(event) {
    if (event.invoice || updatingClientAdjustmentEventId === event.id) return;
    const parsed = decimalValue(clientAdjustmentDraftFor(event)) || 0;
    setUpdatingClientAdjustmentEventId(event.id);
    try {
      await api(`/services/${event.id}`, {
        method: 'PUT',
        body: JSON.stringify({ billingAdjustment: parsed }),
      });
      setClientAdjustmentDrafts((prev) => ({
        ...prev,
        [String(event.id)]: adjustmentInputValue(parsed),
      }));
      await reload({ background: true });
    } finally {
      setUpdatingClientAdjustmentEventId(null);
    }
  }

  function openPaymentNotes(assignment) {
    setPaymentNotesAssignment(assignment);
    setPaymentNotesDraft(paymentNotesOverrides[assignment.id] ?? assignment.paymentNotes ?? '');
  }

  function closePaymentNotes() {
    if (savingPaymentNotes) return;
    setPaymentNotesAssignment(null);
    setPaymentNotesDraft('');
  }

  async function savePaymentNotes() {
    if (!paymentNotesAssignment) return;
    setSavingPaymentNotes(true);
    try {
      const paymentNotes = normalizePaymentNotes(paymentNotesDraft);
      await api(`/assignments/${paymentNotesAssignment.id}`, {
        method: 'PUT',
        body: JSON.stringify({ paymentNotes }),
      });
      setPaymentNotesOverrides((prev) => ({ ...prev, [paymentNotesAssignment.id]: paymentNotes || '' }));
      setPaymentNotesAssignment(null);
      setPaymentNotesDraft('');
      reload();
    } finally {
      setSavingPaymentNotes(false);
    }
  }

  async function updateEventBillingStatus(eventIds, billingStatus, updateKey = eventIds) {
    const ids = (Array.isArray(eventIds) ? eventIds : [eventIds])
      .map(Number)
      .filter((id) => Number.isFinite(id));
    if (!ids.length) return;

    setUpdatingEventId(updateKey);
    try {
      const billingPaymentDate = billingStatus === 'paid' ? todayIso() : null;
      await Promise.all(ids.map((eventId) => api(`/services/${eventId}`, {
        method: 'PUT',
        body: JSON.stringify({ billingStatus, billingPaymentDate }),
      })));
      window.dispatchEvent(new window.Event('extrasolutio:client-payment-changed'));
      reload();
    } finally {
      setUpdatingEventId(null);
    }
  }

  async function archiveClientService(event) {
    const finance = event.clientFinance || buildClientFinanceSnapshot(event);
    if (!window.confirm(`Arquivar o serviço ${event.name}? Os valores e o histórico serão mantidos.`)) return;
    try {
      await api(`/services/${event.id}/client-finance`, { method: 'POST', body: JSON.stringify({ action: 'archive', updatedAt: event.updatedAt,
        revision: readClientPaymentRecord(event.clientPaymentRecord)?.entries.length || 0,
        confirmedTotal: finance.payment.total, confirmedReceived: finance.payment.received }) });
      await reload({ background: true });
    } catch (error) { window.alert(error.message); }
  }

  async function updateInvoiceStatus(invoice, status) {
    setUpdatingInvoiceId(invoice.id);
    try {
      await api(`/invoices/${invoice.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      const eventIds = parseInvoiceEventIds(invoice);
      const nextBillingStatus = status === 'paid' ? 'paid' : status === 'cancelled' ? 'pending' : 'invoiced';
      const billingPaymentDate = status === 'paid' ? todayIso() : null;
      await Promise.all(eventIds.map((eventId) => api(`/services/${eventId}`, {
        method: 'PUT',
        body: JSON.stringify({ billingStatus: nextBillingStatus, billingPaymentDate }),
      })));
      await reloadInvoices({ background: true });
      await reload({ background: true });
    } finally {
      setUpdatingInvoiceId(null);
    }
  }

  async function submitExpense(event) {
    event.preventDefault();
    setSavingExpense(true);
    setExpenseError('');
    try {
      if (!expenseForm.amount) throw new Error('Indica o valor da despesa.');
      await api('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          type: 'expense',
          category: expenseForm.category,
          amount: Number(expenseForm.amount || 0),
          vatAmount: Number(expenseForm.vatAmount || 0),
          supplier: expenseForm.supplier || null,
          description: expenseForm.description || null,
          referenceId: expenseForm.referenceId ? Number(expenseForm.referenceId) : null,
          date: expenseForm.date,
          sentToAccountant: Boolean(expenseForm.sentToAccountant),
          documentName: expenseForm.documentName || null,
          documentData: expenseForm.documentData || null,
        }),
      });
      setExpenseForm(emptyExpense());
      reloadTransactions();
    } catch (err) {
      setExpenseError(err.message);
    } finally {
      setSavingExpense(false);
    }
  }

  async function onExpenseFileSelected(file) {
    if (!file) return;
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new window.FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    setExpenseForm((prev) => ({ ...prev, documentName: file.name, documentData: dataUrl }));
  }

  async function updateExpenseSent(expense, sentToAccountant) {
    await api(`/transactions/${expense.id}`, {
      method: 'PUT',
      body: JSON.stringify({ sentToAccountant }),
    });
    reloadTransactions();
  }

  async function saveBankBalance() {
    setSavingBankBalance(true);
    try {
      const payload = {
        type: 'treasury_balance',
        category: 'bank_balance',
        amount: Number(bankBalance || 0),
        vatAmount: 0,
        supplier: 'Conta bancária',
        description: 'Saldo da conta bancária',
        date: new Date().toISOString(),
        sentToAccountant: false,
      };
      if (latestBankBalance) {
        await api(`/transactions/${latestBankBalance.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await api('/transactions', { method: 'POST', body: JSON.stringify(payload) });
      }
      reloadTransactions();
    } finally {
      setSavingBankBalance(false);
    }
  }

  const forecastFinanceSummary = {
    events: currentForecastEventRows.length,
    revenue: currentForecastEventRows.reduce((sum, event) => sum + event.financial.revenue, 0),
    staff: currentForecastEventRows.reduce((sum, event) => sum + event.financial.staff, 0),
    billing: currentForecastBillingGroups.reduce((sum, group) => sum + group.total, 0),
    staffPayments: forecastPaymentStaffEntries.reduce((sum, assignment) => sum + assignmentOutstandingPay(assignment), 0),
  };

  const readyFinanceSummary = {
    events: currentEventRows.length,
    revenue: currentEventRows.reduce((sum, event) => sum + event.financial.revenue, 0),
    staff: currentEventRows.reduce((sum, event) => sum + event.financial.staff, 0),
    billing: currentBillingGroups.reduce((sum, group) => sum + group.total, 0),
    staffPayments: currentMonthUnpaidAssignments.reduce((sum, assignment) => sum + assignmentOutstandingPay(assignment), 0),
  };

  const forecastStaffPreviewRows = topItems(
    [...filteredForecastPaymentStaffEntries].sort((a, b) => assignmentWorkDateTimestamp(a) - assignmentWorkDateTimestamp(b)),
    5,
  );

  const forecastClientPreviewRows = topItems(
    forecastClientRows.filter((client) => client.totalOpen > 0 || client.pendingBilling > 0),
    5,
  );

  const dashboardItems = [
    { label: 'Faturação emitida', value: money.format(dashboard.issued), detail: `${monthLabel(selectedMonth)} · finalizados` },
    { label: 'Faturação recebida', value: money.format(dashboard.received), detail: 'Recebido / sinalizado validado' },
    { label: 'Staff e deslocações', value: money.format(dashboard.staff), detail: `${currentStaffCollaboratorCount} colaborador(es)` },
  ];

  const eventOptions = useMemo(
    () => [...services]
      .sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime())
      .map((event) => ({
        id: event.id,
        label: `${event.date ? date.format(new Date(event.date)) : '-'} · ${event.name}`,
      })),
    [services],
  );

  return (
    <div className="page finance-page">
      <div className="page-title-row finance-title-row">
        <div>
          <h1>Financeiro</h1>
          <p>Gestão financeira ligada aos eventos, faturação, staff, despesas, IVA e tesouraria.</p>
        </div>
        <div className="finance-month-control">
          <label>
            Mês
            <select
              value={selectedMonthNumber || '01'}
              onChange={(event) => setSelectedMonth(`${selectedYear || new Date().getFullYear()}-${event.target.value}`)}
            >
              {MONTH_OPTIONS.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}
            </select>
          </label>
          <label>
            Ano
            <select
              value={selectedYear || String(new Date().getFullYear())}
              onChange={(event) => setSelectedMonth(`${event.target.value}-${selectedMonthNumber || '01'}`)}
            >
              {yearOptions.map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </label>
          <button className="secondary-button" type="button" onClick={() => setSelectedMonth(monthInputValue())}>
            Atual
          </button>
        </div>
      </div>

      <Stats items={dashboardItems} />

      {error ? <p className="notice">{error}</p> : null}
      {loading ? <p className="muted">A carregar...</p> : null}

      <div className="service-tabs budget-tabs finance-tabs">
        {AREA_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`service-tab ${activeArea === tab.id ? 'service-tab--active' : ''}`}
            onClick={() => selectArea(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeArea === 'overview' ? (
        <div className="finance-readiness-grid">
          <section className="finance-readiness-panel finance-readiness-panel--forecast">
            <header>
              <span className="finance-readiness-icon"><Hourglass size={20} /></span>
              <div>
                <small>Previsão</small>
                <h2>Ainda não validado</h2>
              </div>
              <Badge tone="warning">Não processável</Badge>
            </header>
            <div className="finance-readiness-metrics">
              <div><span>Valor previsto</span><strong>{money.format(forecastFinanceSummary.revenue)}</strong></div>
              <div><span>Staff e deslocações previstos</span><strong>{money.format(forecastFinanceSummary.staff)}</strong></div>
              <div><span>Eventos</span><strong>{forecastFinanceSummary.events}</strong></div>
              <div><span>Por faturar previsto</span><strong>{money.format(forecastFinanceSummary.billing)}</strong></div>
            </div>
            <div className="finance-readiness-list">
              {topItems([...currentForecastEventRows].sort((a, b) => new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime()), 4).map((event) => (
                <article key={event.id}>
                  <div>
                    <strong>{event.name}</strong>
                    <small>{event.client?.name || event.clientName || '-'} · {event.date ? date.format(new Date(event.date)) : '-'}</small>
                  </div>
                  <span>{money.format(event.financial.revenue)}</span>
                </article>
              ))}
              {!currentForecastEventRows.length ? <p className="muted">Sem eventos em previsão neste período.</p> : null}
            </div>
          </section>

          <section className="finance-readiness-panel finance-readiness-panel--ready">
            <header>
              <span className="finance-readiness-icon"><CheckCircle2 size={20} /></span>
              <div>
                <small>Pronto para financeiro</small>
                <h2>Validado / real</h2>
              </div>
              <Badge tone="success">Processável</Badge>
            </header>
            <div className="finance-readiness-metrics">
              <div><span>Valor validado</span><strong>{money.format(readyFinanceSummary.revenue)}</strong></div>
              <div><span>Pronto a faturar</span><strong>{money.format(readyFinanceSummary.billing)}</strong></div>
              <div><span>Staff a pagar</span><strong>{money.format(readyFinanceSummary.staffPayments)}</strong></div>
              <div><span>Eventos</span><strong>{readyFinanceSummary.events}</strong></div>
            </div>
            <div className="finance-readiness-list">
              {topItems([...currentEventRows].sort((a, b) => new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime()), 4).map((event) => (
                <article key={event.id}>
                  <div>
                    <strong>{event.name}</strong>
                    <small>{event.client?.name || event.clientName || '-'} · {event.date ? date.format(new Date(event.date)) : '-'}</small>
                  </div>
                  <span>{money.format(event.financial.revenue)}</span>
                </article>
              ))}
              {!currentEventRows.length ? <p className="muted">Sem eventos finalizados neste período.</p> : null}
            </div>
          </section>
        </div>
      ) : null}

      {activeArea === 'overview' ? (
        <>
          <div className="finance-alert-grid">
            {alerts.map((alert) => (
              <article key={alert.label} className={`finance-alert-card finance-alert-card--${alert.tone}`}>
                <span>{alert.label}</span>
                <strong>{alert.value}</strong>
              </article>
            ))}
          </div>

          <div className="finance-grid finance-grid--two">
            <Card title="Prioridades Financeiras">
              <div className="finance-action-list">
                {topItems(currentBillingGroups, 4).map((group) => (
                  <article key={group.key} className="finance-action-item">
                    <ReceiptText size={18} />
                    <div>
                      <strong>{group.label}</strong>
                      <small>
                        {group.events.length} evento(s) · {group.issueDate
                          ? `emissão prevista ${date.format(group.issueDate)}`
                          : 'configurar condições comerciais do cliente'}
                      </small>
                    </div>
                    <strong>{money.format(group.total)}</strong>
                  </article>
                ))}
                {topItems(clientRows.filter((client) => client.overdueDays > 0), 3).map((client) => (
                  <article key={`client-${client.rowId}`} className="finance-action-item finance-action-item--danger">
                    <FileText size={18} />
                    <div>
                      <strong>{client.name}</strong>
                      <small>Fatura vencida há {client.overdueDays} dia(s)</small>
                    </div>
                    <strong>{money.format(client.totalOpen)}</strong>
                  </article>
                ))}
                {!currentBillingGroups.length && !clientRows.some((client) => client.overdueDays > 0) ? (
                  <p className="muted">Sem alertas financeiros críticos neste mês.</p>
                ) : null}
              </div>
            </Card>
          </div>

          <div className="finance-grid finance-grid--two">
            <Card title="Clientes com Valor em Aberto">
              <div className="finance-list">
                {topItems(clientRows.filter((client) => client.totalOpen > 0), 6).map((client) => (
                  <article key={client.rowId} className="finance-list-item finance-list-item--wide">
                    <div>
                      <strong>{client.name}</strong>
                    <small>
                      {client.isUnregisteredClient ? 'Cliente não registado · ' : ''}
                      {client.invoicesCount} fatura(s) em aberto · {BILLING_METHOD_LABELS[client.billingMethod] || '-'}
                    </small>
                    </div>
                    <span>{money.format(client.pendingBilling)} por faturar</span>
                    <strong>{money.format(client.totalOpen)}</strong>
                  </article>
                ))}
                {!clientRows.some((client) => client.totalOpen > 0) ? <p className="muted">Sem valores em aberto.</p> : null}
              </div>
            </Card>

            <Card title="Eventos com Melhor Margem">
              <div className="finance-list">
                {topItems([...currentEventRows].sort((a, b) => b.financial.margin - a.financial.margin), 6).map((event) => (
                  <article key={event.id} className="finance-list-item finance-list-item--wide">
                    <div>
                      <strong>{event.name}</strong>
                    <small>{event.client?.name || event.clientName || '-'} · {event.date ? date.format(new Date(event.date)) : '-'}</small>
                    </div>
                    <span>{event.financial.marginPct.toFixed(1)}%</span>
                    <strong className={event.financial.margin < 0 ? 'money-negative' : 'money-positive'}>{money.format(event.financial.margin)}</strong>
                  </article>
                ))}
                {!currentEventRows.length ? <p className="muted">Sem eventos neste mês.</p> : null}
              </div>
            </Card>
          </div>
        </>
      ) : null}

      {activeArea === 'clients' ? (
        <Card title="Clientes">
          <div className="finance-readiness-grid finance-readiness-grid--compact">
            <section className="finance-readiness-panel finance-readiness-panel--forecast">
              <header>
                <span className="finance-readiness-icon"><Hourglass size={18} /></span>
                <div>
                  <small>Previsão de faturação</small>
                  <h2>Por validar</h2>
                </div>
                <Badge tone="warning">{forecastClientRows.length} linha(s)</Badge>
              </header>
              <div className="finance-readiness-metrics">
                <div><span>Valor previsto</span><strong>{money.format(forecastFinanceSummary.billing || forecastFinanceSummary.revenue)}</strong></div>
                <div><span>Eventos</span><strong>{forecastFinanceSummary.events}</strong></div>
              </div>
              <div className="finance-readiness-list">
                {forecastClientPreviewRows.map((client) => (
                  <article key={client.rowId}>
                    <div>
                      <strong>{client.name}</strong>
                      <small>{client.billingPeriodLabel || BILLING_METHOD_LABELS[client.billingMethod] || '-'}</small>
                    </div>
                    <span>{money.format(client.totalOpen || client.pendingBilling)}</span>
                  </article>
                ))}
                {!forecastClientPreviewRows.length ? <p className="muted">Sem clientes por validar neste período.</p> : null}
              </div>
            </section>

            <section className="finance-readiness-panel finance-readiness-panel--ready">
              <header>
                <span className="finance-readiness-icon"><ReceiptText size={18} /></span>
                <div>
                  <small>Faturação processável</small>
                  <h2>Serviços processáveis</h2>
                </div>
                <Badge tone="success">{clientRows.length} linha(s)</Badge>
              </header>
              <div className="finance-readiness-metrics">
                <div><span>Pronto a faturar</span><strong>{money.format(readyFinanceSummary.billing)}</strong></div>
                <div><span>Em aberto</span><strong>{money.format(clientRows.reduce((sum, client) => sum + client.totalOpen, 0))}</strong></div>
              </div>
              <p className="muted">Eventos finalizados e serviços exclusivamente externos disponíveis para tratamento financeiro.</p>
            </section>
          </div>

          <ClientFinancialWorkspace
            rows={clientFinancialRows}
            period={selectedMonth}
            canExport={canExportFinance}
            onManageReceipts={setManagedEventId}
            onArchiveService={archiveClientService}
            options={clientFinancialOptions}
            selectedClientKey={selectedFinanceClientKey}
            onClientChange={(value) => {
              setSelectedFinanceClientKey(value);
              setExpandedFinanceClientKey(null);
            }}
            expandedClientKey={expandedFinanceClientKey}
            onToggleClient={(key) => setExpandedFinanceClientKey((current) => (current === key ? null : key))}
            onInvoiceStatusChange={updateInvoiceStatus}
            clientAdjustmentDraftFor={clientAdjustmentDraftFor}
            onClientAdjustmentDraftChange={updateClientAdjustmentDraft}
            onClientAdjustmentSave={saveClientBillingAdjustment}
            updatingInvoiceId={updatingInvoiceId}
            updatingClientAdjustmentEventId={updatingClientAdjustmentEventId}
          />

          <div className="finance-client-legacy">
          <div className="finance-table-heading">
            <div>
              <strong>Pronto a faturar e receber</strong>
              <small>Dados processáveis do período selecionado</small>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Método</th>
                  <th>Faturas em aberto</th>
                  <th>Em dívida</th>
                  <th>Por faturar</th>
                  <th>Evento/Serviço por faturar</th>
                  <th>Próximo vencimento</th>
                  <th>Estado da Fatura</th>
                  <th>Estado Evento/Serviço</th>
                  <th>Alerta</th>
                </tr>
              </thead>
              <tbody>
                {clientRows.map((client) => {
                  const isExpanded = expandedClientId === client.rowId;
                  const groupedEventIds = new Set(
                    client.billingGroups.flatMap((group) => group.events.map((event) => Number(event.id))),
                  );
                  const billingEventIds = billingEventIdsForRow(client);
                  const billingStatus = billingStatusForRow(client);
                  const standaloneServices = client.nonInvoicedServices.filter((event) => !groupedEventIds.has(Number(event.id)));
                  const hasDetails = client.billingGroups.length || client.invoices.length || standaloneServices.length;

                  return (
                    <Fragment key={client.rowId}>
                      <tr
                        className="finance-client-row"
                        onClick={() => setExpandedClientId((current) => (current === client.rowId ? null : client.rowId))}
                      >
                        <td>
                          <div className="finance-client-cell">
                            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            <strong>{client.name}</strong>
                          </div>
                        </td>
                    <td>{BILLING_METHOD_LABELS[client.billingMethod] || '-'}</td>
                    <td>{client.invoicesCount}</td>
                    <td>{money.format(client.totalOpen)}</td>
                    <td>{money.format(client.pendingBilling)}</td>
                    <td>{client.actionableService?.name || '-'}</td>
                    <td>{client.nextDueDate ? date.format(new Date(client.nextDueDate)) : '-'}</td>
                    <td>
                      {client.actionableInvoice ? (
                        <select
                          className={`payment-state payment-state--${client.actionableInvoice.status === 'paid' ? 'paid' : client.actionableInvoice.status === 'issued' ? 'pending' : 'awaiting_data'}`}
                          value={client.actionableInvoice.status || 'issued'}
                          disabled={updatingInvoiceId === client.actionableInvoice.id}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) => updateInvoiceStatus(client.actionableInvoice, event.target.value)}
                        >
                          {INVOICE_STATUS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                      ) : (
                        <span className="muted">Sem fatura</span>
                      )}
                    </td>
                    <td>
                      {client.actionableService ? (
                        <select
                          className={`payment-state payment-state--${billingStatus}`}
                          value={billingStatus}
                          disabled={updatingEventId === client.rowId}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) => updateEventBillingStatus(billingEventIds, event.target.value, client.rowId)}
                        >
                          {BILLING_STATUS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                      ) : (
                        <span className="muted">Sem serviço</span>
                      )}
                    </td>
                    <td>
                      {client.overdueDays >= 30 ? <Badge tone="danger">Vencida há {client.overdueDays} dias</Badge>
                        : client.overdueDays > 0 ? <Badge tone="warning">Vencida há {client.overdueDays} dias</Badge>
                          : client.invoiceDebt > 0 ? <Badge tone="info">A vencer</Badge>
                            : client.pendingBilling > 0 ? <Badge tone="warning">Por faturar</Badge>
                              : <Badge tone="success">Regularizado</Badge>}
                    </td>
                      </tr>
                      {isExpanded ? (
                        <tr className="finance-client-detail-row">
                          <td colSpan={10}>
                            <div className="finance-client-detail">
                              {client.billingGroups.map((group) => (
                                <article key={group.key} className="finance-client-billing-group">
                                  <header>
                                    <div>
                                      <small>Período de faturação</small>
                                      <strong>{group.label}</strong>
                                    </div>
                                    <Badge tone="info">{BILLING_METHOD_LABELS[group.method] || group.method}</Badge>
                                    <span>
                                      {group.method === 'unconfigured'
                                        ? 'Condições comerciais por configurar'
                                        : `Emissão prevista: ${group.issueDate ? date.format(new Date(group.issueDate)) : '-'}`}
                                    </span>
                                    <strong>{money.format(group.total)}</strong>
                                  </header>
                                  <div className="finance-client-services">
                                    {group.events.map((service) => (
                                      <div key={service.id} className="finance-client-service">
                                        <span>{service.date ? date.format(new Date(service.date)) : '-'}</span>
                                        <div className="finance-client-service__identity">
                                          <strong>{service.name}</strong>
                                          {service.serviceReference ? (
                                            <span className="service-reference-badge">Ref: {service.serviceReference}</span>
                                          ) : null}
                                          <small>{service.eventType || service.location || '-'}</small>
                                        </div>
                                        <span>{money.format(service.financial?.revenue || eventRevenue(service))}</span>
                                        <button className="secondary-button" type="button" onClick={() => setManagedEventId(service.id)}><ReceiptText size={15} />Gerir recebimentos</button>
                                      </div>
                                    ))}
                                  </div>
                                </article>
                              ))}

                              {client.invoices.map((invoice) => (
                                <article key={`invoice-${invoice.id}`} className="finance-client-billing-group">
                                  <header>
                                    <div>
                                      <small>Fatura existente</small>
                                      <strong>{invoice.number || invoice.description || `Fatura #${invoice.id}`}</strong>
                                    </div>
                                    <Badge tone={invoiceIsPaid(invoice) ? 'success' : 'warning'}>{statusLabel(INVOICE_STATUS, invoice.status)}</Badge>
                                    <span>
                                      Vencimento: {effectiveInvoiceDueDate(invoice, invoice.client || client)
                                        ? date.format(new Date(effectiveInvoiceDueDate(invoice, invoice.client || client)))
                                        : '-'}
                                    </span>
                                    <strong>{money.format(invoice.total)}</strong>
                                  </header>
                                </article>
                              ))}

                              {standaloneServices.map((service) => (
                                <article key={`service-${service.id}`} className="finance-client-billing-group">
                                  <header>
                                    <div>
                                      <small>Evento/Serviço sem fatura</small>
                                      <strong>{service.name}</strong>
                                    </div>
                                    <Badge tone="warning">{statusLabel(BILLING_STATUS, service.billingStatus || 'pending')}</Badge>
                                    <span>Por faturar · vencimento após emissão</span>
                                    <strong>{money.format(service.financial?.receivable || service.financial?.revenue || 0)}</strong>
                                  </header>
                                </article>
                              ))}

                              {!hasDetails ? <p className="muted">Sem serviços ou faturas no período selecionado.</p> : null}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          </div>
        </Card>
      ) : null}

      {activeArea === 'archive' ? (
        <Card title="Arquivo">
          <div className="finance-month-control finance-archive-filters">
            <label>
              Cliente
              <select value={archiveClientId} onChange={(event) => { setArchiveClientId(event.target.value); setArchiveSelection(new Set()); }}>
                <option value="all">Todos os clientes</option>
                {archiveClientOptions.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
              </select>
            </label>
            <label>
              Mês
              <select
                value={archiveMonthNumber || '00'}
                onChange={(event) => { setArchiveMonth(`${archiveYear || new Date().getFullYear()}-${event.target.value}`); setArchiveSelection(new Set()); }}
              >
                {MONTH_OPTIONS.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}
              </select>
            </label>
            <label>
              Ano
              <select
                value={archiveYear || String(new Date().getFullYear())}
                onChange={(event) => { setArchiveMonth(`${event.target.value}-${archiveMonthNumber || '00'}`); setArchiveSelection(new Set()); }}
              >
                {yearOptions.map((year) => <option key={year} value={year}>{year}</option>)}
              </select>
            </label>
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                setArchiveClientId('all');
                setArchiveMonth(`${new Date().getFullYear()}-00`);
                setArchiveSelection(new Set());
              }}
            >
              Atual
            </button>
          </div>

          {exportableArchive.size > 0 ? <div className="finance-archive-selection">
            <label>
              <input className="finance-archive-checkbox" type="checkbox" aria-label="Selecionar todos os eventos exportáveis dos filtros atuais"
                checked={selectedArchiveIds.length === exportableArchive.size} disabled={archiveExportBusy}
                ref={(element) => { if (element) element.indeterminate = selectedArchiveIds.length > 0 && selectedArchiveIds.length < exportableArchive.size; }}
                onChange={(event) => setArchiveSelection(new Set(event.target.checked ? exportableArchive.keys() : []))} />
              <strong aria-live="polite">{selectedArchiveIds.length === 1 ? '1 evento selecionado' : `${selectedArchiveIds.length} eventos selecionados`}</strong>
            </label>
            {selectedArchiveIds.length > 0 ? <div className="finance-archive-actions">
              <button className="secondary-button" type="button" disabled={archiveExportBusy} onClick={() => setArchiveSelection(new Set())}>Limpar seleção</button>
              <button className="command-button" type="button" disabled={archiveExportBusy} onClick={() => exportArchivedEvents(selectedArchiveIds)}>
                <FileSpreadsheet size={15} aria-hidden="true" />
                {archiveExportBusy ? 'A exportar...' : selectedArchiveIds.length === 1 ? 'Exportar 1 evento' : `Exportar ${selectedArchiveIds.length} eventos`}
              </button>
            </div> : null}
          </div> : null}
          {archiveExportError ? <p role="alert">{archiveExportError}</p> : null}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Método</th>
                  <th>Eventos/Serviços</th>
                  <th>Valor</th>
                  <th>Data de Pagamento</th>
                  <th>Estado Evento/Serviço</th>
                </tr>
              </thead>
              <tbody>
                {archivePagination.items.map((client) => {
                  const isExpanded = expandedArchiveClientId === client.rowId;
                  const groupedEventIds = new Set(
                    client.billingGroups.flatMap((group) => group.events.map((event) => Number(event.id))),
                  );
                  const billingEventIds = billingEventIdsForRow(client);
                  const billingValue = billingValueForRow(client);
                  const billingPaymentDate = billingPaymentDateForRow(client);
                  const standaloneServices = client.nonInvoicedServices.filter((event) => !groupedEventIds.has(Number(event.id)));
                  const hasDetails = client.billingGroups.length || client.invoices.length || standaloneServices.length;

                  return (
                    <Fragment key={client.rowId}>
                      <tr
                        className="finance-client-row"
                        onClick={() => setExpandedArchiveClientId((current) => (current === client.rowId ? null : client.rowId))}
                      >
                        <td>
                          <div className="finance-client-cell">
                            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            <strong>{client.name}</strong>
                          </div>
                        </td>
                        <td>{BILLING_METHOD_LABELS[client.billingMethod] || '-'}</td>
                        <td>{billingEventIds.length}</td>
                        <td>{money.format(billingValue)}</td>
                        <td>{billingPaymentDate ? date.format(billingPaymentDate) : '-'}</td>
                        <td>
                          <Badge tone="success">Totalmente Pago</Badge>
                        </td>
                      </tr>
                      {isExpanded ? (
                        <tr className="finance-client-detail-row">
                          <td colSpan={6}>
                            <div className="finance-client-detail">
                              {client.billingGroups.map((group) => (
                                <article key={group.key} className="finance-client-billing-group">
                                  <header>
                                    <div>
                                      <small>Período de faturação</small>
                                      <strong>{group.label}</strong>
                                    </div>
                                    <Badge tone="success">Pago</Badge>
                                    <span>Período faturado</span>
                                    <strong>{money.format(group.total)}</strong>
                                  </header>
                                  <div className="finance-client-services">
                                    {group.events.map((service) => (
                                      <div key={service.id} className="finance-client-service finance-archive-service" data-selected={exportableArchive.has(Number(service.id)) && archiveSelection.has(Number(service.id))}>
                                        <span className="finance-archive-date">{archiveCheckbox(service)}{service.date ? date.format(new Date(service.date)) : '-'}</span>
                                        <div className="finance-client-service__identity">
                                          <strong>{service.name}</strong>
                                          {service.serviceReference ? (
                                            <span className="service-reference-badge">Ref: {service.serviceReference}</span>
                                          ) : null}
                                          <small>{service.eventType || service.location || '-'}</small>
                                        </div>
                                        <span>{money.format(service.financial?.revenue || eventRevenue(service))}</span>
                                        <div className="finance-archive-actions"><button className="secondary-button" type="button" onClick={() => setManagedEventId(service.id)}><ReceiptText size={15} />Gerir recebimentos</button>{archiveExcelButton(service)}</div>
                                      </div>
                                    ))}
                                  </div>
                                </article>
                              ))}

                              {standaloneServices.map((service) => (
                                <article key={`service-${service.id}`} className="finance-client-billing-group">
                                  <header className="finance-archive-standalone" data-selected={exportableArchive.has(Number(service.id)) && archiveSelection.has(Number(service.id))}>
                                    <div className="finance-archive-date">
                                      {archiveCheckbox(service)}
                                      <div>
                                      <small>Evento/Serviço pago</small>
                                      {isExternalOnlyService(service) ? <button className="finance-client-event-open" type="button"
                                        onClick={() => navigate(`/services/${service.id}`)}>{service.name}</button> : <strong>{service.name}</strong>}
                                      {isExternalOnlyService(service) && client.invoices.length > 0
                                        ? <small>{client.invoices.map((invoice) => invoice.number).filter(Boolean).join(' · ')}</small> : null}
                                      </div>
                                    </div>
                                    <Badge tone="success">{statusLabel(BILLING_STATUS, service.billingStatus || 'paid')}</Badge>
                                    <span>Sem vencimento calculado pelo evento</span>
                                    <strong>{money.format(service.financial?.revenue || 0)}</strong>
                                    <div className="finance-archive-actions"><button className="secondary-button" type="button" onClick={() => setManagedEventId(service.id)}><ReceiptText size={15} />Gerir recebimentos</button>{archiveExcelButton(service)}</div>
                                  </header>
                                </article>
                              ))}

                              {!hasDetails ? <p className="muted">Sem serviços arquivados para os filtros selecionados.</p> : null}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {!archiveRows.length ? <p className="muted">Sem serviços pagos no arquivo para os filtros selecionados.</p> : null}
          </div>
          {archiveRows.length > 0 ? (
            <CommunicationPagination
              label="Paginação do arquivo no Financeiro"
              payload={{ total: archivePagination.totalItems, totalPages: archivePagination.totalPages, page: archivePagination.currentPage }}
              page={archivePagination.currentPage}
              pageSize={archivePageSize}
              loading={loading}
              onPageChange={setArchivePage}
              onPageSizeChange={(size) => {
                setArchivePageSize(saveFinanceTablePageSize(user?.id, 'archive', size));
                setArchivePage(1);
              }}
            />
          ) : null}
        </Card>
      ) : null}

      {activeArea === 'staff' ? (
        <div className="finance-grid finance-grid--two">
          <div className="finance-readiness-grid finance-readiness-grid--compact finance-span-2">
            <section className="finance-readiness-panel finance-readiness-panel--forecast">
              <header>
                <span className="finance-readiness-icon"><Hourglass size={18} /></span>
                <div>
                  <small>Previsão Staff</small>
                  <h2>Não processável</h2>
                </div>
                <Badge tone="warning">{filteredForecastPaymentStaffEntries.length} registo(s)</Badge>
              </header>
              <div className="finance-readiness-metrics">
                <div><span>Total previsto</span><strong>{money.format(filteredForecastStaffTotal)}</strong></div>
                <div><span>Eventos</span><strong>{filteredForecastStaffEventCount}</strong></div>
              </div>
              <div className="finance-readiness-list">
                {forecastStaffPreviewRows.map((assignment) => (
                  <article key={assignment.id}>
                    <div>
                      <strong>{assignment.collaborator?.shortName || assignment.collaborator?.name || '-'}</strong>
                      <small>{assignment.event?.name || '-'} · {assignmentWorkDateValue(assignment) ? date.format(new Date(assignmentWorkDateValue(assignment))) : '-'}</small>
                    </div>
                    <span>{money.format(assignmentOutstandingPay(assignment))}</span>
                  </article>
                ))}
                {!forecastStaffPreviewRows.length ? <p className="muted">Sem pagamentos previstos por validar neste período.</p> : null}
              </div>
            </section>

            <section className="finance-readiness-panel finance-readiness-panel--ready">
              <header>
                <span className="finance-readiness-icon"><CheckCircle2 size={18} /></span>
                <div>
                  <small>Pagamentos prontos</small>
                  <h2>Validado</h2>
                </div>
                <Badge tone="success">{filteredStaffEntries.length} registo(s)</Badge>
              </header>
              <div className="finance-readiness-metrics">
                <div><span>A pagar</span><strong>{money.format(filteredReadyStaffTotal)}</strong></div>
                <div><span>Colaboradores</span><strong>{filteredReadyStaffCollaboratorCount}</strong></div>
              </div>
              <p className="muted">{filteredReadyStaffEventCount} evento(s) · Só registos validados entram nas ações em massa.</p>
            </section>
          </div>

          <Card title="Pagamentos de Staff" className="finance-span-2">
            <div className="service-tabs budget-tabs finance-tabs finance-payment-tabs" role="tablist" aria-label="Estado dos pagamentos de staff">
              {STAFF_PAYMENT_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={staffPaymentTab === tab.id}
                  className={`service-tab ${staffPaymentTab === tab.id ? 'service-tab--active' : ''}`}
                  onClick={() => {
                    setStaffPaymentTab(tab.id);
                    setSelectedStaffPaymentIds([]);
                  }}
                >
                  <span className="finance-payment-tab__label">{tab.label}</span>
                  <span className="finance-payment-tab__count">{staffPaymentTabCounts[tab.id] || 0}</span>
                  <strong className="finance-payment-tab__amount">{money.format(staffPaymentTabTotals[tab.id] || 0)}</strong>
                </button>
              ))}
            </div>
            <div className="finance-payment-tools">
              <div className="finance-payment-controls">
                <label className="finance-payment-search">
                  <span>Pesquisar no separador</span>
                  <input
                    className="form-control"
                    type="search"
                    value={staffPaymentSearch}
                    placeholder="Nome ou NIF do colaborador"
                    onChange={(event) => setStaffPaymentSearch(event.target.value)}
                  />
                </label>
                <div className="finance-payment-filters">
                  <label className="finance-payment-filter">Eventos/Serviços
                    <select
                      className="form-control"
                      value={staffFilters.eventId}
                      onChange={(event) => setStaffFilters((prev) => ({ ...prev, eventId: event.target.value }))}
                    >
                      <option value="all">Todos os eventos/serviços</option>
                      {staffEventOptions.map((event) => <option key={event.id} value={event.id}>{event.label}</option>)}
                    </select>
                  </label>
                  <label className="finance-payment-filter">Colaboradores
                    <select
                      className="form-control"
                      value={staffFilters.collaboratorId}
                      onChange={(event) => setStaffFilters((prev) => ({ ...prev, collaboratorId: event.target.value }))}
                    >
                      <option value="all">Todos os colaboradores</option>
                      {staffCollaboratorOptions.map((collaborator) => <option key={collaborator.id} value={collaborator.id}>{collaborator.label}</option>)}
                    </select>
                  </label>
                  <label className="finance-payment-filter">Data
                    <input
                      className="form-control"
                      type="date"
                      value={staffFilters.date}
                      onChange={(event) => {
                        const nextDate = event.target.value;
                        setStaffFilters((prev) => ({ ...prev, date: nextDate }));
                        if (nextDate) setSelectedMonth(nextDate.slice(0, 7));
                      }}
                    />
                  </label>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => setStaffFilters({ eventId: 'all', collaboratorId: 'all', date: '' })}
                  >
                    Limpar filtros
                  </button>
                </div>
              </div>
              {staffPaymentTab === 'awaiting_validation' ? (
                <p className="finance-payment-info">
                  Estes registos aguardam a validação das horas e ainda não podem ser processados para pagamento.
                </p>
              ) : null}
              {staffPaymentTab !== 'awaiting_validation' && visibleStaffPayments.length > 0 && !visibleStaffPaymentIds.length ? (
                <p className="finance-payment-info">
                  Todos os registos apresentados aguardam validação das horas. Valide-os primeiro para os poder selecionar e alterar em massa.
                </p>
              ) : null}
            </div>
            {paymentDeferralNotice ? <p className="muted" role="status">{paymentDeferralNotice}</p> : null}
            {staffPaymentTabActionable ? <div className="finance-bulk-toolbar">
              <label className="finance-selection-check">
                <input
                  type="checkbox"
                  checked={allVisibleStaffPaymentsSelected}
                  disabled={!visibleStaffPaymentIds.length || bulkUpdatingPayments}
                  title={!visibleStaffPaymentIds.length ? 'Os registos apresentados aguardam validação das horas.' : undefined}
                  onChange={(event) => toggleAllVisibleStaffPayments(event.target.checked)}
                />
                <span>{staffPaymentTab === 'all' ? 'Selecionar todos os elegíveis' : 'Selecionar todos'}</span>
              </label>
              <span className="muted">{selectedVisibleStaffPayments.length} selecionado(s)</span>
              <select
                className="form-control finance-bulk-status"
                value={bulkPaymentStatus}
                disabled={bulkUpdatingPayments}
                onChange={(event) => {
                  setBulkPaymentStatus(event.target.value);
                  if (event.target.value === 'paid' && !bulkPaymentDate) setBulkPaymentDate(todayIso());
                }}
              >
                {PAYMENT_STATUS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
              <input
                className="form-control finance-bulk-date"
                type="date"
                value={bulkPaymentDate}
                disabled={bulkPaymentStatus !== 'paid' || bulkUpdatingPayments}
                onChange={(event) => setBulkPaymentDate(event.target.value)}
              />
              <button
                type="button"
                className="command-button"
                disabled={!selectedVisibleStaffPayments.length || bulkUpdatingPayments}
                onClick={applyBulkPaymentStatus}
              >
                {bulkUpdatingPayments ? 'A aplicar...' : 'Aplicar alteração'}
              </button>
              {selectedVisibleStaffPayments.length ? (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={bulkUpdatingPayments}
                  onClick={() => setSelectedStaffPaymentIds([])}
                >
                  Limpar seleção
                </button>
              ) : null}
              {selectedVisibleStaffPayments.length > 0 && (
                <div className="finance-bulk-selection-total" role="status">
                  <span>Por pagar na seleção</span>
                  <strong>{money.format(selectedStaffOutstanding)}</strong>
                </div>
              )}
            </div> : null}
            <div className="table-wrap">
              <table className="finance-staff-payment-groups">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Selecionar todos os pagamentos processáveis visíveis"
                        checked={allVisibleStaffPaymentsSelected}
                        disabled={!staffPaymentTabActionable || !visibleStaffPaymentIds.length || bulkUpdatingPayments}
                        title={!visibleStaffPaymentIds.length ? 'Os registos apresentados aguardam validação das horas.' : undefined}
                        onChange={(event) => toggleAllVisibleStaffPayments(event.target.checked)}
                      />
                    </th>
                    <th>Colaborador</th>
                    <th>Serviços</th>
                    <th>Horas</th>
                    <th>Ajustes</th>
                    <th>Total</th>
                    <th>Já pago</th>
                    <th>Por pagar</th>
                    <th>Detalhes</th>
                  </tr>
                </thead>
                <tbody>
                  {staffPaymentPagination.items.map((group) => {
                    const groupIds = group.assignments
                      .map((assignment) => String(assignment.id))
                      .filter((id) => visibleStaffPaymentIdSet.has(id));
                    const groupSelected = groupIds.length > 0 && groupIds.every((id) => selectedStaffPaymentIdSet.has(id));
                    const groupExpanded = expandedStaffPaymentGroupKey === group.key;
                    const groupName = group.collaborator?.shortName || group.collaborator?.name || '-';
                    const debtAcrossMonths = staffDebtsAcrossMonths.get(group.key);
                    const groupStatuses = [...group.statusCounts.entries()].map(([status, count]) => ({
                      status,
                      count,
                      label: status === 'awaiting_validation'
                        ? 'Aguardar validação'
                        : PAYMENT_STATUS.find((item) => item.value === status)?.label || status,
                    }));
                    return (
                      <Fragment key={group.key}>
                        <tr className="finance-staff-payment-group-row">
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Selecionar ${groupIds.length} serviços processáveis de ${groupName}`}
                              checked={groupSelected}
                              disabled={!staffPaymentTabActionable || !groupIds.length || bulkUpdatingPayments}
                              title={!groupIds.length ? 'Este colaborador só tem serviços a aguardar validação das horas.' : undefined}
                              onChange={(event) => toggleStaffPaymentGroupSelection(group, event.target.checked)}
                            />
                          </td>
                          <td className="finance-payment-group-collaborator">
                            <div className="finance-payment-group-title">
                              <strong>{groupName}</strong>
                              {group.collaborator?.includeVat ? <Badge tone="warning">IVA 23%</Badge> : null}
                            </div>
                            <div className="finance-payment-group-statuses">
                              {groupStatuses.map(({ status, count, label }) => (
                                <span key={status} className={`finance-payment-group-status finance-payment-group-status--${status}`}>
                                  {count} {label}
                                </span>
                              ))}
                            </div>
                            {(staffPaymentTab === 'unpaid' || staffPaymentTab === 'all') && debtAcrossMonths > group.outstanding ? (
                              <small className="muted">Em dívida (todos os meses): <strong>{money.format(debtAcrossMonths)}</strong></small>
                            ) : null}
                            <div className="finance-payment-group-mobile-metrics">
                              <span><small>Serviços</small><strong>{group.assignments.length}</strong></span>
                              <span><small>Horas</small><strong>{durationHours(group.hours)}</strong></span>
                              <span><small>Ajustes</small><strong>{money.format(Number(group.adjustments.toFixed(2)))}</strong></span>
                              <span><small>Total</small><StaffPaymentAmount amount={group.amounts.total} withVat={group.collaborator?.includeVat} /></span>
                              <span><small>Já pago</small><StaffPaymentAmount amount={group.amounts.paid} withVat={group.collaborator?.includeVat} /></span>
                              <span><small>Por pagar</small><StaffPaymentAmount amount={group.amounts.outstanding} withVat={group.collaborator?.includeVat} /></span>
                            </div>
                          </td>
                          <td>{group.assignments.length}</td>
                          <td>{durationHours(group.hours)}</td>
                          <td>{money.format(Number(group.adjustments.toFixed(2)))}</td>
                          <td><StaffPaymentAmount amount={group.amounts.total} withVat={group.collaborator?.includeVat} /></td>
                          <td><StaffPaymentAmount amount={group.amounts.paid} withVat={group.collaborator?.includeVat} emphasized={false} /></td>
                          <td><StaffPaymentAmount amount={group.amounts.outstanding} withVat={group.collaborator?.includeVat} /></td>
                          <td>
                            <button
                              type="button"
                              className="finance-payment-group-toggle"
                              aria-expanded={groupExpanded}
                              aria-label={`${groupExpanded ? 'Ocultar' : 'Consultar'} serviços de ${groupName}`}
                              onClick={() => setExpandedStaffPaymentGroupKey(groupExpanded ? null : group.key)}
                            >
                              <span>{groupExpanded ? 'Fechar' : 'Abrir'}</span>
                              <ChevronDown size={16} className={groupExpanded ? 'is-expanded' : ''} />
                            </button>
                          </td>
                        </tr>
                        {groupExpanded ? (
                          <tr className="finance-staff-payment-group-details">
                            <td colSpan={9}>
                              <div className="table-wrap finance-payment-detail-wrap">
                                <table className="finance-staff-payment-table finance-staff-payment-detail-table">
                                  <thead>
                                    <tr>
                                      <th aria-label="Selecionar pagamentos" />
                                      <th>Colaborador</th>
                                      <th>Evento</th>
                                      <th>Data</th>
                                      <th>Horário Cliente</th>
                                      <th>Horas</th>
                                      <th>Valor/h</th>
                                      <th>Ajustes</th>
                                      <th>Adiant.</th>
                                      <th>Carro</th>
                                      <th>A pagar</th>
                                      <th>Estado</th>
                                      {staffPaymentTab === 'unpaid' || staffPaymentTab === 'all' ? <th>Ação</th> : null}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {group.assignments.map((assignment) => {
                      const draft = paymentDraftFor(assignment);
                      const paymentNotes = paymentNotesOverrides[assignment.id] ?? assignment.paymentNotes ?? '';
                      const paymentAssignment = { ...assignment, paymentStatus: draft.paymentStatus || assignment.paymentStatus };
                      const workflowTab = staffPaymentWorkflowTab(paymentAssignment);
                      const awaitingValidation = workflowTab === 'awaiting_validation';
                      const showPaymentActions = workflowTab === 'unpaid' && assignment._financeReady
                        && (staffPaymentTab === 'unpaid' || staffPaymentTab === 'all');
                      const timing = staffPaymentTiming(paymentAssignment);
                      const paymentRequiresAttention = !awaitingValidation && staffPaymentRequiresAttention(paymentAssignment);
                      const rowSelected = selectedStaffPaymentIdSet.has(String(assignment.id));
                      const selectableInCurrentTab = visibleStaffPaymentIdSet.has(String(assignment.id));
                      const advances = assignmentAdvances(assignment);
                      const advanceTotal = staffAdvancesTotal(advances);
                      const carAdvanceTotal = staffCarAdvancesTotal(advances);
                      const paymentAmount = staffAssignmentPaymentBalance({ ...assignment, paymentAdjustment: draft.paymentAdjustment });
                      const grossTotal = paymentAmount.receiptTotal;
                      const salaryAdvanceNotes = advances.filter((advance) => !advance.car).map((advance) => advance.note).filter(Boolean);
                      const carAdvanceNotes = advances.filter((advance) => advance.car).map((advance) => advance.note).filter(Boolean);
                      return (
                    <tr key={assignment.id} className={`${assignment.collaborator?.includeVat ? 'finance-row-vat' : ''} ${advanceTotal > 0 || carAdvanceTotal > 0 ? 'finance-row-advance' : ''} ${rowSelected ? 'finance-row-selected' : ''} ${paymentRequiresAttention ? 'finance-row-payment--attention' : ''} finance-row-payment--${timing.status}`.trim()}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Selecionar pagamento de ${assignment.collaborator?.shortName || assignment.collaborator?.name || 'colaborador'}`}
                          checked={rowSelected}
                          disabled={awaitingValidation || !selectableInCurrentTab || bulkUpdatingPayments || updatingAssignmentId === assignment.id}
                          title={awaitingValidation
                            ? 'Valide as horas antes de selecionar este serviço para pagamento.'
                            : !selectableInCurrentTab
                              ? 'Este serviço já não pertence ao separador atual.'
                              : undefined}
                          onChange={(event) => toggleStaffPaymentSelection(assignment.id, event.target.checked)}
                        />
                      </td>
                      <td>
                        <div className="finance-staff-name">
                          <div className="finance-staff-name__line">
                            <span>{assignment.collaborator?.shortName || assignment.collaborator?.name || '-'}</span>
                            <button
                              type="button"
                              className={`icon-button finance-note-button ${hasPaymentNotes(paymentNotes) ? 'finance-note-button--active' : ''}`}
                              title={hasPaymentNotes(paymentNotes) ? 'Consultar notas internas' : 'Adicionar nota interna'}
                              aria-label={hasPaymentNotes(paymentNotes) ? 'Consultar notas internas' : 'Adicionar nota interna'}
                              onClick={() => openPaymentNotes(assignment)}
                            >
                              <NotebookPen size={14} />
                              {hasPaymentNotes(paymentNotes) ? <span className="finance-note-indicator" aria-hidden="true" /> : null}
                            </button>
                          </div>
                          {assignment.collaborator?.includeVat ? <Badge tone="warning">Inclui IVA 23%</Badge> : null}
                        </div>
                      </td>
                      <td>{assignment.event.name}</td>
                      <td>{assignmentWorkDateValue(assignment) ? date.format(new Date(assignmentWorkDateValue(assignment))) : '-'}</td>
                      <td className="finance-client-schedule">{validatedClientScheduleLabel(assignment)}</td>
                      <td>{durationHours(assignmentHours(assignment))}<StaffTravelSummary assignment={assignment} compact /></td>
                      <td>{money.format(num(assignment.hourlyRate))}</td>
                      <td>
                        {canDesignateStaffGain ? (
                          <button type="button" className="secondary-button finance-staff-adjustment-button"
                            title="Editar ajuste do pagamento" aria-label={`Editar ajuste de ${assignment.collaborator?.name || assignment.event.name}`}
                            disabled={awaitingValidation || bulkUpdatingPayments || updatingAssignmentId === assignment.id}
                            onClick={() => openStaffAdjustment(assignment)}>
                            {staffAdjustmentGainAmount(assignment, assignment.event) > 0 ? <TrendingUp size={13} aria-label="Ganho da empresa" /> : null}
                            {adjustmentInputValue(assignment.paymentAdjustment)
                              ? <span>{adjustmentInputValue(assignment.paymentAdjustment)}</span>
                              : <Pencil size={14} aria-hidden="true" />}
                          </button>
                        ) : <input
                          className="finance-adjustment-input"
                          type="text"
                          inputMode="decimal"
                          placeholder="+2,50 / -2,43"
                          value={draft.paymentAdjustment}
                          disabled={awaitingValidation || bulkUpdatingPayments || updatingAssignmentId === assignment.id}
                          onChange={(event) => updatePaymentDraft(assignment.id, { paymentAdjustment: event.target.value })}
                          onBlur={() => savePaymentAdjustment(assignment)}
                        />}
                      </td>
                      <td>
                        {advanceTotal > 0 ? (
                          <div className="finance-advance-cell">
                            <Badge tone="info">{money.format(advanceTotal)}</Badge>
                            <small>{salaryAdvanceNotes.join(' | ') || 'Desconta ao pagamento'}</small>
                          </div>
                        ) : '-'}
                      </td>
                      <td>
                        {carAdvanceTotal > 0 ? (
                          <div className="finance-advance-cell finance-advance-cell--car">
                            <Badge tone="success">{money.format(carAdvanceTotal)}</Badge>
                            <small>{carAdvanceNotes.join(' | ') || 'Viatura própria'}</small>
                          </div>
                        ) : '-'}
                      </td>
                      <td>
                        <div className="finance-pay-total">
                          <StaffPaymentAmount amount={paymentAmount} withVat={assignment.collaborator?.includeVat} />
                          {advanceTotal > 0 ? <small>Bruto {money.format(grossTotal)}</small> : null}
                        </div>
                      </td>
                      <td>
                        {awaitingValidation ? (
                          <Badge tone="warning">Aguardar validação</Badge>
                        ) : <div className="finance-staff-payment-control">
                          <select
                            className={`payment-state finance-staff-payment-state payment-state--${draft.paymentStatus || 'unpaid'}`}
                            disabled={bulkUpdatingPayments || updatingAssignmentId === assignment.id}
                            value={draft.paymentStatus || 'unpaid'}
                            onChange={(event) => changePaymentStatus(assignment, event.target.value)}
                          >
                            {PAYMENT_STATUS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                          </select>
                          {timing.deferred && workflowTab === 'unpaid' ? (
                            <span className="finance-staff-deferral-badge"><Badge tone="warning">
                              {timing.deferredDate
                                ? `Adiado até ${deferredPaymentDateLabel(timing.deferredDate)}`
                                : `Adiado para ${monthLabel(timing.paymentMonth)}`}
                            </Badge></span>
                          ) : null}
                          {draft.paymentStatus === 'paid' ? <input
                            className="finance-staff-payment-date"
                            type="date"
                            aria-label={`Data de pagamento de ${assignment.collaborator?.shortName || assignment.collaborator?.name || 'colaborador'}`}
                            value={draft.paymentDate}
                            disabled={bulkUpdatingPayments || updatingAssignmentId === assignment.id}
                            onChange={(event) => updatePaymentDraft(assignment.id, { paymentDate: event.target.value || '' })}
                            onBlur={(event) => {
                              updatePaymentStatus(
                                assignment,
                                draft.paymentStatus,
                                event.currentTarget.value || null,
                                draft.paymentAdjustment,
                              );
                            }}
                          /> : null}
                        </div>}
                      </td>
                      {staffPaymentTab === 'unpaid' || staffPaymentTab === 'all' ? (
                        <td>
                          {showPaymentActions ? (
                            <div className="finance-staff-actions">
                              <button
                                type="button"
                                className="secondary-button"
                                disabled={bulkUpdatingPayments || updatingAssignmentId === assignment.id}
                                onClick={() => confirmMoveToPaid(assignment)}
                              >
                                Mover para pagos
                              </button>
                              <button
                                type="button"
                                className="secondary-button"
                                disabled={bulkUpdatingPayments || updatingAssignmentId === assignment.id}
                                onClick={() => openPaymentDeferral(assignment)}
                              >
                                {timing.deferred ? 'Alterar data' : 'Adiar pagamento'}
                              </button>
                            </div>
                          ) : '—'}
                        </td>
                      ) : null}
                    </tr>
                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
              {!visibleStaffPaymentGroups.length ? (
                <p className="muted">
                  {staffPaymentSearch.trim()
                    ? 'Sem colaboradores correspondentes neste separador.'
                    : 'Sem registos de staff para os filtros e estado selecionados.'}
                </p>
              ) : null}
            </div>
            {staffPaymentPagination.totalItems ? (
              <footer className="collab-pagination finance-payment-pagination">
                <span className="collab-pagination__summary">
                  A mostrar {staffPaymentPagination.startItem}-{staffPaymentPagination.endItem} de {staffPaymentPagination.totalItems} colaboradores
                </span>
                <label className="collab-pagination__size">
                  <span>Por página</span>
                  <select
                    className="form-control"
                    value={staffPaymentPageSize}
                    onChange={(event) => {
                      setStaffPaymentPageSize(event.target.value);
                      setStaffPaymentPage(1);
                    }}
                  >
                    <option value="10">10</option>
                    <option value="20">20</option>
                    <option value="50">50</option>
                    <option value="all">Tudo</option>
                  </select>
                </label>
                <nav className="collab-pagination__pages" aria-label="Paginação dos pagamentos de staff">
                  <button
                    className="collab-pagination__page"
                    type="button"
                    aria-label="Página anterior"
                    disabled={staffPaymentPagination.currentPage <= 1}
                    onClick={() => setStaffPaymentPage(staffPaymentPagination.currentPage - 1)}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  {staffPaymentPagination.pageNumbers.map((pageNumber) => (
                    <button
                      key={pageNumber}
                      className={`collab-pagination__page ${pageNumber === staffPaymentPagination.currentPage ? 'is-active' : ''}`}
                      type="button"
                      aria-current={pageNumber === staffPaymentPagination.currentPage ? 'page' : undefined}
                      onClick={() => setStaffPaymentPage(pageNumber)}
                    >
                      {pageNumber}
                    </button>
                  ))}
                  <button
                    className="collab-pagination__page"
                    type="button"
                    aria-label="Página seguinte"
                    disabled={staffPaymentPagination.currentPage >= staffPaymentPagination.totalPages}
                    onClick={() => setStaffPaymentPage(staffPaymentPagination.currentPage + 1)}
                  >
                    <ChevronRight size={16} />
                  </button>
                </nav>
              </footer>
            ) : null}
          </Card>
        </div>
      ) : null}

      {activeArea === 'expenses' ? (
        <div className="finance-grid">
          <Card title="Registar Despesa">
            <form className="finance-expense-form finance-expense-form--wide" onSubmit={submitExpense}>
              <label>Data<input type="date" value={expenseForm.date} onChange={(event) => setExpenseForm({ ...expenseForm, date: event.target.value })} /></label>
              <label>Fornecedor<input value={expenseForm.supplier} onChange={(event) => setExpenseForm({ ...expenseForm, supplier: event.target.value })} /></label>
              <label>Categoria
                <select value={expenseForm.category} onChange={(event) => setExpenseForm({ ...expenseForm, category: event.target.value })}>
                  {EXPENSE_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                </select>
              </label>
              <label>Valor<input type="number" step="0.01" min="0" value={expenseForm.amount} onChange={(event) => setExpenseForm({ ...expenseForm, amount: event.target.value })} /></label>
              <label>IVA<input type="number" step="0.01" min="0" value={expenseForm.vatAmount} onChange={(event) => setExpenseForm({ ...expenseForm, vatAmount: event.target.value })} /></label>
              <label>Evento associado
                <select value={expenseForm.referenceId} onChange={(event) => setExpenseForm({ ...expenseForm, referenceId: event.target.value })}>
                  <option value="">Sem evento</option>
                  {eventOptions.map((event) => <option key={event.id} value={event.id}>{event.label}</option>)}
                </select>
              </label>
              <label>Documento
                <input type="file" onChange={(event) => onExpenseFileSelected(event.target.files?.[0])} />
                {expenseForm.documentName ? <small>{expenseForm.documentName}</small> : null}
              </label>
              <label className="check-inline service-check">
                <input type="checkbox" checked={expenseForm.sentToAccountant} onChange={(event) => setExpenseForm({ ...expenseForm, sentToAccountant: event.target.checked })} />
                <span>Enviado para contabilista</span>
              </label>
              <label className="span-2">Notas<input value={expenseForm.description} onChange={(event) => setExpenseForm({ ...expenseForm, description: event.target.value })} /></label>
              <button className="command-button" type="submit" disabled={savingExpense}><Plus size={16} /> {savingExpense ? 'A guardar...' : 'Registar despesa'}</button>
            </form>
            {expenseError ? <p className="notice">{expenseError}</p> : null}
          </Card>

          <div className="finance-grid finance-grid--two">
            <Card title="IVA">
              <div className="finance-kpi-grid finance-kpi-grid--three">
                <div><Landmark size={18} /><span>Estimado a pagar</span><strong>{money.format(dashboard.vatEstimated)}</strong></div>
              </div>
              <div className="finance-month-list">
                {vatByCategory.map(([category, total]) => (
                  <div key={category}><span>{category}</span><strong>{money.format(total)}</strong></div>
                ))}
              </div>
            </Card>

            <Card title="Despesas por Categoria">
              <div className="finance-month-list">
                {expenseByCategory.map(([category, total]) => (
                  <div key={category}><span>{category}</span><strong>{money.format(total)}</strong></div>
                ))}
                {!expenseByCategory.length ? <p className="muted">Sem despesas registadas neste mês.</p> : null}
              </div>
            </Card>
          </div>

          <Card title="Despesas do Mês">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Fornecedor</th>
                    <th>Categoria</th>
                    <th>Evento</th>
                    <th>Valor</th>
                    <th>IVA</th>
                    <th>Contabilista</th>
                  </tr>
                </thead>
                <tbody>
                  {currentMonthExpenses.map((expense) => {
                    const linkedEvent = services.find((event) => Number(event.id) === Number(expense.referenceId));
                    return (
                      <tr key={expense.id}>
                        <td>{expense.date ? date.format(new Date(expense.date)) : '-'}</td>
                        <td>{expense.supplier || '-'}</td>
                        <td>{expense.category}</td>
                        <td>{linkedEvent?.name || '-'}</td>
                        <td>{money.format(num(expense.amount))}</td>
                        <td>{money.format(num(expense.vatAmount))}</td>
                        <td>
                          <select
                            className={`payment-state payment-state--${expense.sentToAccountant ? 'paid' : 'pending'}`}
                            value={expense.sentToAccountant ? 'yes' : 'no'}
                            onChange={(event) => updateExpenseSent(expense, event.target.value === 'yes')}
                          >
                            <option value="no">Não enviado</option>
                            <option value="yes">Enviado</option>
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!currentMonthExpenses.length ? <p className="muted">Sem despesas registadas neste mês.</p> : null}
            </div>
          </Card>
        </div>
      ) : null}

      {activeArea === 'margins' ? (
        <Card title="Comissões e Margens por Evento">
          <div className="accounting-list finance-event-list">
            {currentEventRows.map((row) => {
              const open = expandedEventId === row.id;
              return (
                <article key={row.id} className="accounting-card finance-event-card">
                  <div className="accounting-head">
                    <div className="finance-margin-grid finance-margin-grid--new">
                      <div><small>Evento</small><strong>{row.name}</strong></div>
                      <div><small>Cliente</small><strong>{row.client?.name || row.clientName || '-'}</strong></div>
                      <div><small>Receita</small><strong>{money.format(row.financial.revenue)}</strong></div>
                      <div><small>Staff</small><InternalCostAmount total={row.financial.staff} travel={row.financial.travel} complete={row.financial.costBreakdownComplete} /></div>
                      <div><small>Despesas</small><strong>{money.format(row.financial.operational)}</strong></div>
                      <div><small>Margem</small><strong className={row.financial.margin < 0 ? 'money-negative' : 'money-positive'}>{money.format(row.financial.margin)}</strong></div>
                      <div><small>Margem %</small><strong>{row.financial.marginPct.toFixed(1)}%</strong></div>
                      <div>
                        <small>Faturação</small>
                        <select
                          className={`payment-state payment-state--${row.billingStatus || 'pending'}`}
                          value={row.billingStatus || 'pending'}
                          disabled={updatingEventId === row.id}
                          onChange={(event) => updateEventBillingStatus(row.id, event.target.value)}
                        >
                          {BILLING_STATUS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={open ? 'Ocultar detalhes' : 'Ver detalhes'}
                      onClick={() => setExpandedEventId(open ? null : row.id)}
                    >
                      {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </button>
                  </div>
                  {open ? (
                    <div className="accounting-body">
                      <table>
                        <thead>
                          <tr>
                            <th>Colaborador</th>
                            <th>Função</th>
                            <th>Horas</th>
                            <th>Valor/hora</th>
                            <th>Adiantamentos</th>
                            <th>Carro</th>
                            <th>A pagar</th>
                            <th>Estado de pagamento</th>
                            <th>Data pagamento</th>
                          </tr>
                        </thead>
                        <tbody>
                          {billableAssignments(row).map((assignment) => (
                            <tr key={assignment.id}>
                              <td>{assignment.collaborator?.shortName || assignment.collaborator?.name || '-'}</td>
                              <td>{assignment.role || '-'}</td>
                              <td>{durationHours(assignmentHours(assignment))}</td>
                              <td>{money.format(num(assignment.hourlyRate))}</td>
                              <td>{assignmentAdvanceTotal(assignment) > 0 ? money.format(assignmentAdvanceTotal(assignment)) : '-'}</td>
                              <td>{assignmentCarAdvanceTotal(assignment) > 0 ? money.format(assignmentCarAdvanceTotal(assignment)) : '-'}</td>
                              <td>{money.format(assignmentOutstandingPay(assignment))}</td>
                              <td>
                                <select
                                  className={`payment-state payment-state--${assignment.paymentStatus || 'unpaid'}`}
                                  disabled={updatingAssignmentId === assignment.id}
                                  value={assignment.paymentStatus || 'unpaid'}
                                  onChange={(event) => updatePaymentStatus(assignment, event.target.value, assignment.paymentDate || null)}
                                >
                                  {PAYMENT_STATUS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                                </select>
                              </td>
                              <td>
                                <input
                                  type="date"
                                  value={assignment.paymentDate ? String(assignment.paymentDate).slice(0, 10) : ''}
                                  disabled={updatingAssignmentId === assignment.id}
                                  onChange={(event) => updatePaymentStatus(assignment, assignment.paymentStatus || 'unpaid', event.target.value || null)}
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </article>
              );
            })}
            {!currentEventRows.length ? <p className="muted">Sem eventos neste mês.</p> : null}
          </div>
        </Card>
      ) : null}

      {activeArea === 'treasury' ? (
        <div className="finance-grid finance-grid--two">
          <Card title="Conta Bancária">
            <div className="finance-treasury">
              <label>Conta bancária
                <input type="number" step="0.01" value={bankBalance} onChange={(event) => setBankBalance(event.target.value)} />
              </label>
              <button className="secondary-button" type="button" onClick={saveBankBalance} disabled={savingBankBalance}>
                {savingBankBalance ? 'A guardar...' : 'Atualizar'}
              </button>
            </div>
            <div className="finance-kpi-grid">
              <div><Banknote size={18} /><span>Conta bancária</span><strong>{money.format(treasury.bank)}</strong></div>
              <div><ReceiptText size={18} /><span>A receber</span><strong>{money.format(treasury.receivable)}</strong></div>
              <div><FileText size={18} /><span>A pagar</span><strong>{money.format(treasury.payable)}</strong></div>
              <div><TrendingUp size={18} /><span>Saldo projetado</span><strong className={treasury.projected < 0 ? 'money-negative' : 'money-positive'}>{money.format(treasury.projected)}</strong></div>
            </div>
          </Card>

          <Card title="Planeamento de Recebimentos">
            <div className="finance-list">
              {topItems([...invoices]
                .filter((invoice) => invoiceIsIssued(invoice) && !invoiceIsPaid(invoice))
                .map((invoice) => ({
                  invoice,
                  dueDate: effectiveInvoiceDueDate(invoice, invoice.client),
                }))
                .sort((a, b) => {
                  if (!a.dueDate) return 1;
                  if (!b.dueDate) return -1;
                  return a.dueDate.getTime() - b.dueDate.getTime();
                }), 8)
                .map(({ invoice, dueDate }) => (
                  <article key={invoice.id} className="finance-list-item finance-list-item--wide">
                    <div>
                      <strong>{invoice.client?.name || '-'}</strong>
                      <small>
                        {invoice.number} · vencimento {dueDate ? date.format(dueDate) : 'por configurar'}
                      </small>
                    </div>
                    <Badge tone={dueDate && dayDiffFromToday(dueDate) > 0 ? 'danger' : 'info'}>
                      {statusLabel(INVOICE_STATUS, invoice.status)}
                    </Badge>
                    <strong>{money.format(num(invoice.total))}</strong>
                  </article>
                ))}
              {!invoices.some((invoice) => invoiceIsIssued(invoice) && !invoiceIsPaid(invoice))
                ? <p className="muted">Sem recebimentos pendentes.</p>
                : null}
            </div>
          </Card>
        </div>
      ) : null}

      {activeArea === 'documents' ? (
        <Card title="Documentos para Contabilidade">
          <div className="finance-list">
            {expenses.filter((expense) => expense.documentName).map((expense) => (
              <article key={expense.id} className="finance-list-item finance-list-item--wide">
                <div>
                  <strong>{expense.documentName}</strong>
                  <small>{expense.supplier || expense.category} · {expense.date ? date.format(new Date(expense.date)) : '-'}</small>
                </div>
                <span>{money.format(num(expense.amount))}</span>
                <select
                  className={`payment-state payment-state--${expense.sentToAccountant ? 'paid' : 'pending'}`}
                  value={expense.sentToAccountant ? 'yes' : 'no'}
                  onChange={(event) => updateExpenseSent(expense, event.target.value === 'yes')}
                >
                  <option value="no">Não enviado</option>
                  <option value="yes">Enviado</option>
                </select>
              </article>
            ))}
            {!expenses.some((expense) => expense.documentName) ? <p className="muted">Sem documentos carregados.</p> : null}
          </div>
        </Card>
      ) : null}

      {managedEventId && services.some((event) => Number(event.id) === Number(managedEventId)) ? <ClientReceiptManager
        key={managedEventId} event={services.find((event) => Number(event.id) === Number(managedEventId))}
        invoices={invoices.filter((invoice) => invoiceIncludesEvent(invoice, managedEventId))}
        onClose={() => setManagedEventId(null)} onInvoiceStatusChange={updateInvoiceStatus}
        onChanged={async () => { await reload({ background: true }); await reloadInvoices({ background: true }); }} /> : null}
      {editingStaffAssignment ? (
        <Modal title="Ajuste de Staff" onClose={() => { if (!savingStaffAdjustment) setStaffAdjustment(null); }} preventFocusScroll>
          <div className="resource-form">
            <div className="finance-payment-notes-context">
              <div><strong>{editingStaffAssignment.collaborator?.name || '-'}</strong><span>{editingStaffAssignment.event?.name || '-'}</span></div>
              {savedStaffGain > 0 ? <Badge tone="success">Designado como ganho</Badge> : null}
            </div>
            <div className="form-grid">
              <label>Ajuste
                <input value={staffAdjustment.value} inputMode="decimal" disabled={savingStaffAdjustment}
                  onChange={(event) => { setStaffAdjustment({ ...staffAdjustment, value: event.target.value }); setStaffAdjustmentError(''); }} />
              </label>
              <label>Valor a pagar<input readOnly value={staffAdjustmentBalance === null ? '—' : money.format(staffAdjustmentBalance)} /></label>
            </div>
            {!validStaffAdjustment ? <p className="notice">Indica um valor com até duas casas decimais.</p> : null}
            {validStaffAdjustment && staffAdjustmentAmount < 0 && !canSaveAsStaffGain ? (
              <p className="muted">{editingStaffAssignment.paymentStatus === 'paid'
                && staffAdjustmentAmount !== decimalValue(editingStaffAssignment.paymentAdjustment)
                ? 'Num pagamento concluído, só podes designar como ganho o ajuste já guardado.'
                : 'O ganho não pode exceder o valor base a ajustar.'}</p>
            ) : null}
            {staffAdjustmentError ? <p className="notice" role="alert">{staffAdjustmentError}</p> : null}
            <footer className="form-actions finance-staff-adjustment-actions">
              <button type="button" className="secondary-button" disabled={savingStaffAdjustment} onClick={() => setStaffAdjustment(null)}>Cancelar</button>
              <button type="button" className={canSaveAsStaffGain ? 'secondary-button' : 'command-button'} disabled={!validStaffAdjustment || savingStaffAdjustment}
                onClick={() => saveStaffAdjustment(false)}>Guardar ajuste</button>
              {canSaveAsStaffGain ? <button type="button" className="command-button" disabled={savingStaffAdjustment}
                onClick={() => saveStaffAdjustment(true)}><TrendingUp size={15} aria-hidden="true" />Guardar como ganho da empresa</button> : null}
            </footer>
          </div>
        </Modal>
      ) : null}
      {paymentDeferral ? (
        <Modal title={paymentDeferral.timing.deferred ? 'Alterar data do pagamento' : 'Adiar pagamento'}
          onClose={() => { if (!paymentDeferralSaving) setPaymentDeferral(null); }} preventFocusScroll>
          <form className="resource-form finance-staff-deferral-form" onSubmit={(event) => { event.preventDefault(); savePaymentDeferral(paymentDeferral.date); }}>
            <div className="finance-payment-notes-context">
              <div>
                <strong>{paymentDeferral.assignment.collaborator?.shortName || paymentDeferral.assignment.collaborator?.name || '-'}</strong>
                <span>{paymentDeferral.assignment.event?.name || '-'} · {date.format(new Date(assignmentWorkDateValue(paymentDeferral.assignment)))}</span>
                <span>Mês original: {monthLabel(paymentDeferral.timing.defaultMonth)}</span>
              </div>
              <strong>{money.format(assignmentOutstandingPay(paymentDeferral.assignment))}</strong>
            </div>
            <label>Data prevista de pagamento
              <input className="form-control" type="date" required value={paymentDeferral.date} disabled={paymentDeferralSaving}
                onChange={(event) => { setPaymentDeferral({ ...paymentDeferral, date: event.target.value }); setPaymentDeferralError(''); }} />
            </label>
            {paymentDeferralError ? <p className="notice" role="alert">{paymentDeferralError}</p> : null}
            <footer className="form-actions finance-staff-adjustment-actions">
              {paymentDeferral.timing.deferred ? (
                <button type="button" className="secondary-button" disabled={paymentDeferralSaving}
                  onClick={() => savePaymentDeferral(null)}>Repor mês original</button>
              ) : null}
              <button type="button" className="secondary-button" disabled={paymentDeferralSaving}
                onClick={() => setPaymentDeferral(null)}>Cancelar</button>
              <button type="submit" className="command-button" disabled={paymentDeferralSaving || !isStaffPaymentDeferredDate(paymentDeferral.date)}>
                {paymentDeferralSaving ? 'A guardar...' : 'Guardar data'}
              </button>
            </footer>
          </form>
        </Modal>
      ) : null}
      {paymentNotesAssignment ? (
        <Modal title="Notas internas do pagamento" onClose={closePaymentNotes}>
          <div className="resource-form finance-payment-notes-form">
            <div className="finance-payment-notes-context">
              <span className="finance-payment-notes-context__icon" aria-hidden="true">
                <NotebookPen size={18} />
              </span>
              <div>
                <strong>{paymentNotesAssignment.collaborator?.shortName || paymentNotesAssignment.collaborator?.name || '-'}</strong>
                <span>{paymentNotesAssignment.event?.name || '-'}</span>
              </div>
            </div>
            <div className="finance-payment-notes-editor">
              <textarea
                autoFocus
                value={paymentNotesDraft}
                placeholder="Escreva aqui as notas internas deste pagamento..."
                onChange={(event) => setPaymentNotesDraft(event.target.value)}
              />
            </div>
            <footer className="form-actions form-actions--save-cancel finance-payment-notes-actions">
              <button className="secondary-button" type="button" onClick={closePaymentNotes} disabled={savingPaymentNotes}>Cancelar</button>
              <button className="command-button" type="button" onClick={savePaymentNotes} disabled={savingPaymentNotes}>
                {savingPaymentNotes ? 'A guardar...' : 'Guardar'}
              </button>
            </footer>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}






