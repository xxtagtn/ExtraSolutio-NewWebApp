import assert from 'node:assert/strict';
import { test } from 'node:test';
import XLSX from 'xlsx-js-style';
import { createArchiveEventWorkbook } from './archiveEventExcel.js';

const event = {
  id: 1, name: 'Evento QA', client: { name: 'Cliente QA' }, date: '2026-11-01',
  status: 'finalized', billingStatus: 'pending', totalRevenue: 59.8, taxAmount: 11.18,
  clientHourBillingMode: 'minute', clientHourBillingEffectiveFrom: '2026-11-01',
  requiredRoles: [{ role: 'Mesa', agreedRate: 10.2 }],
  assignments: [{
    id: 10, collaboratorId: 1, collaborator: { id: 1, name: 'Pessoa QA', nif: '012345678' }, role: 'Mesa',
    assignmentDate: '2026-11-01', status: 'confirmed', validationStatus: 'validated',
    checkIn: '17:00', checkOut: '22:00', clientCheckIn: '17:00', clientCheckOut: '22:00',
    validatedCheckIn: '17:10', validatedCheckOut: '21:56', clientRealHours: 5, clientBillableHours: 5,
  }],
};

for (const single of [true, false]) {
  test(`finance export removes Staff columns, adds text NIF and preserves exact client hours and money (single: ${single})`, () => {
    const events = single ? [structuredClone(event)] : [structuredClone(event), { ...structuredClone(event), id: 2, name: 'Segundo QA' }];
    const before = structuredClone(events);
    const workbook = createArchiveEventWorkbook(events, XLSX, { archived: false });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    const header = data.findIndex((row) => row.includes('Colaborador'));
    assert.deepEqual(data[header].filter(Boolean), [
      ...(single ? [] : ['Evento/Serviço']), 'Colaborador', 'NIF', 'Função', 'Data',
      'Entrada cliente', 'Saída cliente', 'Horas faturáveis', 'Notas', 'Validação', 'Custo ao cliente (s/ IVA)',
    ]);
    for (const removed of ['Horas staff', 'Horas staff validadas', 'Entrada staff', 'Saída staff']) {
      assert.equal(data.flat().includes(removed), false);
    }
    const nifColumn = single ? 'B' : 'C', hoursColumn = single ? 'G' : 'H';
    const first = header + 2, last = first + events.length - 1;
    assert.equal(sheet[`${nifColumn}${first}`].t, 's');
    assert.equal(sheet[`${nifColumn}${first}`].v, '012345678');
    assert.equal(sheet[`${single ? 'E' : 'F'}${first}`].v, '17:10');
    assert.equal(sheet[`${single ? 'F' : 'G'}${first}`].v, '21:56');
    assert.equal(sheet[`${hoursColumn}${first}`].v, 286 / 1440);
    assert.equal(sheet[`${hoursColumn}${last + 1}`].f, `SUBTOTAL(109,${hoursColumn}${first}:${hoursColumn}${last})`);
    assert.equal(sheet[`${hoursColumn}${last + 1}`].v, events.length * 286 / 1440);
    const costColumn = single ? 'J' : 'K';
    assert.equal(sheet[`${costColumn}${first}`].v, 48.62);
    assert.equal(sheet[`${costColumn}${first}`].t, 'n');
    assert.equal(sheet[`${costColumn}${last + 1}`].v, single ? 48.62 : 97.24);
    assert.equal(sheet[`${costColumn}${last + 1}`].f, `SUBTOTAL(109,${costColumn}${first}:${costColumn}${last})`);
    assert.equal(sheet['!autofilter'].ref, `A${header + 1}:${costColumn}${last}`);
    assert.equal(sheet[single ? 'E5' : 'F6'].v, single ? 59.8 : 119.6);
    const net = data.find((row) => row[0] === 'Sem IVA');
    assert.equal(net[1], single ? 48.62 : 97.24);
    assert.equal(data.find((row) => row[0] === 'IVA')[1], single ? 11.18 : 22.36);
    const restored = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
    const reopened = restored.Sheets[restored.SheetNames[0]];
    assert.equal(reopened[`${nifColumn}${first}`].v, '012345678');
    assert.equal(reopened[`${hoursColumn}${first}`].v, 286 / 1440);
    assert.equal(reopened[`${costColumn}${first}`].v, 48.62);
    assert.equal(reopened[`${costColumn}${last + 1}`].f, sheet[`${costColumn}${last + 1}`].f);
    assert.deepEqual(events, before);
  });
}

test('finance export keeps missing NIF blank and pending durations uncalculated', () => {
  const pending = structuredClone(event);
  pending.assignments[0].collaborator.nif = null;
  pending.assignments[0].validationStatus = 'pending';
  const sheet = createArchiveEventWorkbook([pending], XLSX, { archived: false }).Sheets['Resumo do evento'];
  assert.equal(sheet.B9.v, '');
  assert.equal(sheet.G9.v, '');
  assert.equal(sheet.I9.v, 'Por validar');
  assert.equal(sheet.J9.v, '');
});

test('per-person client cost respects agreed role rates, policy cutoff, minimums and overnight without allocating event VAT or adjustments', () => {
  const cases = [
    { patch: {}, assignment: {}, amount: 48.62 },
    { patch: { clientHourBillingMode: 'rounded' }, assignment: {}, amount: 51 },
    { patch: {}, assignment: { assignmentDate: '2026-10-31' }, amount: 51 },
    { patch: { minimumHoursSnapshot: 6 }, assignment: {}, amount: 61.2 },
    { patch: {}, assignment: { validatedCheckIn: '22:53', validatedCheckOut: '00:10' }, amount: 13.09 },
    { patch: { requiredRoles: [{ role: 'Mesa', agreedRate: '12,50' }] }, assignment: {}, amount: 59.58 },
    { patch: { requiredRoles: [], rateHistory: [{ changes: [{ role: 'Mesa', to: 12 }] }] }, assignment: {}, amount: 57.2 },
    { patch: { requiredRoles: [], client: { roleRates: [{ role: 'Mesa', rate: 15 }] } }, assignment: {}, amount: 71.5 },
    { patch: { requiredRoles: [], client: {} }, assignment: {}, amount: '' },
  ];
  for (const { patch, assignment, amount } of cases) {
    const input = { ...structuredClone(event), ...patch };
    Object.assign(input.assignments[0], assignment, { hourlyRate: 8, totalPay: 40, paymentAdjustment: -5 });
    const before = structuredClone(input);
    const sheet = createArchiveEventWorkbook([input], XLSX, { archived: false }).Sheets['Resumo do evento'];
    assert.equal(sheet.J9.v, amount);
    assert.equal(sheet.E5.v, 59.8, 'stored event total must not be rewritten by the export');
    assert.deepEqual(input, before);
  }
});

test('archived exports retain their existing Staff columns', () => {
  for (const events of [[event], [event, { ...event, id: 2 }]]) {
    const workbook = createArchiveEventWorkbook(events, XLSX);
    const data = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1 });
    for (const label of ['Entrada staff', 'Saída staff', 'Horas staff']) assert.equal(data.flat().includes(label), true);
    assert.equal(data.flat().includes('NIF'), false);
    assert.equal(data.flat().includes('Custo ao cliente (s/ IVA)'), false);
  }
});
