// Every API response is simulated; filters never touch real event or finance records.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
const output = 'node_modules/.cache/service-team-presentation';
await mkdir(output, { recursive: true });
const now = new Date('2026-12-17T12:00:00Z');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const width of [1440, 390, 320]) {
    const statuses = ['confirmed', 'confirmed', 'pending_confirmation', 'cancelled', 'withdrawn', 'missed_justified', 'missed_unjustified', 'transferred'];
    const assignments = statuses.map((status, i) => ({ id: i + 1, collaboratorId: i + 1,
      collaborator: { id: i + 1, name: i === 5 ? 'Sílvia Oliveira' : `Pessoa ${i + 1}`, nif: `30000000${i + 1}` },
      status, statusReason: status === 'withdrawn' ? 'Imprevisto pessoal' : null, role: 'Emp.Mesa',
      assignmentDate: '2026-12-17', hourlyRate: 8, plannedCheckIn: '11:00', plannedCheckOut: '16:00', clientSynced: true }));
    assignments.push({ ...assignments[3], id: 9, collaboratorId: 9, collaborator: { id: 9, name: 'Bar histórico', nif: '399999999' }, role: 'Bar' },
      { ...assignments[0], id: 10, collaboratorId: 10, collaborator: { id: 10, name: 'Outro dia' }, role: 'Bar',
        assignmentDate: '2026-12-18', plannedCheckOut: null });
    const event = { id: 41, name: 'Organização da equipa', clientId: 1, client: { id: 1, name: 'Cliente QA' },
      date: '2026-12-17', endDate: '2026-12-18', isContinuous: true, status: 'drafting', statusMode: 'automatic',
      startTime: '18:30', endTime: '00:30',
      requiredRoles: [{ role: 'Emp.Mesa', qty: 8, day: '2026-12-17', agreedRate: 12 },
        { role: 'Bar', qty: 1, day: '2026-12-17', agreedRate: 12 }, { role: 'Bar', qty: 1, day: '2026-12-18', agreedRate: 12 }],
      assignments, assignmentDrafts: [], externalCosts: [], workLocations: [], totalRevenue: 492, totalCost: 160 };
    const before = structuredClone(event), writes = [], errors = [];
    const context = await browser.newContext({ viewport: { width, height: 1000 }, timezoneId: 'Europe/Lisbon' });
    await context.addInitScript((lastActivityAt) => localStorage.setItem('extrasolutio.auth', JSON.stringify({
      token: 'team-presentation-test', user: { id: 1, name: 'QA', role: 'admin' }, lastActivityAt, sessionId: 'team-presentation',
    })), now.getTime());
    await context.route('**/api/**', (route) => {
      const request = route.request(), path = new URL(request.url()).pathname;
      if (request.method() !== 'GET') {
        writes.push({ path, method: request.method(), body: request.postDataJSON() });
        const match = path.match(/^\/api\/assignments\/(\d+)$/);
        if (match && request.method() === 'PUT') {
          const row = assignments.find((row) => row.id === Number(match[1]));
          Object.assign(row, request.postDataJSON());
          return route.fulfill({ json: row });
        }
        return route.fulfill({ status: 405, json: { message: 'Unexpected write' } });
      }
      return route.fulfill({ json: path === '/api/services' ? [event] : path === '/api/services/41' ? event
        : path === '/api/collaborators' ? assignments.map((row) => row.collaborator) : [] });
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install({ time: now });
    await page.goto(`${base}/services/41?tab=team`);
    const filters = page.locator('.service-team-filters'), search = filters.getByRole('searchbox');
    const state = page.getByLabel('Estado da lista de colaboradores', { exact: true });
    const visibleRows = page.locator('.service-detail-team-row:visible');
    await filters.getByText('3 colaboradores na lista', { exact: true }).waitFor();
    assert.equal(await visibleRows.count(), 3);
    assert.equal(await page.locator('.service-team-history').count(), 2);
    assert.equal(await page.locator('.service-team-history[open]').count(), 0);
    const totals = await page.locator('.service-detail-progress-grid').innerText();
    await page.locator('.service-team-history').first().locator('summary').click();
    assert.equal(await visibleRows.count(), 8);
    await page.locator('.service-team-history').first().locator('summary').click();
    await search.fill('silvia');
    await filters.getByText('1 colaborador na lista', { exact: true }).waitFor();
    await visibleRows.getByText('Sílvia Oliveira', { exact: true }).waitFor();
    assert.equal(await visibleRows.count(), 1);
    assert.equal(await page.locator('.service-team-history[open]').count(), 1);
    await page.locator('.service-team-history summary').click();
    await search.fill('300000006');
    await visibleRows.getByText('Sílvia Oliveira', { exact: true }).waitFor();
    await search.fill('no match');
    await page.getByText('Sem colaboradores para estes filtros', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
    await state.selectOption('missed');
    await filters.getByText('2 colaboradores na lista', { exact: true }).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('.service-detail-team-row')].filter((row) => row.checkVisibility()).length === 2);
    assert.equal(await visibleRows.count(), 2);
    await state.selectOption('all');
    await filters.getByText('9 colaboradores na lista', { exact: true }).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('.service-detail-team-row')].filter((row) => row.checkVisibility()).length === 9);
    assert.equal(await visibleRows.count(), 9);
    await page.getByRole('button', { name: /18\/12/ }).click();
    await filters.getByText('1 colaborador na lista', { exact: true }).waitFor();
    await visibleRows.getByText('Outro dia', { exact: true }).waitFor();
    assert.equal(await visibleRows.locator('.service-detail-hours-value').textContent(), '—');
    await page.getByRole('button', { name: /17\/12/ }).click();
    await state.selectOption('current');
    assert.equal(await page.locator('.service-detail-progress-grid').innerText(), totals);
    assert.deepEqual(writes, []);
    assert.deepEqual(event, before);

    const row = (id) => page.locator(`[data-team-row-key="assignment-${id}"]`);
    await row(1).locator('.assignment-status-control select').selectOption('withdrawn');
    const reason = page.getByRole('dialog', { name: 'Desmarcação' });
    await reason.getByLabel('Motivo / Justificação (opcional)').fill('Motivo escrito antes de passar ao histórico');
    await reason.getByRole('button', { name: 'Guardar justificação' }).click();
    await filters.getByText('2 colaboradores na lista', { exact: true }).waitFor();
    assert.equal(await row(1).isVisible(), false);
    await page.getByRole('button', { name: 'Guardar alterações', exact: true }).last().click();
    await page.waitForFunction(() => !Array.from(document.querySelectorAll('button')).some((button) => button.textContent.includes('A guardar...')));
    assert.equal(writes.length, 1);
    assert.equal(writes[0].path, '/api/assignments/1');
    assert.equal(assignments[0].statusReason, 'Motivo escrito antes de passar ao histórico');
    assert.deepEqual(assignments.slice(1), before.assignments.slice(1));
    await page.reload();
    await page.getByRole('button', { name: 'Colaboradores', exact: true }).click();
    await filters.getByText('2 colaboradores na lista', { exact: true }).waitFor();
    assert.equal(await row(1).isVisible(), false);
    await search.fill('300000001');
    await row(1).waitFor({ state: 'visible' });
    assert.equal(await row(1).locator('.assignment-status-control select').getAttribute('title'), 'Motivo escrito antes de passar ao histórico');
    await search.fill('');
    await filters.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 250));
    await filters.screenshot({ path: `${output}/filters-${width}.png` });
    await page.locator('.service-team-history').first().screenshot({ path: `${output}/history-${width}.png` });
    await page.screenshot({ path: `${output}/team-${width}.png`, fullPage: false });
    const clipped = await page.locator('.service-team-filters input, .service-team-filters select, .service-team-history-heading, .service-team-history-action')
      .evaluateAll((elements) => elements.filter((element) => element.checkVisibility() && element.scrollWidth > element.clientWidth + 2).map((element) => element.textContent));
    assert.deepEqual(clipped, []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await state.selectOption('confirmed');
    await page.getByRole('button', { name: 'Adicionar colaborador', exact: true }).first().click();
    assert.equal(await state.inputValue(), 'current');
    await page.locator('.service-detail-team-row--empty').waitFor({ state: 'visible' });
    assert.equal(writes.length, 1, 'Adding an unsaved place cannot be hidden by a state filter or write automatically');
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Current team/history, all filters, automatic search expansion, day scope, reason/save/reload and no hidden writes: ${width}px`);
  }
} finally { await browser.close(); }
