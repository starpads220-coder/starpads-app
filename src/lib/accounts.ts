import { affectsPayrollAccounts, type PayrollAccountingTreatment } from "@/lib/payroll-accounting";

export const ACCOUNT_GROUPS = ["Current Assets", "Non-Current Assets", "Current Liabilities", "Non-Current Liabilities", "Equity", "Income", "Other Income", "Cost of Sales", "Expenses"] as const;
export type AccountGroup = typeof ACCOUNT_GROUPS[number];
export interface Account { code: string; name: string; group: AccountGroup }
const group = (group: AccountGroup, rows: [string, string][]): Account[] => rows.map(([code, name]) => ({ code, name, group }));
// Reference account codes retained. The reference repeats 6150; use a distinct ID for each row.
export const ACCOUNTS: Account[] = [
  ...group("Current Assets", [["1000", "Cash in Bank - Operating Bank"], ["1010", "Mobile Money - MTN"], ["1020", "Mobile Money - Airtel"], ["1030", "Petty Cash"], ["1100", "Accounts Receivable"], ["1110", "Allowance for Doubtful Accounts"], ["1240", "Inventory - Raw Materials"], ["1250", "Inventory - Work in Progress"], ["1260", "Inventory - Finished Goods"], ["1270", "Inventory - Packaging Material"], ["1320", "Prepaid Expenses - Insurance and Factory Rent"]]),
  ...group("Non-Current Assets", [["1540", "Factory Land and Buildings"], ["1630", "Machinery and Equipment"], ["1640", "Warehouse Equipment"], ["1650", "Quality Control and Laboratory"], ["1660", "Office Equipment and IT Infrastructure"], ["1661", "Office Furniture and Fittings"], ["1662", "Computers"], ["1830", "Accumulated Depreciation of Machinery"]]),
  ...group("Current Liabilities", [["2110", "Accounts Payable - Suppliers"], ["2120", "Accrued Wages and Payroll Liabilities"], ["2125", "PAYE Payable"], ["2126", "NSSF Payable"], ["2130", "Accrued Rent"], ["2230", "Sales Tax / VAT Payable"], ["2240", "Short-Term Factory Loans"], ["2250", "Income Tax Payable"]]),
  ...group("Non-Current Liabilities", [["2340", "Long-Term Equipment Loans / Leases"], ["2350", "Mortgages Payable"]]),
  ...group("Equity", [["3000", "Capital Investments"], ["3050", "Retained Earnings"], ["3060", "Owner's Equity"], ["3100", "Dividends"]]),
  ...group("Income", [["4080", "Sale of Pads"], ["4081", "Sale of Material"], ["4082", "Trainings"], ["4083", "Grants and Donations"], ["4084", "Wholesale Revenue - Distributors, Supermarkets and B2B"], ["4085", "Direct-to-Consumer Sales"], ["4086", "Private Label / OEM Manufacturing Revenue"], ["4087", "Sales Returns and Allowances"], ["4088", "Cash Discounts Allowed"], ["4070", "Other Income"]]),
  ...group("Other Income", [["6210", "Gain/Loss on Asset Disposal"], ["6220", "Interest Income"]]),
  ...group("Cost of Sales", [["5070", "Inventory Adjustment"], ["5080", "Direct Materials"], ["5090", "Direct Labour"], ["5100", "Manufacturing Overheads"]]),
  ...group("Expenses", [["6010", "Salaries & Wages"], ["6020", "Security & Guarding"], ["6030", "Fuel & Transport"], ["6050", "Tools & Small Equipment"], ["6060", "Accounting & Audit Fees"], ["6070", "Legal & Professional Fees"], ["6080", "Office & Administration"], ["6090", "Land Lease Expense"], ["6100", "Utilities"], ["6101", "Electricity & Lighting"], ["6102", "Water"], ["6110", "Communications & Public Relations"], ["6111", "Internet & Data"], ["6112", "Marketing & Branding"], ["6113", "Data and Communication Costs"], ["6120", "Insurance"], ["6130", "Repairs & Maintenance"], ["6131", "Machine Repair and Maintenance"], ["6140", "Bank Charges"], ["6141", "Mobile Money Charges"], ["6160", "Tax Penalties"], ["6170", "Operating Expenses"], ["6171", "Sundries"], ["6172", "Other Costs"], ["6180", "General and Administrative Expenses"], ["6190", "Interest Expense"], ["6195", "Corporate Income Tax Expense"], ["6200", "Depreciation Expense"]]),
];
export const SALES_ENTRY_ACCOUNT_CODES = ["4080", "4081", "4082", "4083"] as const;
export const REMOVED_ACCOUNT_CODES = new Set([
  "4010", "4011", "4020", "4021", "4030", "4040", "4050", "4060",
  "5011", "5012", "5013", "5020", "5030", "5040", "5050", "5060",
  "6040", "6150", "6150-ND",
  "1500", "1510", "1520", "1530", "1600", "1610", "1620", "1700", "1710", "1800", "1810", "1820",
  "1200", "1210", "1300", "1310", "1400", "1900", "1990",
  "2310", "2320", "2330",
]);
export interface AccountingSelection { accountCode: string; accountGroup: AccountGroup; accountName: string; settlementCode: string; accountDetail?: string }
export const emptyAccounting = (): AccountingSelection => ({ accountCode: "", accountGroup: "Income", accountName: "", settlementCode: "", accountDetail: "" });
export const SETTLEMENT_CODES = ["1000", "1010", "1020", "1030"];
export const RECEIVABLE_CODE = "1100";
export const PAYABLE_CODE = "2110";
export const COST_OF_PRODUCTION_LINES = [
  { id: "purchases_raw_materials", label: "Raw Material Expenses", accountCode: "5080", statementField: "purchasesOfRawMaterials", entrySelectable: true },
  { id: "carriage_inwards", label: "Carriage Inwards", accountCode: "6030", statementField: "carriageInwards", entrySelectable: true },
  { id: "direct_labor", label: "Direct Labor", accountCode: "5090", statementField: "directLabor", entrySelectable: false },
  { id: "other_costs", label: "Other Costs", accountCode: "5100", statementField: "otherProductionCosts", entrySelectable: true },
] as const;
export type ProductionCostItem = Extract<(typeof COST_OF_PRODUCTION_LINES)[number], { entrySelectable: true }>["id"];
export const PRODUCTION_COST_ENTRY_LINES = COST_OF_PRODUCTION_LINES.filter(line => line.entrySelectable);
const PRODUCTION_COST_ITEM_ALIASES: Record<string, ProductionCostItem> = {
  purchases_raw_materials: "purchases_raw_materials",
  "purchases of raw materials": "purchases_raw_materials",
  "purchase of raw materials": "purchases_raw_materials",
  "raw materials": "purchases_raw_materials",
  direct_materials: "purchases_raw_materials",
  "direct materials": "purchases_raw_materials",
  carriage_inwards: "carriage_inwards",
  "carriage inwards": "carriage_inwards",
  "carriage inward": "carriage_inwards",
  "transport costs for raw materials": "carriage_inwards",
  other_costs: "other_costs",
  "other costs": "other_costs",
};
const normaliseProductionCostItem = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/[-\s]+/g, "_");
export const productionCostItem = (entry: Pick<ProductionCostEntry, "item" | "productionCostItem" | "category" | "costType" | "description">): ProductionCostItem => {
  // Current records use `item`. The remaining fields preserve entries created by
  // earlier versions of the Accounts form before that field was introduced.
  const explicitValues = [entry.item, entry.productionCostItem, entry.category, entry.costType];
  for (const value of explicitValues) {
    const normalised = normaliseProductionCostItem(value);
    const matched = PRODUCTION_COST_ITEM_ALIASES[normalised] ?? PRODUCTION_COST_ITEM_ALIASES[normalised.replaceAll("_", " ")];
    if (matched) return matched;
  }
  // Records created before the selector existed have no reliable line mapping.
  // Keep them in Other Costs rather than guessing from free-text descriptions.
  return "other_costs";
};
export const hasSavedProductionCostItem = (entry: Pick<ProductionCostEntry, "item" | "productionCostItem" | "category" | "costType">) =>
  [entry.item, entry.productionCostItem, entry.category, entry.costType].some(value => Boolean(String(value ?? "").trim()));
export function validateAccounting(value: AccountingSelection, kind: "sale" | "expense") {
  const allowed = kind === "sale" ? ["Income", "Other Income"] : ["Cost of Sales", "Expenses"];
  const known = ACCOUNTS.find(a => a.code === value.accountCode);
  const needsDetail = kind === "expense" && ["5080", "5090"].includes(value.accountCode);
  const nonCashDepreciation = kind === "expense" && value.accountCode === "6200";
  const allowedSettlementCodes = kind === "sale" ? [...SETTLEMENT_CODES, RECEIVABLE_CODE] : [...SETTLEMENT_CODES, PAYABLE_CODE];
  if (!allowed.includes(value.accountGroup) || !value.accountName.trim() || (!known && !value.accountCode.startsWith("custom:")) || (known && known.group !== value.accountGroup) || (!nonCashDepreciation && !allowedSettlementCodes.includes(value.settlementCode)) || (needsDetail && !value.accountDetail?.trim())) throw new Error(needsDetail ? "Enter the specific direct material or direct labour details." : nonCashDepreciation ? "Select the Depreciation account." : "Select an account / subcategory and payment option.");
  return { ...value, accountName: value.accountCode === "4082" ? "Trainings" : value.accountName.trim(), accountDetail: value.accountDetail?.trim() ?? "" };
}
export interface LedgerSource { id: string; date: string; accounting?: AccountingSelection; totalAmount?: number; amountUgx?: number; paymentMethod?: string; description?: string; customerName?: string; supplierName?: string; invoiceNumber?: string; receiptRef?: string; dueDate?: string; initialSettlementCode?: string; bankAccountId?: string; category?: string; subcategory?: string; status?: string; paymentStatus?: string; amountReceived?: number; receivedAmount?: number; amountPaid?: number; paidAmount?: number; payrollExpenseVersion?: number; employeeId?: string; employeeName?: string; grossAmount?: number; payeeTax?: number; nssfEmployeeDeduction?: number; nssfBusinessContribution?: number; netPayAmount?: number; totalBusinessCost?: number }
export interface Journal {
  id: string;
  date: string;
  debitCode: string;
  creditCode: string;
  amount: number;
  description: string;
  bankingKind?: "deposit" | "transfer";
  bankingLinkId?: string;
  bankingStatus?: "awaiting_deposit_details" | "completed";
  receivedFrom?: string;
  paymentMethod?: "Cash" | "Cheque";
  referenceNumber?: string;
  bankName?: string;
  bankAccountId?: string;
  fromBankAccountId?: string;
  toBankAccountId?: string;
  offsetAccountCode?: string;
  offsetAccountName?: string;
  simplifiedCategory?: "Assets" | "Liabilities" | "Equity";
  simplifiedItemCode?: string;
  simplifiedOffsetCode?: string;
  simplifiedAction?: "add" | "deduct";
  settlementKind?: "accounts_receivable" | "accounts_payable";
  linkedTransactionId?: string;
}
export interface ProductionCostEntry {
  id: string;
  date: string;
  description: string;
  amount: number;
  unitCost?: number;
  quantity?: number;
  settlementCode: "1000" | "1030";
  bankAccountId?: string;
  item?: ProductionCostItem;
  /** Legacy field names retained so previously saved entries remain reportable. */
  productionCostItem?: string;
  category?: string;
  costType?: string;
  reference?: string;
  notes?: string;
}
export interface TaxEntry { id: string; date: string; description: string; amount: number }
export interface PayrollProductionEntry { id: string; date: string; earningsUgx: number; paymentStatus?: string; paymentId?: string }
export interface PayrollPaymentEntry extends PayrollAccountingTreatment { id: string; paidDate: string; status?: string; payrollVersion?: number; payrollAccountingVersion?: number; grossAmount?: number; netPayAmount?: number; payeeTax?: number; nssfEmployeeDeduction?: number; nssfBusinessContribution?: number; paymentSourceCode?: string; bankAccountId?: string }
export interface PayeRemittanceEntry { id: string; paymentDate: string; amount: number; paymentSourceCode: string; bankAccountId?: string }
export interface NssfRemittanceEntry { id: string; paymentDate: string; amount: number; paymentSourceCode: string; bankAccountId?: string }
export function isRawMaterialCarriageExpense(entry: LedgerSource): boolean {
  const accounting = resolveAccounting(entry, "expense");
  const isTransport = (accounting?.accountCode ?? entry.accounting?.accountCode) === "6030" || (!entry.accounting && entry.category === "TRANSPORT");
  if (!isTransport) return false;
  const detail = `${entry.subcategory ?? ""} ${accounting?.accountDetail ?? entry.accounting?.accountDetail ?? ""} ${entry.description ?? ""}`;
  return /\b(?:raw[\s-]*materials?|pul|fleece|flannel)\b/i.test(detail);
}
export function resolveAccounting(entry: LedgerSource, kind: "sale" | "expense"): AccountingSelection | null {
  if (entry.accounting) {
    try { return validateAccounting(entry.accounting, kind); } catch { return null; }
  }
  // Legacy sales recorded before accounting fields were introduced were pad sales.
  // Map only payment methods whose cash account is unambiguous; leave unknown data visible as unclassified.
  if (kind === "sale") {
    const method = (entry.paymentMethod ?? "").toUpperCase();
    const settlementCode = method === "CASH" ? "1030" : ["BANK", "BANK_TRANSFER"].includes(method) ? "1000" : "";
    if (settlementCode) return { accountCode: "4080", accountGroup: "Income", accountName: "Sale of Pads", settlementCode, accountDetail: "" };
  }
  return null;
}
export function buildAccounts(sales: LedgerSource[], expenses: LedgerSource[], journals: Journal[], start: string, end: string, productionCosts: ProductionCostEntry[] = [], taxEntries: TaxEntry[] = [], payrollEntries: PayrollProductionEntry[] = [], payrollPayments: PayrollPaymentEntry[] = [], payeRemittances: PayeRemittanceEntry[] = [], nssfRemittances: NssfRemittanceEntry[] = []) {
  const catalog = new Map(ACCOUNTS.map(a => [a.code, a]));
  const balances: Record<string, number> = {}, movement: Record<string, number> = {};
  const bankBalances: Record<string, number> = {};
  let unclassified = 0;
  const post = (date: string, debit: string, credit: string, amount: number, bankAccountId?: string, fromBankAccountId?: string, toBankAccountId?: string) => {
    if (date > end || !Number.isFinite(amount)) return;
    balances[debit] = (balances[debit] || 0) + amount;
    balances[credit] = (balances[credit] || 0) - amount;
    if (debit === "1000") {
      const id = toBankAccountId || bankAccountId || "baroda";
      bankBalances[id] = (bankBalances[id] || 0) + amount;
    }
    if (credit === "1000") {
      const id = fromBankAccountId || bankAccountId || "baroda";
      bankBalances[id] = (bankBalances[id] || 0) - amount;
    }
    if (date >= start) {
      movement[debit] = (movement[debit] || 0) + amount;
      movement[credit] = (movement[credit] || 0) - amount;
    }
  };
  for (const [kind, entries] of [["sale", sales], ["expense", expenses]] as const) {
    for (const entry of entries) {
      if (entry.date > end) continue;
      const a = resolveAccounting(entry, kind);
      if (!a) { unclassified++; continue; }
      if (!a) continue;
      if (kind === "expense" && entry.payrollExpenseVersion === 2 && a.accountCode === "6010") {
        const gross = Number(entry.grossAmount) || 0;
        const employerNssf = Number(entry.nssfBusinessContribution) || 0;
        const net = Number(entry.netPayAmount) || 0;
        const paye = Number(entry.payeeTax) || 0;
        const employeeNssf = Number(entry.nssfEmployeeDeduction) || 0;
        post(entry.date, "6010", a.settlementCode, net, entry.bankAccountId);
        if (paye > 0) post(entry.date, "6010", "2125", paye);
        if (employeeNssf + employerNssf > 0) post(entry.date, "6010", "2126", employeeNssf + employerNssf);
        if (Math.abs(gross + employerNssf - net - paye - employeeNssf - employerNssf) > 0.005) unclassified++;
        continue;
      }
      const detailCode = kind === "expense" && ["5080", "5090"].includes(a.accountCode) && a.accountDetail?.trim()
        ? `detail:${a.accountCode}:${a.accountDetail.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
        : a.accountCode;
      catalog.set(detailCode, { code: detailCode, name: a.accountCode === "4082" ? "Trainings" : a.accountDetail?.trim() ? `${a.accountName} — ${a.accountDetail.trim()}` : a.accountName, group: a.accountGroup });
      const total = Number(kind === "sale" ? entry.totalAmount : entry.amountUgx) || 0;
      const isCredit = (kind === "sale" && a.settlementCode === RECEIVABLE_CODE) || (kind === "expense" && a.settlementCode === PAYABLE_CODE);
      if (isCredit) {
        const initial = Math.min(total, Math.max(0, Number(kind === "sale" ? entry.amountReceived : entry.amountPaid) || 0));
        if (initial > 0 && SETTLEMENT_CODES.includes(entry.initialSettlementCode ?? "")) post(entry.date, kind === "sale" ? entry.initialSettlementCode! : detailCode, kind === "sale" ? detailCode : entry.initialSettlementCode!, initial, entry.bankAccountId);
        const outstanding = total - initial;
        if (outstanding > 0) post(entry.date, kind === "sale" ? RECEIVABLE_CODE : detailCode, kind === "sale" ? detailCode : PAYABLE_CODE, outstanding);
        continue;
      }
      const expenseCredit = a.accountCode === "6200" ? "1830" : a.settlementCode;
      post(entry.date, kind === "sale" ? a.settlementCode : detailCode, kind === "sale" ? detailCode : expenseCredit, kind === "sale" ? entry.totalAmount ?? 0 : entry.amountUgx ?? 0, entry.bankAccountId);
    }
  }
  productionCosts.forEach(entry => {
    const line = PRODUCTION_COST_ENTRY_LINES.find(item => item.id === productionCostItem(entry));
    if (line && (entry.settlementCode === "1000" || entry.settlementCode === "1030") && Number(entry.amount) > 0) post(entry.date, line.accountCode, entry.settlementCode, Number(entry.amount), entry.bankAccountId);
  });
  taxEntries.forEach(entry => {
    if (Number(entry.amount) > 0) post(entry.date, "6195", "2250", Number(entry.amount));
  });
  // Unpaid wages are earned liabilities. New-format paid entries retain their
  // original accrual; payment then settles it. Legacy paid entries remain as-is.
  const newPaymentIds = new Set(payrollPayments.filter(payment => payment.payrollVersion === 2 && payment.status === "paid" && affectsPayrollAccounts(payment)).map(payment => payment.id));
  payrollEntries.forEach(entry => {
    if (entry.paymentStatus !== "paid" || !newPaymentIds.has(entry.paymentId ?? "")) return;
    const gross = Number(entry.earningsUgx);
    if (gross > 0) post(entry.date, "5090", "2120", gross);
  });
  payrollPayments.forEach(payment => {
    if (!affectsPayrollAccounts(payment) || payment.payrollVersion !== 2 || payment.status !== "paid" || !["1000", "1030"].includes(payment.paymentSourceCode ?? "")) return;
    const net = Number(payment.netPayAmount) || 0;
    const paye = Number(payment.payeeTax) || 0;
    const nssf = Number(payment.nssfEmployeeDeduction) || 0;
    const employerNssf = Number(payment.nssfBusinessContribution) || 0;
    if (net > 0) post(payment.paidDate, "2120", payment.paymentSourceCode!, net, payment.bankAccountId);
    if (paye > 0) post(payment.paidDate, "2120", "2125", paye);
    if (nssf > 0) post(payment.paidDate, "2120", "2126", nssf);
    // Version 3 puts production employer NSSF in Direct Labour. Older confirmed
    // payments keep their prior Salaries & Wages presentation.
    if (employerNssf > 0) post(payment.paidDate, payment.payrollAccountingVersion === 3 ? "5090" : "6010", "2126", employerNssf);
  });
  // Remitting PAYE settles the withholding liability; it is not a second expense.
  payeRemittances.forEach(remittance => {
    if (!["1000", "1030"].includes(remittance.paymentSourceCode)) return;
    const amount = Number(remittance.amount);
    if (amount > 0) post(remittance.paymentDate, "2125", remittance.paymentSourceCode, amount, remittance.bankAccountId);
  });
  // NSSF remittances settle employee contributions already held in 2126.
  // They reduce cash and the liability, and never create a second expense.
  nssfRemittances.forEach(remittance => {
    if (!["1000", "1030"].includes(remittance.paymentSourceCode)) return;
    const amount = Number(remittance.amount);
    if (amount > 0) post(remittance.paymentDate, "2126", remittance.paymentSourceCode, amount, remittance.bankAccountId);
  });
  // Coerce historical values because early journal versions could persist the
  // amount as a numeric string. New entries are still validated and saved as numbers.
  journals.forEach(j => post(j.date, j.debitCode, j.creditCode, Number(j.amount), j.bankAccountId, j.fromBankAccountId, j.toBankAccountId));
  const rows = [...catalog.values()].map(a => {
    const creditNormal = ["Current Liabilities", "Non-Current Liabilities", "Equity", "Income", "Other Income"].includes(a.group);
    return { ...a, balance: (balances[a.code] || 0) * (creditNormal ? -1 : 1), movement: (movement[a.code] || 0) * (creditNormal ? -1 : 1) };
  });
  const sum = (groups: string[], field: "balance" | "movement") => rows.filter(a => groups.includes(a.group)).reduce((s, a) => s + a[field], 0);
  const profit = (field: "balance" | "movement") => sum(["Income", "Other Income"], field) - sum(["Cost of Sales", "Expenses"], field);
  return { rows, bankBalances, unclassified, profit: profit("movement"), accumulatedProfit: profit("balance"), assets: sum(["Current Assets", "Non-Current Assets"], "balance"), liabilities: sum(["Current Liabilities", "Non-Current Liabilities"], "balance"), equity: sum(["Equity"], "balance") + profit("balance") };
}
