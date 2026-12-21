import { externalCostsTotals } from '../../src/utils/externalCosts.js';
import { clientBillingChargeHours, clientBillingClockHours, clientBillingRealHours } from '../../src/utils/clientHourBilling.js';
import { roundMoney, sumMoney } from '../../shared/money.js';
import { calculateEventSalesTax } from '../../src/utils/eventSalesTax.js';
import {
  assignmentEventDay,
  activeEventAssignments,
  activeEventDayKeys,
  eventDayKey,
} from '../../src/utils/eventCancelledDays.js';
import {
  decimalValue,
  staffPaymentHours,
} from '../../src/utils/serviceFinance.js';
import {
  billableEventAssignments,
  isBillableEventAssignment,
  clientRateForAssignment,
  eventRoleKey,
  requiredRoleEntries,
} from '../../src/utils/eventFinancialRules.js';
import { staffCarAdvancesTotal } from '../../src/utils/staffAdvances.js';
import { staffPaymentTotal } from '../../src/utils/staffPayment.js';
import { staffTravelCompensation } from '../../src/utils/staffTravel.js';
import { effectiveFinancialRoleRequirements } from '../../src/utils/serviceRequirements.js';
import { eventScheduleDefaultsForAssignment, eventScheduleDefaultsForDay } from '../../src/utils/eventScheduleInheritance.js';

function numberValue(value) {
  return decimalValue(value) || 0;
}

const ACTUAL_ONLY_STATUSES = new Set([
  'to_validate_staff',
  'to_validate_client',
  'finalized',
  'completed',
  'invoiced',
  'paid',
  'cancelled',
]);

function requirementDay(requirement = {}) {
  return eventDayKey(requirement.day || requirement.date || requirement.workDate);
}

function requirementKey(role, day = '') {
  return `${day}|${eventRoleKey(role)}`;
}

function expandedRequirements(event = {}, assignments = event.assignments || []) {
  const activeDays = activeEventDayKeys(event);
  return requiredRoleEntries(effectiveFinancialRoleRequirements(event, event.requiredRoles, assignments)).flatMap((requirement) => {
    const explicitDay = requirementDay(requirement);
    const days = event.isContinuous
      ? (explicitDay ? [explicitDay] : activeDays)
      : [''];
    return days.map((day) => ({ ...requirement, day }));
  });
}

function includeUnfilledRequirements(event = {}) {
  return !ACTUAL_ONLY_STATUSES.has(String(event.status || '').trim().toLowerCase());
}

function requiredVacancies(event = {}, assignments = [], allAssignments = event.assignments || []) {
  if (!includeUnfilledRequirements(event)) return [];
  const requirements = expandedRequirements(event, allAssignments);
  const assignedByRequirement = new Map();
  const requirementsByDay = new Map();

  for (const requirement of requirements) {
    const day = event.isContinuous ? requirement.day : '';
    if (!requirementsByDay.has(day)) requirementsByDay.set(day, []);
    requirementsByDay.get(day).push(requirement);
  }

  for (const assignment of assignments) {
    const day = event.isContinuous ? assignmentEventDay(assignment, event) : '';
    const role = eventRoleKey(assignment.role);
    let key = role ? requirementKey(assignment.role, day) : '';
    if (!key || !requirements.some((requirement) => requirementKey(requirement.role, requirement.day) === key)) {
      const dayRequirements = requirementsByDay.get(day) || [];
      if (dayRequirements.length === 1) key = requirementKey(dayRequirements[0].role, day);
    }
    if (key) assignedByRequirement.set(key, (assignedByRequirement.get(key) || 0) + 1);
  }

  return requirements.flatMap((requirement) => {
    const key = requirementKey(requirement.role, requirement.day);
    const assigned = assignedByRequirement.get(key) || 0;
    assignedByRequirement.set(key, Math.max(0, assigned - requirement.qty));
    const missing = Math.max(0, requirement.qty - assigned);
    return Array.from({ length: missing }, () => requirement);
  });
}

export function assignmentHasRecordedHours(assignment = {}) {
  return Boolean(
    assignment.checkIn
    || assignment.checkOut
    || assignment.clientCheckIn
    || assignment.clientCheckOut
    || assignment.validatedCheckIn
    || assignment.validatedCheckOut
    || numberValue(assignment.hoursWorked) > 0
    || numberValue(assignment.clientRealHours) > 0
    || numberValue(assignment.clientBillableHours) > 0
    || numberValue(assignment.staffPayableHours) > 0
  );
}

export function calculateEventTotals(event = {}, assignments = event.assignments || [], {
  preserveClientTotals = false,
  preserveUnstructuredBudget = true,
} = {}) {
  const billableAssignments = billableEventAssignments(activeEventAssignments(event, assignments));
  const vacancies = requiredVacancies(event, billableAssignments, assignments);
  let assignmentRevenue = 0;
  let assignmentCost = 0;
  let realHours = 0;
  let billableHours = 0;
  let clientPricingComplete = true;
  let staffPricingComplete = true;

  for (const assignment of billableAssignments) {
    const clientHours = clientBillingChargeHours(assignment, event);
    const defaults = eventScheduleDefaultsForAssignment(assignment, event);
    const staffHours = staffPaymentHours(assignment, defaults.startTime, defaults.endTime);
    const clientRate = clientRateForAssignment(assignment, event);
    const staffRate = numberValue(assignment.hourlyRate);
    const explicitStaffTotal = numberValue(assignment.totalPay);
    const baseStaffCost = staffRate > 0 ? staffHours * staffRate : explicitStaffTotal;
    if (clientHours > 0 && clientRate <= 0) clientPricingComplete = false;
    if (staffHours > 0 && staffRate <= 0 && explicitStaffTotal <= 0) staffPricingComplete = false;
    assignmentRevenue += clientHours * clientRate;
    assignmentCost += staffPaymentTotal(
      baseStaffCost + staffTravelCompensation(assignment, event, billableAssignments).amount,
      Boolean(assignment.collaborator?.includeVat),
      assignment.paymentAdjustment,
    ) + staffCarAdvancesTotal(assignment.advancePayments);
    realHours += clientBillingRealHours(assignment, event);
    billableHours += clientHours;
  }

  for (const requirement of vacancies) {
    const defaults = eventScheduleDefaultsForDay(event, requirement.day, Boolean(requirement.start || requirement.end));
    const plannedHours = Math.max(
      clientBillingClockHours(
        requirement.start || defaults.startTime,
        requirement.end || defaults.endTime,
        event, { day: requirement.day },
      ),
      numberValue(event.minimumHoursSnapshot),
    );
    const clientRate = clientRateForAssignment({ role: requirement.role }, event);
    if (plannedHours > 0 && clientRate <= 0) clientPricingComplete = false;
    assignmentRevenue += plannedHours * clientRate;
    billableHours += plannedHours;
  }

  const travelRevenue = event.travelExpenseEnabled ? numberValue(event.travelExpenseAmount) : 0;
  const externalTotals = externalCostsTotals(event.externalCosts);
  const calculatedNetRevenue = sumMoney(assignmentRevenue, travelRevenue, externalTotals.chargeAmount);
  const { taxAmount: calculatedTax } = calculateEventSalesTax(event, {
    staffSale: assignmentRevenue, travelSale: travelRevenue, partnerTax: externalTotals.taxAmount,
  });
  const calculatedGrossRevenue = sumMoney(calculatedNetRevenue, calculatedTax);
  const calculatedCost = assignmentCost + externalTotals.costAmount;

  const hasRevenueStructure = billableAssignments.length > 0
    || vacancies.length > 0
    || travelRevenue > 0
    || externalTotals.chargeAmount > 0;
  const hasCostStructure = billableAssignments.length > 0 || externalTotals.costAmount > 0;
  const importedBudgetWithoutStructure = !hasRevenueStructure
    && !activeEventAssignments(event, assignments).some((assignment) => !isBillableEventAssignment(assignment))
    && /\[BUDGET_REF:[^\]]+\]/i.test(String(event.notes || ''));
  const preserveCommercialSnapshot = preserveClientTotals
    || (preserveUnstructuredBudget && importedBudgetWithoutStructure)
    || (!clientPricingComplete && numberValue(event.totalRevenue) > 0);
  const preserveCostSnapshot = !staffPricingComplete
    && hasCostStructure
    && numberValue(event.totalCost) > 0;
  const taxAmount = preserveCommercialSnapshot ? numberValue(event.taxAmount) : calculatedTax;
  const totalRevenue = preserveCommercialSnapshot ? numberValue(event.totalRevenue) : calculatedGrossRevenue;
  const totalCost = preserveCostSnapshot ? numberValue(event.totalCost) : calculatedCost;

  return {
    totalRevenue: preserveCommercialSnapshot ? Number(totalRevenue.toFixed(2)) : roundMoney(totalRevenue),
    totalCost: Number(totalCost.toFixed(2)),
    taxAmount: preserveCommercialSnapshot ? Number(taxAmount.toFixed(2)) : roundMoney(taxAmount),
    realHours: Number((preserveClientTotals ? numberValue(event.realHours) : realHours).toFixed(2)),
    billableHours: Number((preserveClientTotals ? numberValue(event.billableHours) : billableHours).toFixed(2)),
  };
}

export function withCurrentStaffVatCost(event) {
  const assignments = billableEventAssignments(activeEventAssignments(event, event.assignments || []));
  if (!assignments.some((assignment) => assignment.collaborator?.includeVat && numberValue(assignment.paymentAdjustment) !== 0)) return event;
  // Historical event snapshots can predate the VAT fix. Refresh only staff
  // cost in read payloads; never rewrite issued client revenue or stored data.
  const { totalCost } = calculateEventTotals(event, event.assignments, { preserveClientTotals: true });
  return totalCost === Number(event.totalCost) ? event : { ...event, totalCost };
}
