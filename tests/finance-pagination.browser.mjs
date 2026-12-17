// Financial records and downloads use in-memory fixtures; no real API writes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import XLSX from 'xlsx-js-style';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
const output = 'node_modules/.cache/finance-pagination';
await mkdir(output, { recursive: true });
const now = new Date('2026-11-30T12:00:00Z');
const browser = await chromium.launch({ channel: 'chrome', headless: true });

function fixtures() {
  const clients = Array.from({ length: 32 }, (_, i) => ({ id: i + 1, name: `Cliente ${String(i + 1).padStart(2, '0')}`,
    status: 'active', billingMethod: 'monthly', paymentTerm: 'days_15' }));
  const services = clients.flatMap((client) => [false, true].map((paid) => {
    const id = client.id + (paid ? 100 : 0), day = '2026-11-15';
    return { id, clientId: client.id, client, name: `${paid ? 'Arquivo' : 'Ativo'} ${String(client.id).padStart(2, '0')}`,
      date: day, status: 'finalized', billingStatus: paid ? 'paid' : 'pending', billingPaymentDate: paid ? '2026-11-20' : null,
      paidAmount: paid ? 123 : 0, totalRevenue: 123, taxAmount: 23, staffVatRateSnapshot: 23,
      clientPaymentRecord: { version: 1, entries: [], financeWorkflowVersion: 2,
        ...(paid ? { financeArchive: { archivedAt: '2026-11-20T12:00:00Z', confirmedTotal: 123, receiptRevision: 0 } } : {}) },
      requiredRoles: [{ role: 'Emp.Mesa', qty: 1, agreedRate: 10 }], externalCosts: [],
      assignments: [{ id, collaboratorId: id, collaborator: { id, name: `Pessoa ${id}` }, role: 'Emp.Mesa',
        assignmentDate: day, status: 'confirmed', validationStatus: 'validated', hourlyRate: 8,
        checkIn: '09:00', checkOut: '19:00', clientCheckIn: '09:00', clientCheckOut: '19:00' }] };
  }));
  return { clients, services };
}

try {
  for (const width of [320, 390, 1440]) {
    const { clients, services } = fixtures(), errors = [], writes = [];
    const context = await browser.newContext({ viewport: { width, height: 1000 }, timezoneId: 'Europe/Lisbon', acceptDownloads: true });
    await context.addInitScript((lastActivityAt) => localStorage.setItem('extrasolutio.auth', JSON.stringify({
      token: 'finance-pagination-test', user: { id: 1, name: 'QA', role: 'admin' }, lastActivityAt, sessionId: 'finance-pagination-test',
    })), now.getTime());
    await context.route('**/api/**', (route) => {
      const request = route.request(), url = new URL(request.url());
      if (request.method() !== 'GET') writes.push(url.pathname);
      return route.fulfill({ json: url.pathname === '/api/services' ? services : url.pathname === '/api/clients' ? clients : [] });
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install({ time: now });
    await page.goto(`${base}/finance?area=clients`);
    const workspace = page.locator('.finance-client-workspace');
    const rows = workspace.locator('.finance-client-summary-row');
    const pager = workspace.locator('.collab-pagination');
    await pager.getByText('A mostrar 1-10 de 32', { exact: true }).waitFor();
    assert.equal(await rows.count(), 10);
    const totals = await workspace.locator('.finance-client-summary-grid').innerText();
    assert.match(totals, /32/);
    await page.getByRole('button', { name: 'Selecionar eventos', exact: true }).click();
    await rows.filter({ hasText: 'Cliente 01' }).click();
    await workspace.getByRole('checkbox', { name: 'Selecionar Ativo 01', exact: true }).check();
    await pager.getByRole('button', { name: 'Página 2', exact: true }).click();
    await pager.getByText('A mostrar 11-20 de 32', { exact: true }).waitFor();
    assert.equal(await workspace.locator('.finance-client-summary-grid').innerText(), totals, 'Totals must cover every filtered row, not just the current page');
    await rows.filter({ hasText: 'Cliente 11' }).click();
    await workspace.getByRole('checkbox', { name: 'Selecionar Ativo 11', exact: true }).check();
    const bar = workspace.locator('.finance-client-export-selection');
    await bar.getByText('2 eventos selecionados', { exact: true }).waitFor();
    const pendingDownload = page.waitForEvent('download');
    await bar.getByRole('button', { name: 'Exportar 2 eventos', exact: true }).click();
    const file = await pendingDownload;
    const workbook = XLSX.read(await readFile(await file.path()), { type: 'buffer' });
    const summary = workbook.Sheets['Resumo dos eventos'];
    assert.deepEqual([summary.A4.v, summary.A5.v], ['Ativo 01', 'Ativo 11']);
    await pager.getByRole('button', { name: 'Página 1', exact: true }).click();
    await rows.filter({ hasText: 'Cliente 01' }).click();
    assert.equal(await workspace.getByRole('checkbox', { name: 'Selecionar Ativo 01', exact: true }).isChecked(), true);
    await pager.getByRole('combobox').selectOption('25');
    await pager.getByText('A mostrar 1-25 de 32', { exact: true }).waitFor();
    await page.reload();
    await pager.getByText('A mostrar 1-25 de 32', { exact: true }).waitFor();
    assert.equal(await pager.getByRole('combobox').inputValue(), '25');
    await pager.getByRole('button', { name: 'Página 2', exact: true }).click();
    await pager.getByText('A mostrar 26-32 de 32', { exact: true }).waitFor();
    await workspace.getByRole('combobox').filter({ has: page.locator('option[value="client:31"]') }).selectOption('client:31');
    await workspace.locator('.finance-client-selected-detail').getByText('Cliente 31', { exact: true }).waitFor();
    assert.equal(await pager.count(), 0);
    await workspace.getByRole('combobox').filter({ has: page.locator('option[value="client:31"]') }).selectOption('all');
    await pager.getByText('A mostrar 1-25 de 32', { exact: true }).waitFor();
    await page.screenshot({ path: `${output}/clients-${width}.png`, fullPage: false });

    await page.goto(`${base}/finance?area=archive`);
    const archive = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Arquivo', exact: true }) });
    const archiveRows = archive.locator('tr.finance-client-row');
    const archivePager = archive.locator('.collab-pagination');
    await archivePager.getByText('A mostrar 1-10 de 32', { exact: true }).waitFor();
    assert.equal(await archiveRows.count(), 10);
    assert.equal(await archivePager.getByRole('combobox').inputValue(), '10', 'Client and archive preferences must be separate');
    await archiveRows.filter({ hasText: 'Cliente 01' }).click();
    await archive.getByRole('checkbox', { name: 'Selecionar Arquivo 01', exact: true }).check();
    await archivePager.getByRole('button', { name: 'Página 2', exact: true }).click();
    await archiveRows.filter({ hasText: 'Cliente 11' }).click();
    await archive.getByRole('checkbox', { name: 'Selecionar Arquivo 11', exact: true }).check();
    await archive.locator('.finance-archive-selection').getByText('2 eventos selecionados', { exact: true }).waitFor();
    const pendingArchiveDownload = page.waitForEvent('download');
    await archive.getByRole('button', { name: 'Exportar 2 eventos', exact: true }).click();
    const archiveFile = await pendingArchiveDownload;
    const archiveWorkbook = XLSX.read(await readFile(await archiveFile.path()), { type: 'buffer' });
    const archiveSummary = archiveWorkbook.Sheets['Resumo dos eventos'];
    assert.deepEqual([archiveSummary.A4.v, archiveSummary.A5.v], ['Arquivo 01', 'Arquivo 11']);
    await archive.getByRole('button', { name: 'Limpar seleção', exact: true }).click();
    await archive.getByRole('checkbox', { name: 'Selecionar todos os eventos exportáveis dos filtros atuais', exact: true }).check();
    await archive.getByText('32 eventos selecionados', { exact: true }).waitFor();
    await archivePager.getByRole('combobox').selectOption('25');
    await archivePager.getByText('A mostrar 1-25 de 32', { exact: true }).waitFor();
    await archive.getByText('32 eventos selecionados', { exact: true }).waitFor();
    await page.reload();
    await archivePager.getByText('A mostrar 1-25 de 32', { exact: true }).waitFor();
    assert.equal(await archivePager.getByRole('combobox').inputValue(), '25');
    await archivePager.getByRole('combobox').selectOption('10');
    await archivePager.getByRole('button', { name: 'Página 4', exact: true }).click();
    await archivePager.getByText('A mostrar 31-32 de 32', { exact: true }).waitFor();
    const filters = archive.locator('.finance-archive-filters');
    await filters.getByRole('combobox').nth(0).selectOption('31');
    await archivePager.getByText('A mostrar 1-1 de 1', { exact: true }).waitFor();
    await filters.getByRole('combobox').nth(0).selectOption('all');
    await archivePager.getByText('A mostrar 1-10 de 32', { exact: true }).waitFor();
    await archivePager.getByRole('button', { name: 'Página 4', exact: true }).click();
    for (let i = services.length - 1; i >= 0; i -= 1) if (services[i].clientId > 12) services.splice(i, 1);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await archivePager.getByText('A mostrar 11-12 de 12', { exact: true }).waitFor();
    await filters.getByRole('combobox').nth(1).selectOption('12');
    await archive.getByText('Sem serviços pagos no arquivo para os filtros selecionados.', { exact: true }).waitFor();
    assert.equal(await archivePager.count(), 0);
    await filters.getByRole('combobox').nth(1).selectOption('11');
    await archivePager.getByText('A mostrar 1-10 de 12', { exact: true }).waitFor();
    await page.screenshot({ path: `${output}/archive-${width}.png`, fullPage: false });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Finance Clients/Archive pagination, totals, filters, cross-page Excel selection, preferences and page clamping: ${width}px`);
  }
} finally { await browser.close(); }
