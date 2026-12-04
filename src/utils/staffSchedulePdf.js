import { effectiveRowDateKey, effectiveRowStartTime } from './timeValidationFilters.js';
import { durationHours } from './formatters.js';
import { clientBillingChargeHours, clientHourBillingMode } from './clientHourBilling.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatDate(value) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

function formatTime(value) {
  return value || '--:--';
}

function formatHours(value) {
  return durationHours(value);
}

function formatHoursCell(value) {
  return durationHours(value);
}

function formatMoney(value) {
  const parsed = Number(value || 0);
  return `${(Number.isFinite(parsed) ? parsed : 0).toFixed(2).replace('.', ',')}€`;
}

function parseMoney(value) {
  if (value === undefined || value === null || value === '') return 0;
  const raw = String(value)
    .replace(/€/g, '')
    .replace(/\b(?:eur|euros?)\b/gi, '')
    .replace(/\s/g, '')
    .trim();
  const commaIndex = raw.lastIndexOf(',');
  const dotIndex = raw.lastIndexOf('.');
  let normalized = raw;

  if (commaIndex >= 0 && dotIndex >= 0) {
    normalized = commaIndex > dotIndex
      ? raw.replace(/\./g, '').replace(',', '.')
      : raw.replace(/,/g, '');
  } else if (commaIndex >= 0) {
    normalized = raw.replace(',', '.');
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseRequiredRoles(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function clientRateForRole(event, role) {
  const required = parseRequiredRoles(event?.requiredRoles).find((item) => item?.role === role);
  return parseMoney(required?.agreedRate ?? required?.rate);
}

function csvCell(value) {
  const text = String(value ?? '');
  if (!/[;"\n\r]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

function rowSortValue(row) {
  return [
    new Date(effectiveRowDateKey(row) || 0).getTime(),
    effectiveRowStartTime(row),
    String(row?.event?.name || ''),
    String(row?.assignment?.collaborator?.shortName || row?.assignment?.collaborator?.name || ''),
  ].join('|');
}

export function buildStaffScheduleRows(rows) {
  return [...(rows || [])]
    .filter((row) => row?.event && row?.assignment)
    .sort((a, b) => rowSortValue(a).localeCompare(rowSortValue(b), 'pt'))
    .map((row) => {
      const hours = Number(row.staffScheduleHours ?? row.staffHours ?? 0);
      const billableHours = Number(row.clientHours ?? hours);
      const rate = clientRateForRole(row.event, row.assignment.role);
      return {
        eventId: row.event.id,
        eventName: row.event.name || '-',
        clientName: row.event.client?.name || row.event.clientName || '-',
        eventDate: formatDate(effectiveRowDateKey(row)),
        location: row.event.location || '-',
        collaboratorName: row.assignment.collaborator?.shortName || row.assignment.collaborator?.name || '-',
        collaboratorNif: row.assignment.collaborator?.nif || '-',
        role: row.assignment.role || '-',
        workLocationsEnabled: Boolean(row.event.workLocationsEnabled),
        workLocationName: row.event.workLocationsEnabled
          ? (row.assignment.workLocation?.name || '-')
          : '',
        checkIn: formatTime(row.assignment.checkIn),
        checkOut: formatTime(row.assignment.checkOut),
        hours,
        billableHours,
        rate,
        totalValue: Number((billableHours * rate).toFixed(2)),
        notes: row.assignment.validationNotes || '',
      };
    });
}

function groupByEvent(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = String(row.eventId ? `${row.eventId}-${row.eventDate}` : `${row.eventName}-${row.eventDate}`);
    if (!map.has(key)) {
      map.set(key, {
        eventId: row.eventId,
        eventName: row.eventName,
        clientName: row.clientName,
        eventDate: row.eventDate,
        location: row.location,
        workLocationsEnabled: row.workLocationsEnabled,
        rows: [],
      });
    }
    map.get(key).rows.push(row);
  }
  return [...map.values()];
}

export function buildStaffSchedulePdfHtml(rows, options = {}) {
  const scheduleRows = buildStaffScheduleRows(rows);
  const groups = groupByEvent(scheduleRows);
  const showWorkLocation = scheduleRows.some((row) => row.workLocationsEnabled);
  const generatedAt = options.generatedAt || new Date();
  const generatedAtLabel = new Intl.DateTimeFormat('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(generatedAt);
  const totalHours = scheduleRows.reduce((sum, row) => sum + Number(row.hours || 0), 0);
  const totalValue = scheduleRows.reduce((sum, row) => sum + Number(row.totalValue || 0), 0);

  const sections = groups.map((group) => {
    const groupValue = group.rows.reduce((sum, row) => sum + Number(row.totalValue || 0), 0);
    return `
    <section class="event-block">
      <header>
        <div>
          <span>Evento/Serviço</span>
          <strong>${escapeHtml(group.eventName)}</strong>
        </div>
        <div>
          <span>Cliente</span>
          <strong>${escapeHtml(group.clientName)}</strong>
        </div>
        <div>
          <span>Data</span>
          <strong>${escapeHtml(group.eventDate)}</strong>
        </div>
        <div>
          <span>Local</span>
          <strong>${escapeHtml(group.location)}</strong>
        </div>
        <div>
          <span>Valor total</span>
          <strong>${escapeHtml(formatMoney(groupValue))}</strong>
        </div>
      </header>
      <table>
        <thead>
          <tr>
            <th>Colaborador</th>
            ${showWorkLocation ? '<th>Local de Trabalho</th>' : ''}
            <th>Função</th>
            <th>Entrada Staff</th>
            <th>Saída Staff</th>
            <th>Total</th>
            <th>Notas</th>
          </tr>
        </thead>
        <tbody>
          ${group.rows.map((row) => `
            <tr>
              <td>${escapeHtml(row.collaboratorName)}</td>
              ${showWorkLocation ? `<td>${escapeHtml(row.workLocationName || '-')}</td>` : ''}
              <td>${escapeHtml(row.role)}</td>
              <td>${escapeHtml(row.checkIn)}</td>
              <td>${escapeHtml(row.checkOut)}</td>
              <td>${escapeHtml(formatHours(row.hours))}</td>
              <td>${escapeHtml(row.notes || '-')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </section>
  `;
  }).join('');

  return `<!doctype html>
<html lang="pt">
<head>
  <meta charset="utf-8" />
  <title>Horários Staff</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      color: #111827;
      background: #ffffff;
      font: 12px/1.45 Arial, sans-serif;
    }
    .page {
      width: 100%;
      max-width: 1120px;
      margin: 0 auto;
      padding: 28px;
    }
    .report-header {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 18px;
      align-items: start;
      padding-bottom: 16px;
      border-bottom: 2px solid #111827;
      margin-bottom: 18px;
    }
    h1 {
      margin: 0 0 6px;
      font-size: 24px;
      letter-spacing: 0;
    }
    .report-header p,
    .report-meta span,
    .event-block header span {
      margin: 0;
      color: #6b7280;
      font-size: 11px;
      text-transform: uppercase;
    }
    .report-meta {
      display: grid;
      gap: 6px;
      min-width: 220px;
      text-align: right;
    }
    .report-meta strong,
    .event-block header strong {
      display: block;
      color: #111827;
      font-size: 13px;
    }
    .event-block {
      break-inside: avoid;
      border: 1px solid #d1d5db;
      border-radius: 8px;
      margin-bottom: 16px;
      overflow: hidden;
    }
    .event-block header {
      display: grid;
      grid-template-columns: minmax(180px, 1.4fr) minmax(150px, 1fr) 110px minmax(140px, 1fr) 110px;
      gap: 10px;
      padding: 12px;
      background: #f3f4f6;
      border-bottom: 1px solid #d1d5db;
    }
    .summary-row {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 16px;
    }
    .summary-row div {
      border: 1px solid #bae6fd;
      border-radius: 8px;
      background: #e0f2fe;
      color: #075985;
      padding: 10px 12px;
    }
    .summary-row span {
      display: block;
      font-size: 11px;
      text-transform: uppercase;
    }
    .summary-row strong {
      display: block;
      margin-top: 4px;
      color: #0c4a6e;
      font-size: 15px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th,
    td {
      padding: 8px 10px;
      border-bottom: 1px solid #e5e7eb;
      text-align: left;
      vertical-align: top;
    }
    th {
      color: #374151;
      background: #fafafa;
      font-size: 10px;
      text-transform: uppercase;
    }
    tr:last-child td { border-bottom: 0; }
    .empty {
      padding: 28px;
      border: 1px dashed #d1d5db;
      color: #6b7280;
      text-align: center;
    }
    @media print {
      @page { size: A4 landscape; margin: 12mm; }
      .page { padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <main class="page">
    <header class="report-header">
      <div>
        <h1>Horários registados pelo Staff</h1>
        <p>Relatório para envio ao cliente</p>
      </div>
      <div class="report-meta">
        <div><span>Cliente</span><strong>${escapeHtml(options.clientLabel || 'Todos os clientes')}</strong></div>
        <div><span>Período</span><strong>${escapeHtml(options.monthLabel || options.periodLabel || '-')}</strong></div>
        <div><span>Gerado em</span><strong>${escapeHtml(generatedAtLabel)}</strong></div>
      </div>
    </header>
    <section class="summary-row">
      <div><span>Total geral de horas Staff</span><strong>${escapeHtml(formatHours(totalHours))}</strong></div>
      <div><span>Valor total dos serviços</span><strong>${escapeHtml(formatMoney(totalValue))}</strong></div>
    </section>
    ${sections || '<div class="empty">Sem horários Staff registados para os filtros selecionados.</div>'}
  </main>
</body>
</html>`;
}

export function buildStaffScheduleCsv(rows) {
  const scheduleRows = buildStaffScheduleRows(rows);
  const showWorkLocation = scheduleRows.some((row) => row.workLocationsEnabled);
  const headers = [
    'Cliente',
    'Evento/Serviço',
    'Data',
    'Local',
    'Colaborador',
    'NIF',
    ...(showWorkLocation ? ['Local de Trabalho'] : []),
    'Função',
    'Entrada Staff',
    'Saída Staff',
    'Total horas',
    'Valor/h',
    'Valor total',
    'Notas',
  ];
  const lines = [
    headers.map(csvCell).join(';'),
    ...scheduleRows.map((row) => [
      row.clientName,
      row.eventName,
      row.eventDate,
      row.location,
      row.collaboratorName,
      row.collaboratorNif,
      ...(showWorkLocation ? [row.workLocationName || '-'] : []),
      row.role,
      row.checkIn,
      row.checkOut,
      formatHoursCell(row.hours),
      formatMoney(row.rate),
      formatMoney(row.totalValue),
      row.notes || '',
    ].map(csvCell).join(';')),
  ];
  return `\uFEFF${lines.join('\n')}`;
}

function groupByEventWorkbook(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = row.eventId ? `id:${row.eventId}` : [row.eventName, row.clientName, row.location].join('|');
    if (!map.has(key)) {
      map.set(key, {
        eventId: row.eventId,
        eventName: row.eventName,
        clientName: row.clientName,
        location: row.location,
        rows: [],
      });
    }
    map.get(key).rows.push(row);
  }
  return [...map.values()];
}

function workbookDateSortValue(value) {
  const match = String(value || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return 0;
  return Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
}

function workbookPeriod(rows) {
  const dates = [...new Set(rows.map((row) => row.eventDate).filter((value) => value && value !== '-'))]
    .sort((a, b) => workbookDateSortValue(a) - workbookDateSortValue(b));
  if (!dates.length) return '-';
  if (dates.length === 1) return dates[0];
  return `${dates[0]} a ${dates[dates.length - 1]}`;
}

function workbookLocation(rows) {
  const locations = [...new Set(rows.map((row) => row.location).filter((value) => value && value !== '-'))];
  if (!locations.length) return '-';
  return locations.length === 1 ? locations[0] : 'Varios locais';
}

function safeWorkbookSheetName(value, usedNames) {
  const base = String(value || 'Evento')
    .replace(/[\[\]:*?/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || 'Evento';
  let name = base;
  let suffix = 2;
  while (usedNames.has(name)) {
    const suffixText = ` (${suffix})`;
    name = `${base.slice(0, 31 - suffixText.length)}${suffixText}`;
    suffix += 1;
  }
  usedNames.add(name);
  return name;
}

function workbookColumnName(XLSX, index) {
  return XLSX.utils.encode_col(index);
}

function styleWorkbookRange(XLSX, sheet, startRow, endRow, startColumn, endColumn, style) {
  for (let row = startRow; row <= endRow; row += 1) {
    for (let column = startColumn; column <= endColumn; column += 1) {
      const address = XLSX.utils.encode_cell({ r: row, c: column });
      if (!sheet[address]) sheet[address] = { t: 's', v: '' };
      sheet[address].s = { ...(sheet[address].s || {}), ...style };
    }
  }
}

function mergeWorkbookCells(XLSX, sheet, startRow, endRow, startColumn, endColumn) {
  sheet['!merges'] = sheet['!merges'] || [];
  sheet['!merges'].push({
    s: { r: startRow, c: startColumn },
    e: { r: endRow, c: endColumn },
  });
}

/**
 * Creates a real XLSX workbook with one worksheet per event. Continuous
 * events are kept together, so all their service days share one worksheet.
 * XLSX is injected to keep this utility usable in the browser and in tests.
 */
export function createStaffScheduleWorkbook(rows, options = {}) {
  const XLSX = options.XLSX;
  if (!XLSX?.utils?.book_new || !XLSX?.utils?.aoa_to_sheet || !XLSX?.utils?.book_append_sheet) {
    throw new Error('XLSX engine is required to create the staff schedule workbook.');
  }

  const isMinuteRow = (row) => row?.event && row?.assignment
    && clientHourBillingMode(row.event, row.assignment) === 'minute';
  const showClientBilling = (rows || []).some(isMinuteRow);
  const scheduleRows = buildStaffScheduleRows((rows || []).map((row) => isMinuteRow(row)
    ? { ...row, clientHours: clientBillingChargeHours(row.assignment, row.event) }
    : row));
  const groups = groupByEventWorkbook(scheduleRows);
  const showWorkLocation = scheduleRows.some((row) => row.workLocationsEnabled);
  const headers = [
    'Cliente',
    'Evento/Serviço',
    'Data',
    'Local',
    'Colaborador',
    'NIF',
    ...(showWorkLocation ? ['Local de Trabalho'] : []),
    'Função',
    'Entrada Staff',
    'Saída Staff',
    showClientBilling ? 'Horas Staff' : 'Total horas',
    ...(showClientBilling ? ['Horas faturáveis'] : []),
    'Notas',
  ];
  const columnCount = headers.length;
  const hoursColumn = workbookColumnName(XLSX, headers.indexOf(showClientBilling ? 'Horas Staff' : 'Total horas'));
  const billingColumn = showClientBilling ? workbookColumnName(XLSX, headers.indexOf('Horas faturáveis')) : null;
  const valueColumn = workbookColumnName(XLSX, columnCount);
  const hoursFormat = '[h]:mm"h"';
  const billingFormat = '[h]"h"mm';
  const moneyFormat = '#,##0.00" \u20ac"';
  const rightLabelColumn = Math.max(2, Math.floor(columnCount / 2));
  const usedNames = new Set();
  const workbook = XLSX.utils.book_new();

  for (const group of groups) {
    const groupHours = group.rows.reduce((sum, row) => sum + Number(row.hours || 0), 0);
    const billingDuration = (hours) => Math.round(hours * 60) / 1440;
    const groupBillingDuration = group.rows.reduce((sum, row) => sum + billingDuration(row.billableHours), 0);
    const groupValue = group.rows.reduce((sum, row) => sum + Number(row.totalValue || 0), 0);
    const metadataRow = (leftLabel, leftValue, rightLabel, rightValue) => {
      const row = Array(columnCount).fill('');
      row[0] = leftLabel;
      row[1] = leftValue;
      row[rightLabelColumn] = rightLabel;
      row[rightLabelColumn + 1] = rightValue;
      return row;
    };
    const data = [
      ['Horários registados pelo Staff', ...Array(columnCount - 1).fill('')],
      metadataRow('Evento/Serviço', group.eventName, 'Cliente', group.clientName),
      metadataRow('Período', workbookPeriod(group.rows), 'Local', workbookLocation(group.rows)),
      metadataRow('Total de horas Staff', groupHours / 24, 'Valor total dos serviços', groupValue),
      showClientBilling ? metadataRow('Total de horas faturáveis', groupBillingDuration, '', '') : [],
      [...headers, 'Valor do serviço'],
      ...group.rows.map((row) => [
        row.clientName,
        row.eventName,
        row.eventDate,
        row.location,
        row.collaboratorName,
        row.collaboratorNif,
        ...(showWorkLocation ? [row.workLocationName || '-'] : []),
        row.role,
        row.checkIn,
        row.checkOut,
        row.hours / 24,
        ...(showClientBilling ? [billingDuration(row.billableHours)] : []),
        row.notes || '-',
        row.totalValue,
      ]),
    ];
    const sheet = XLSX.utils.aoa_to_sheet(data);
    const lastRow = data.length;
    sheet.B4 = { t: 'n', v: groupHours / 24, f: `SUBTOTAL(109,${hoursColumn}7:${hoursColumn}${lastRow})`, z: hoursFormat };
    if (showClientBilling) {
      sheet.B5 = { t: 'n', v: groupBillingDuration, f: `SUBTOTAL(109,${billingColumn}7:${billingColumn}${lastRow})`, z: billingFormat };
    }
    sheet[`${workbookColumnName(XLSX, rightLabelColumn + 1)}4`] = {
      t: 'n', v: groupValue, f: `ROUND(SUBTOTAL(109,${valueColumn}7:${valueColumn}${lastRow}),2)`, z: moneyFormat,
    };
    for (let row = 7; row <= lastRow; row += 1) {
      sheet[`${hoursColumn}${row}`].z = hoursFormat;
      if (showClientBilling) sheet[`${billingColumn}${row}`].z = billingFormat;
      sheet[`${valueColumn}${row}`].z = moneyFormat;
    }
    const labelStyle = {
      font: { bold: true, color: { rgb: '666666' } },
      alignment: { vertical: 'center' },
    };
    const titleStyle = {
      font: { bold: true, color: { rgb: '111111' }, sz: 16 },
      fill: { patternType: 'solid', fgColor: { rgb: 'E2E2E2' } },
      alignment: { vertical: 'center' },
    };
    const headerStyle = {
      font: { bold: true, color: { rgb: '111111' } },
      fill: { patternType: 'solid', fgColor: { rgb: 'EAEAEA' } },
      border: { bottom: { style: 'thin', color: { rgb: 'A6A6A6' } } },
      alignment: { vertical: 'center', wrapText: true },
    };
    const summaryStyle = {
      font: { bold: true, color: { rgb: '111111' } },
      fill: { patternType: 'solid', fgColor: { rgb: 'F2F2F2' } },
      border: { top: { style: 'thin', color: { rgb: 'A6A6A6' } }, bottom: { style: 'thin', color: { rgb: 'A6A6A6' } } },
      alignment: { vertical: 'center', wrapText: true },
    };
    styleWorkbookRange(XLSX, sheet, 0, lastRow - 1, 0, columnCount, {
      font: { color: { rgb: '111111' } },
      fill: { patternType: 'solid', fgColor: { rgb: 'FFFFFF' } },
    });
    mergeWorkbookCells(XLSX, sheet, 0, 0, 0, columnCount - 1);
    styleWorkbookRange(XLSX, sheet, 0, 0, 0, columnCount - 1, titleStyle);
    styleWorkbookRange(XLSX, sheet, 1, 3, 0, 0, labelStyle);
    styleWorkbookRange(XLSX, sheet, 1, 3, rightLabelColumn, rightLabelColumn, labelStyle);
    styleWorkbookRange(XLSX, sheet, 3, 3, 0, columnCount - 1, summaryStyle);
    if (showClientBilling) styleWorkbookRange(XLSX, sheet, 4, 4, 0, columnCount - 1, summaryStyle);
    styleWorkbookRange(XLSX, sheet, 5, 5, 0, columnCount - 1, headerStyle);
    sheet['!cols'] = [
      { wch: 26 },
      { wch: 31 },
      { wch: 12 },
      { wch: 28 },
      { wch: 25 },
      { wch: 14 },
      ...(showWorkLocation ? [{ wch: 20 }] : []),
      { wch: 18 },
      { wch: 14 },
      { wch: 14 },
      { wch: 14 },
      ...(showClientBilling ? [{ wch: 18 }] : []),
      { wch: 34 },
      { wch: 18, hidden: true },
    ];
    sheet['!rows'] = [{ hpt: 26 }, { hpt: 20 }, { hpt: 20 }, { hpt: 32 }, { hpt: showClientBilling ? 32 : 8 }, { hpt: 22 }];
    // Keep the hidden per-service value inside the filter/sort range so it
    // always follows its collaborator when Excel reorders the visible columns.
    sheet['!autofilter'] = { ref: `A6:${valueColumn}${lastRow}` };
    sheet['!freeze'] = { xSplit: 0, ySplit: 6, topLeftCell: 'A7', activePane: 'bottomRight', state: 'frozen' };
    XLSX.utils.book_append_sheet(workbook, sheet, safeWorkbookSheetName(group.eventName, usedNames));
  }

  if (!groups.length) {
    const sheet = XLSX.utils.aoa_to_sheet([['Horários registados pelo Staff'], ['Sem horários Staff registados para os filtros selecionados.']]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Sem registos');
  }

  return workbook;
}

export function buildStaffScheduleExcelHtml(rows, options = {}) {
  const scheduleRows = buildStaffScheduleRows(rows);
  const groups = groupByEvent(scheduleRows);
  const showWorkLocation = scheduleRows.some((row) => row.workLocationsEnabled);
  const columnCount = showWorkLocation ? 12 : 11;
  const totalLabelColumnCount = columnCount - 2;
  const generatedAt = options.generatedAt || new Date();
  const generatedAtLabel = new Intl.DateTimeFormat('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(generatedAt);
  const totalHours = scheduleRows.reduce((sum, row) => sum + Number(row.hours || 0), 0);
  const totalValue = scheduleRows.reduce((sum, row) => sum + Number(row.totalValue || 0), 0);

  const groupRows = groups.map((group) => {
    const groupHours = group.rows.reduce((sum, row) => sum + Number(row.hours || 0), 0);
    const groupValue = group.rows.reduce((sum, row) => sum + Number(row.totalValue || 0), 0);
    return `
      <tr class="event-title">
        <td colspan="${columnCount}">${escapeHtml(group.eventName)}</td>
      </tr>
      <tr class="event-meta">
        <td colspan="2"><strong>Cliente</strong><br>${escapeHtml(group.clientName)}</td>
        <td colspan="2"><strong>Data</strong><br>${escapeHtml(group.eventDate)}</td>
        <td colspan="3"><strong>Local</strong><br>${escapeHtml(group.location)}</td>
        <td colspan="${showWorkLocation ? 4 : 3}"><strong>Total horas</strong><br>${escapeHtml(formatHours(groupHours))}</td>
        <td><strong>Valor total</strong><br>${escapeHtml(formatMoney(groupValue))}</td>
      </tr>
      <tr class="table-head">
        <td>Cliente</td>
        <td>Evento/Serviço</td>
        <td>Data</td>
        <td>Local</td>
        <td>Colaborador</td>
        <td>NIF</td>
        ${showWorkLocation ? '<td>Local de Trabalho</td>' : ''}
        <td>Função</td>
        <td>Entrada Staff</td>
        <td>Saída Staff</td>
        <td>Total horas</td>
        <td>Notas</td>
      </tr>
      ${group.rows.map((row) => `
        <tr>
          <td>${escapeHtml(row.clientName)}</td>
          <td>${escapeHtml(row.eventName)}</td>
          <td>${escapeHtml(row.eventDate)}</td>
          <td>${escapeHtml(row.location)}</td>
          <td>${escapeHtml(row.collaboratorName)}</td>
          <td>${escapeHtml(row.collaboratorNif)}</td>
          ${showWorkLocation ? `<td>${escapeHtml(row.workLocationName || '-')}</td>` : ''}
          <td>${escapeHtml(row.role)}</td>
          <td class="time-cell">${escapeHtml(row.checkIn)}</td>
          <td class="time-cell">${escapeHtml(row.checkOut)}</td>
          <td class="number-cell">${escapeHtml(formatHoursCell(row.hours))}</td>
          <td>${escapeHtml(row.notes || '-')}</td>
        </tr>
      `).join('')}
      <tr class="event-total">
        <td colspan="${totalLabelColumnCount}">Total evento</td>
        <td class="number-cell">${escapeHtml(formatHoursCell(groupHours))}</td>
        <td class="money-cell">${escapeHtml(formatMoney(groupValue))}</td>
      </tr>
      <tr class="spacer"><td colspan="${columnCount}"></td></tr>
    `;
  }).join('');

  return `<!doctype html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="utf-8" />
  <meta name="ProgId" content="Excel.Sheet" />
  <meta name="Generator" content="ExtraSolutio" />
  <style>
    body {
      font-family: Arial, sans-serif;
      color: #111827;
    }
    table {
      border-collapse: collapse;
      width: 100%;
    }
    td {
      border: 1px solid #d1d5db;
      padding: 7px 9px;
      vertical-align: top;
      mso-number-format: "\\@";
    }
    .report-title td {
      background: #111827;
      color: #ffffff;
      font-size: 18px;
      font-weight: 700;
      border-color: #111827;
      padding: 12px;
    }
    .report-meta td {
      background: #f3f4f6;
      color: #374151;
      font-size: 11px;
    }
    .report-total td {
      background: #e0f2fe;
      color: #075985;
      font-size: 13px;
      font-weight: 700;
    }
    .event-title td {
      background: #0f766e;
      color: #ffffff;
      font-size: 14px;
      font-weight: 700;
      border-color: #0f766e;
    }
    .event-meta td {
      background: #ecfeff;
      color: #164e63;
    }
    .table-head td {
      background: #e5e7eb;
      color: #374151;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
    }
    .number-cell,
    .money-cell {
      text-align: right;
      mso-number-format: "0.00";
    }
    .time-cell {
      text-align: center;
    }
    .event-total td {
      background: #f9fafb;
      font-weight: 700;
    }
    .spacer td {
      height: 14px;
      border-left: 0;
      border-right: 0;
      background: #ffffff;
    }
  </style>
</head>
<body>
  <table>
    <colgroup>
      <col style="width: 180px" />
      <col style="width: 220px" />
      <col style="width: 90px" />
      <col style="width: 180px" />
      <col style="width: 180px" />
      <col style="width: 110px" />
      ${showWorkLocation ? '<col style="width: 150px" />' : ''}
      <col style="width: 120px" />
      <col style="width: 85px" />
      <col style="width: 85px" />
      <col style="width: 85px" />
      <col style="width: 260px" />
    </colgroup>
    <tr class="report-title">
      <td colspan="${columnCount}">Horários registados pelo Staff</td>
    </tr>
    <tr class="report-meta">
      <td colspan="3"><strong>Cliente</strong><br>${escapeHtml(options.clientLabel || 'Todos os clientes')}</td>
      <td colspan="3"><strong>Período</strong><br>${escapeHtml(options.periodLabel || options.monthLabel || '-')}</td>
      <td colspan="2"><strong>Gerado em</strong><br>${escapeHtml(generatedAtLabel)}</td>
      <td colspan="${showWorkLocation ? 4 : 3}"><strong>Registos</strong><br>${scheduleRows.length}</td>
    </tr>
    <tr class="report-total">
      <td colspan="${totalLabelColumnCount}">Total geral de horas Staff</td>
      <td class="number-cell">${escapeHtml(formatHoursCell(totalHours))}</td>
      <td class="money-cell"><strong>Valor total dos serviços</strong><br>${escapeHtml(formatMoney(totalValue))}</td>
    </tr>
    <tr class="spacer"><td colspan="${columnCount}"></td></tr>
    ${groupRows || `<tr><td colspan="${columnCount}">Sem horários Staff registados para os filtros selecionados.</td></tr>`}
  </table>
</body>
</html>`;
}
