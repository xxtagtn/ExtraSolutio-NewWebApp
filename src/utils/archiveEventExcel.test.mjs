import assert from 'node:assert/strict';
import { test } from 'node:test';
import XLSX from 'xlsx-js-style';
import { createArchiveEventWorkbook } from './archiveEventExcel.js';

const event = {
  id: 1, name: 'Evento QA', client: { name: 'Cliente QA' }, date: '2026-11-01',
  status: 'finalized', billingStatus: 'pending', totalRevenue: 59.8, taxAmount: 11.18,
  clientHourBillingMode: 'minute', clientHourBillingEffectiveFrom: '2026-11-01',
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
      'Entrada cliente', 'Saída cliente', 'Horas faturáveis', 'Notas', 'Validação',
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
    assert.equal(sheet['!autofilter'].ref, `A${header + 1}:${single ? 'I' : 'J'}${last}`);
    assert.equal(sheet[single ? 'E5' : 'F6'].v, single ? 59.8 : 119.6);
    const net = data.find((row) => row[0] === 'Sem IVA');
    assert.equal(net[1], single ? 48.62 : 97.24);
    assert.equal(data.find((row) => row[0] === 'IVA')[1], single ? 11.18 : 22.36);
    const restored = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
    const reopened = restored.Sheets[restored.SheetNames[0]];
    assert.equal(reopened[`${nifColumn}${first}`].v, '012345678');
    assert.equal(reopened[`${hoursColumn}${first}`].v, 286 / 1440);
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
});

test('archived exports retain their existing Staff columns', () => {
  for (const events of [[event], [event, { ...event, id: 2 }]]) {
    const workbook = createArchiveEventWorkbook(events, XLSX);
    const data = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1 });
    for (const label of ['Entrada staff', 'Saída staff', 'Horas staff']) assert.equal(data.flat().includes(label), true);
    assert.equal(data.flat().includes('NIF'), false);
  }
});
