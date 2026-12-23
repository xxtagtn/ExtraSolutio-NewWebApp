// All API traffic is intercepted; no live data is read or changed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import XLSX from 'xlsx-js-style';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = 'http://127.0.0.1:5214';
const server = await createServer({ server: { host: '127.0.0.1', port: 5214, strictPort: true } });
const out = 'node_modules/.cache/validation-daily-navigation';
await mkdir(out, { recursive: true });

const client = { id: 1, name: 'FIC RESTAURANTE' };
const assignment = (id, day, extra = {}) => ({
  id, collaboratorId: id, collaborator: { id, name: `Colaborador QA ${id}` }, role: 'Emp.Mesa',
  assignmentDate: `2026-12-${day}`, status: 'confirmed', validationStatus: 'staff_accepted',
  checkIn: '18:00', checkOut: '00:17', clientCheckIn: '18:00', clientCheckOut: '00:17',
  plannedCheckIn: '18:00', plannedCheckOut: '00:00', hourlyRate: 8, paymentStatus: 'unpaid', ...extra,
});
const event = (id, name, day, assignments, extra = {}) => ({
  id, name, date: `2026-12-${day}`, client, clientId: client.id,
  statusMode: 'manual', status: 'in_execution', assignments, ...extra,
});
const continuous = event(1, 'FIC RESTAURANTE', '17', [
  assignment(11, '17'), assignment(12, '17'),
  assignment(13, '18', { clientCheckOut: '22:30', plannedCheckIn: '10:00', plannedCheckOut: '20:14' }),
  assignment(14, '18', { clientCheckIn: null, clientCheckOut: null }),
  assignment(15, '18', { status: 'transferred' }),
  assignment(16, '19', { status: 'cancelled' }),
], { isContinuous: true, endDate: '2026-12-19', cancelledDays: '["2026-12-19"]' });
const theOtherClient = { id: 2, name: 'Outro cliente' };
const importRow = { rowNumber: 2, assignmentId: 21, eventName: 'Cocktail Saldanha', collaboratorName: 'Colaborador QA 21',
  eventDate: '2026-12-19', clientCheckIn: '18:05', clientCheckOut: '00:17', resolutionType: 'matched', status: 'valid' };
const fixtures = [
  continuous,
  event(2, 'Cocktail Saldanha', '19', [assignment(21, '19')]),
  event(3, 'Serviço de Natal', '20', [assignment(31, '20', { checkOut: null, clientCheckOut: null, validationStatus: 'pending' })]),
  event(4, 'Equipa com 77 horários', '21', Array.from({ length: 77 }, (_, i) => assignment(100 + i, '21'))),
  ...Array.from({ length: 9 }, (_, i) => event(i + 10, `Serviço QA ${i + 10}`, '22', [assignment(i + 40, '22')], {
    clientId: theOtherClient.id, client: theOtherClient,
  })),
];

let browser;
const channel = process.env.PLAYWRIGHT_CHANNEL || 'chrome';

async function assertUnbrokenTimes(rows) {
  const issues = await rows.evaluateAll((items) => items.flatMap((row) => {
    const text = [...row.querySelectorAll('.validation-time-plain-field, .validation-clock-label, .validation-time-total')];
    return text.flatMap((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const content = [...range.getClientRects()];
      const box = element.getBoundingClientRect();
      return content.length === 1 && content[0].left >= box.left - 1 && content[0].right <= box.right + 1
        ? [] : [element.textContent.trim()];
    });
  }));
  assert.deepEqual(issues, [], 'each schedule and its label must fit on a single line');
}

try {
  await server.listen();
  browser = await chromium.launch({ channel, headless: true });
  for (const width of [320, 390, 1024, 1280, 1680, 1920, 2560]) {
    const data = structuredClone(fixtures);
    const writes = [], errors = [], dialogs = [];
    const page = await browser.newPage({ viewport: { width, height: 980 }, timezoneId: 'Europe/Lisbon', acceptDownloads: true });
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('dialog', (dialog) => { dialogs.push(dialog.message()); return dialog.accept(); });
    await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'));
    await page.addInitScript(() => {
      localStorage.setItem('extrasolutio.auth', JSON.stringify({
        token: 'test-only', user: { id: 1, name: 'Admin QA', role: 'admin' },
        lastActivityAt: Date.now(), sessionId: 'daily-validation-qa',
      }));
      window.open = () => ({
        document: { open() {}, write(html) { window.pdfPreviewHtml = html; }, close() {} },
        focus() {}, print() {},
      });
    });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!url.pathname.startsWith('/api/')) return url.origin === base ? route.continue() : route.abort();
      const path = url.pathname.slice(4);
      if (request.method() === 'GET') return route.fulfill({ json: path === '/services' ? data : [] });
      const body = request.postDataJSON();
      writes.push({ path, body });
      const save = ({ id, data: patch }) => Object.assign(data.flatMap((item) => item.assignments).find((row) => row.id === id), patch);
      if (path === '/time-validation-imports/preview') {
        assert.equal(body.fileName, 'horarios.xlsx');
        assert.match(body.fileData, /^data:.*;base64,/);
        return route.fulfill({ json: { rows: [importRow], sheetName: 'Horários', headerRowNumber: 1,
          summary: { totalRows: 1, validRows: 1, invalidRows: 0 } } });
      }
      if (path === '/time-validation-imports/commit') {
        assert.deepEqual(body.rows, [importRow]);
        const updated = save({ id: 21, data: { clientCheckIn: importRow.clientCheckIn, clientCheckOut: importRow.clientCheckOut } });
        return route.fulfill({ json: { imported: 1, skipped: 0, assignments: [updated] } });
      }
      if (path === '/assignments/bulk') return route.fulfill({ json: body.updates.map(save) });
      if (/^\/assignments\/\d+$/.test(path)) {
        return route.fulfill({ json: save({ id: Number(path.split('/').at(-1)), data: body }) });
      }
      if (/\/workflow\/(finalize|reopen)$/.test(path)) {
        const item = data.find((entry) => entry.id === Number(path.split('/')[2]));
        if (path.endsWith('/finalize')) {
          assert.ok(item.assignments.every((row) => row.validationStatus === 'validated'));
          item.status = 'finalized';
          item.notes = body.notes;
        } else {
          item.status = 'in_execution';
          item.notes = '';
          for (const row of item.assignments.filter((entry) => body.assignmentIds.includes(entry.id))) row.validationStatus = 'reopened';
        }
        return route.fulfill({ json: item });
      }
      return route.fulfill({ status: 501, json: { message: 'Unexpected test write' } });
    });

    await page.goto(base + '/time-validation');
    const stages = (name) => page.getByRole('tab', { name });
    const open = (name) => page.getByRole('button', { name: `Ver horários: ${name}`, exact: true });
    const back = page.getByRole('button', { name: 'Voltar à lista', exact: true });
    const overview = page.locator('.validation-overview');
    const rows = page.locator('.validation-table .validation-row');
    const day = (label) => page.getByRole('button', { name: new RegExp(`^${label}/12 `) });
    const noPageOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

    await open('Serviço de Natal').waitFor();
    await stages(/Aguardar Cliente/).click();
    const pagination = page.getByRole('navigation', { name: 'Paginação dos eventos por validar' });
    await pagination.getByRole('button', { name: 'Página seguinte' }).click();
    await open('FIC RESTAURANTE').waitFor();
    assert.equal(await overview.locator('tbody tr').filter({ has: open('FIC RESTAURANTE') }).count(), 1);
    assert.equal(await overview.locator('tbody').getByText('2 dias', { exact: true }).count(), 1);
    await noPageOverflow();
    await open('FIC RESTAURANTE').click();
    assert.equal(await day('17').getAttribute('aria-pressed'), 'true');
    assert.equal(await day('19').count(), 0, 'cancelled day is not navigable');
    assert.equal(await rows.count(), 2);
    assert.equal(await rows.getByText('Colaborador QA 11', { exact: true }).count(), 1);
    await day('18').click();
    assert.equal(await rows.count(), 2, 'transferred collaborator is excluded');
    assert.equal(await rows.getByText('Colaborador QA 13', { exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Validar Dia', exact: true }).count(), 0);
    assert.equal(await rows.filter({ hasText: 'Colaborador QA 14' }).getByRole('button', { name: 'Aceitar', exact: true }).isDisabled(), true);
    await noPageOverflow();
    await assertUnbrokenTimes(rows);
    if ([1280, 1920, 2560].includes(width)) {
      const largerText = await page.addStyleTag({ content: 'html { font-size: 125%; }' });
      await assertUnbrokenTimes(rows);
      await largerText.evaluate((style) => style.remove());
    }
    assert.ok(await rows.evaluateAll((items) => items.every((row) => {
      const entry = row.querySelector('[aria-label="Entrada Staff"]').getBoundingClientRect();
      const exit = row.querySelector('[aria-label="Saída Staff"]').getBoundingClientRect();
      const action = row.querySelector('.validation-actions-cell');
      return Math.abs(entry.top - exit.top) < 1
        && action.lastElementChild.getBoundingClientRect().right <= action.getBoundingClientRect().right + 1;
    })), 'time pairs and action buttons fit on each row');
    await page.screenshot({ path: `${out}/dia-${width}.png`, fullPage: true });
    await back.click();
    assert.equal(await pagination.getByRole('button', { name: 'Página 2', exact: true }).getAttribute('aria-current'), 'page');
    await page.getByLabel('Cliente', { exact: true }).selectOption('id:1');
    assert.equal(await overview.locator('tbody tr').count(), 3);
    await page.screenshot({ path: `${out}/lista-${width}.png`, fullPage: true });
    assert.equal(writes.length, 0, 'navigation is read-only');

    if (width === 1680 || width === 390) {
      await open('FIC RESTAURANTE').click();
      await page.getByRole('button', { name: 'PDF Staff', exact: true }).click();
      const pdf = await page.evaluate(() => window.pdfPreviewHtml);
      assert.match(pdf, /Colaborador QA 11/);
      assert.doesNotMatch(pdf, /Colaborador QA 13/);
      await page.getByRole('button', { name: 'Todos os dias', exact: true }).click();
      assert.equal(await rows.count(), 4);
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Excel Staff', exact: true }).click();
      const workbook = XLSX.read(await readFile(await (await download).path()), { type: 'buffer' });
      const cells = workbook.SheetNames.flatMap((name) => XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1 }).flat());
      assert.ok(cells.includes('Colaborador QA 11') && cells.includes('Colaborador QA 13'));
      assert.ok(!cells.includes('Colaborador QA 15') && !cells.includes('Colaborador QA 16'));
      await page.getByRole('button', { name: 'Importar Excel Cliente', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Importar Excel Cliente' });
      await dialog.waitFor();
      await dialog.getByRole('button', { name: /Fechar|Cancelar/ }).last().click();
      await day('18').click();
      const divergence = rows.filter({ hasText: 'Colaborador QA 13' });
      await divergence.getByRole('button', { name: /Divergência crítica/ }).hover();
      await page.getByRole('tooltip').waitFor();
      await page.getByRole('button', { name: 'Copiar Staff para Cliente', exact: true }).click();
      await page.waitForFunction(() => Array.from(document.querySelectorAll('[aria-label="Saída Cliente"]')).some((input) => input.value === '00:17'));
      assert.deepEqual(writes.at(-1).body.updates.map(({ id }) => id), [14]);
      await day('17').click();
      await page.getByRole('button', { name: 'Validar Dia', exact: true }).click();
      await rows.first().getByRole('button', { name: 'Reabrir validação', exact: true }).waitFor();
      assert.deepEqual(writes.at(-1).body.updates.map(({ id }) => id), [11, 12]);
      assert.ok(writes.at(-1).body.updates.every(({ data }) =>
        data.validationStatus === 'validated' && data.validatedCheckOut === '00:17'));
      assert.equal(await page.getByRole('button', { name: 'Marcar evento validado', exact: true }).count(), 0, 'a completed day cannot finalize a partially validated event');
      await page.getByLabel('Data final', { exact: true }).fill('2026-12-17');
      await rows.first().waitFor();
      assert.equal(await page.getByRole('button', { name: 'Marcar evento validado', exact: true }).count(), 0, 'the date filter cannot hide an incomplete day from finalization');
      await page.getByLabel('Data final', { exact: true }).fill('2026-12-31');
      await rows.first().getByRole('button', { name: 'Reabrir validação', exact: true }).click();
      await rows.first().getByRole('button', { name: 'Aceitar', exact: true }).waitFor();
      assert.deepEqual(writes.at(-1).body.assignmentIds, [11]);
      await back.click();
      assert.equal(await page.getByLabel('Cliente', { exact: true }).inputValue(), 'id:1');
      await open('Cocktail Saldanha').click();
      await page.getByRole('button', { name: 'Importar Excel Cliente', exact: true }).click();
      const file = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(file, XLSX.utils.aoa_to_sheet([['Staff', 'Entrada', 'Saída'], ['QA 21', '18:05', '00:17']]), 'Horários');
      await dialog.locator('input[type="file"]').setInputFiles({
        name: 'horarios.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: XLSX.write(file, { type: 'buffer', bookType: 'xlsx' }),
      });
      await dialog.getByRole('button', { name: 'Confirmar importação', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await rows.first().getByRole('textbox', { name: 'Entrada Cliente', exact: true }).inputValue(), '18:05');
      await rows.first().getByRole('button', { name: 'Aceitar', exact: true }).click();
      const finalize = page.getByRole('button', { name: 'Marcar evento validado', exact: true });
      await finalize.click();
      await open('FIC RESTAURANTE').waitFor();
      assert.equal(await open('Cocktail Saldanha').count(), 0);
      await stages(/Finalizados/).click();
      await page.locator('.validation-history-item').getByText('Cocktail Saldanha', { exact: true }).waitFor();
    }

    if (width === 1680) {
      await stages(/Aguardar Cliente/).click();
      await open('Equipa com 77 horários').click();
      assert.equal(await rows.count(), 77);
      await page.getByRole('button', { name: 'Validar Dia', exact: true }).click();
      await rows.last().getByRole('button', { name: 'Reabrir validação', exact: true }).waitFor();
      assert.equal(writes.at(-1).body.updates.length, 77);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, [390, 1680].includes(width) ? ['1 registo(s) importado(s).'] : []);
    await page.close();
    console.log(`Compact daily validation passed in ${channel} at ${width}px`);
  }
} finally {
  await browser?.close();
  await server.close();
}
