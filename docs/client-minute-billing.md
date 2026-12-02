# Client Minute Billing

Clients can opt into `hourBillingMode = minute` with an effective service date. Existing clients and events default to `rounded`. New events copy the client rule into `clientHourBillingMode` and `clientHourBillingEffectiveFrom`. Saving a client's billing policy also updates existing eligible events for that client on/after its effective date, including continuous events crossing that date. Re-saving an unchanged minute policy repairs snapshots saved before this correction, without switching the event's client. Ordinary API edits without billing-policy fields do not propagate anything.

`server/services/clientHourBilling.js` saves the client and recalculates eligible customer totals atomically. It changes only the event policy, revenue, VAT and customer hour totals. Staff costs, assignment caches, clocks, validations, payment adjustments, receipts and workflow statuses are not written. Issued individual/grouped invoices, legacy billing closures, cancelled services, settled customer payments and financial archives remain unchanged. Partial receipts are preserved; a recalculation below the amount already received or with incomplete pricing fails with the event reference and rolls back the operation. Switching from minute back to rounded uses the previous effective date to limit propagation.

For continuous events the effective date is checked against each assignment's service day, not the event's opening date or the overnight checkout date. Existing client minimums, cancellation/absence exclusions, rate history, money rounding and VAT grouping remain in force.

`src/utils/clientHourBilling.js` calculates customer durations from validated clocks, client clocks or Staff clocks, using integer clock minutes before division by 60. It does not round decimal hours before multiplying rates. Client displays use `4h46` when the event opts into minute billing; legacy displays remain unchanged.

## Staff Compatibility Boundary

`serviceFinance.js`, `staffPayment.js`, `assignmentDerivedHours.js`, QR Staff rounding, Staff validation and Excel-import persistence retain their existing behavior. Staff clocks are rounded independently: minutes 00-14 to the hour, 15-44 to the half hour and 45-59 to the next hour, including existing midnight behavior.

The legacy persisted `clientRealHours` and `clientBillableHours` caches are also consumed by historical Staff-payment fallbacks. They MUST NOT be repurposed as minute-precision customer caches. Customer calculations use recorded clocks plus the event policy; cache persistence remains rounded, even for minute-billing clients. Otherwise a pending QR punch without Client clocks could accidentally reduce Staff pay.

## Verification

New tests cover all 3,600 entry/exit minute combinations, pending QR punches, validated/client clock precedence, minimums, overnight/year boundaries, continuous-event cutoff, cancellation and absence, settled Staff payments, invoice locks, period summaries and single/multi-event Excel exports. Retroactive tests cover existing November services, October/other-client isolation, unchanged-policy repair, date-only edits, idempotency, protected commercial closures/archives, receipt preservation and full transaction rollback. Browser tests cover client editing, existing-event policy propagation without a client switch, Finance and validation at 320, 390 and 1440 px.

Before implementation the full suite had 1,415 tests: 1,414 passed and an existing `staffPaymentAdjustment.test.mjs:67` year-list assertion failed (expected 2027, received only 2026). Compare subsequent regression runs against that baseline.

After the retroactive correction: 22 focused tests passed; the full suite ran 1,439 tests with 1,438 passed and the same pre-existing year-list failure. ESLint, production build, PWA verification and the three responsive browser scenarios passed.

Initial deployment requires the additive SQLite/MySQL migration `20261201010000_client_minute_billing` and Prisma client regeneration. The retroactive-propagation correction needs no additional migration. After deploying it, re-save an already configured client's rule to recalculate eligible existing services; deployment alone does not rewrite user data. Existing Staff fields are never changed by this propagation.
