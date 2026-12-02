// All API requests are intercepted; no real client, service or financial record is changed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
const output = 'node_modules/.cache/hour-billing-date-confirmation';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const now = new Date('2026-12-10T12:00:00Z');
try {
  for (const width of [320, 1440]) {
    for (const scope of ['client', 'service']) {
      for (const mode of ['minute', 'rounded']) {
        const context = await browser.newContext({ viewport: { width, height: 1100 }, serviceWorkers: 'block' });
        await context.addInitScript((timestamp) => localStorage.setItem('extrasolutio.auth', JSON.stringify({
          token: 'date-confirmation-test', user: { id: 1, name: 'QA', role: 'admin' },
          lastActivityAt: timestamp, sessionId: 'date-confirmation-test',
        })), now.getTime());
        let client = { id: 1, name: 'Cliente QA', status: 'active', billingMethod: 'monthly', paymentTerm: 'days_30',
          hourBillingMode: mode, hourBillingEffectiveFrom: '2026-12-01', roleRates: [] };
        let service = { id: 42, name: 'Servico QA', clientId: 1, client, date: '2026-12-06', status: 'pending',
          billingStatus: 'pending', requiredRoles: [], assignments: [], clientHourBillingMode: mode,
          clientHourBillingEffectiveFrom: '2026-12-01', minimumHoursSnapshot: 0, totalCost: 0, totalRevenue: 0, taxAmount: 0 };
        const writes = [], errors = [];
        const endpoint = scope === 'client' ? '/api/clients/1' : '/api/services/42';
        const dateField = scope === 'client' ? 'hourBillingEffectiveFrom' : 'clientHourBillingEffectiveFrom';
        const modeField = scope === 'client' ? 'hourBillingMode' : 'clientHourBillingMode';
        const current = () => scope === 'client' ? client : service;
        await context.route('**/*', async (route) => {
          const request = route.request(), url = new URL(request.url());
          if (!url.pathname.startsWith('/api/')) return url.origin === new URL(base).origin ? route.continue() : route.abort();
          if (request.method() !== 'GET') {
            const body = request.postDataJSON(); writes.push({ path: url.pathname, body });
            if (url.pathname === '/api/clients/1') {
              client = { ...client, ...body }; service.client = client;
              return route.fulfill({ json: client });
            }
            if (url.pathname === '/api/services/42') {
              const { assignments: _assignments, ...fields } = body;
              service = { ...service, ...fields };
            }
            return route.fulfill({ json: service });
          }
          return route.fulfill({ json: {
            '/api/clients': [client], '/api/services': [service], '/api/services/42': service,
            '/api/collaborators/roles': ['Emp.Mesa'],
            '/api/notifications/overview': { notifications: { total: 0, items: [], allItems: [] }, reminders: [] },
          }[url.pathname] || [] });
        });
        const page = await context.newPage();
        page.on('pageerror', (error) => errors.push(error.message));
        await page.clock.install({ time: now });
        const dialog = page.getByRole('dialog');
        const confirmation = page.getByRole('dialog', { name: 'Confirmar alteração do cálculo', exact: true });
        const open = async () => {
          if (scope === 'client') {
            await page.goto(`${base}/clients`);
            await page.locator('.collab-detail-card > header').first().click();
            await page.getByRole('button', { name: 'Editar cliente', exact: true }).click();
          } else {
            await page.goto(`${base}/services?serviceId=42`);
            await dialog.getByRole('button', { name: 'Financeiro', exact: true }).click();
          }
          await dialog.getByLabel('Aplicar aos serviços a partir de', { exact: true }).waitFor();
        };
        const save = () => dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
        for (const day of ['2026-12-01', '2026-12-02']) {
          await open();
          await dialog.getByLabel('Aplicar aos serviços a partir de', { exact: true }).fill(day);
          const before = writes.filter((item) => item.path === endpoint).length;
          const dateChanged = current()[dateField] !== day;
          await save();
          if (dateChanged) {
            await confirmation.waitFor();
            assert.equal(writes.filter((item) => item.path === endpoint).length, before, 'Advancing the date also requires confirmation');
            await confirmation.getByRole('button', { name: 'Confirmar', exact: true }).click();
          }
          await dialog.waitFor({ state: 'detached' });
          assert.equal(writes.filter((item) => item.path === endpoint).length, before + 1);
          assert.equal(current()[dateField], day);
        }
        await open();
        await dialog.getByLabel('Aplicar aos serviços a partir de', { exact: true }).fill('2026-11-01');
        const previous = structuredClone(current()), count = writes.length;
        await save();
        await confirmation.waitFor();
        assert.match(await dialog.innerText(), /Esta alteração poderá afetar os valores de eventos já existentes/);
        assert.equal(await dialog.getByRole('button', { name: 'Cancelar', exact: true }).evaluate((element) => element === document.activeElement), true);
        assert.deepEqual(current(), previous);
        assert.equal(writes.length, count, 'No API request is made before confirmation');
        await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
        assert.deepEqual(current(), previous);
        assert.equal(writes.length, count, 'Cancel preserves the persisted configuration');
        assert.equal(await dialog.getByLabel('Aplicar aos serviços a partir de', { exact: true }).inputValue(), '2026-11-01');

        await save();
        await confirmation.waitFor();
        await page.keyboard.press('Escape');
        await dialog.getByRole('button', { name: 'Guardar', exact: true }).waitFor();
        assert.equal(writes.length, count, 'Escape cancels confirmation without saving or closing the editor');
        await save();
        await confirmation.waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        await dialog.screenshot({ path: `${output}/${scope}-${mode}-${width}.png` });
        const before = writes.filter((item) => item.path === endpoint).length;
        await dialog.getByRole('button', { name: 'Confirmar', exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
        const saves = writes.filter((item) => item.path === endpoint);
        assert.equal(saves.length, before + 1, 'Confirmation saves exactly once');
        assert.equal(saves.at(-1).body[dateField], '2026-11-01');
        assert.equal(current()[dateField], '2026-11-01');
        assert.equal(current()[modeField], mode);
        for (const target of [mode === 'minute' ? 'rounded' : 'minute', mode]) {
          await open();
          const savedDate = current()[dateField], original = structuredClone(current()), count = writes.length;
          await dialog.getByLabel('Cálculo das horas a faturar', { exact: true }).selectOption(target);
          assert.equal(await dialog.getByLabel('Aplicar aos serviços a partir de', { exact: true }).inputValue(), savedDate, 'Switching method never clears its effective date');
          await save(); await confirmation.waitFor();
          assert.equal(writes.length, count);
          await confirmation.getByRole('button', { name: 'Cancelar', exact: true }).click();
          assert.deepEqual(current(), original, 'Cancelling a method change preserves the current settings');
          await save(); await confirmation.waitFor();
          await confirmation.getByRole('button', { name: 'Confirmar', exact: true }).click();
          await dialog.waitFor({ state: 'detached' });
          assert.equal(current()[modeField], target);
          assert.equal(current()[dateField], savedDate);
          assert.equal(writes.filter((item) => item.path === endpoint).at(-1).body[modeField], target);
        }
        await open();
        await save(); await dialog.waitFor({ state: 'detached' });
        assert.deepEqual(errors, []);
        await context.close();
        console.log(`PASS ${scope} ${mode} ${width}px: unchanged settings, any date change, both method switches, preserved date, Cancel, Escape, retry, Confirm`);
      }
    }
  }
} finally {
  await browser.close();
}
