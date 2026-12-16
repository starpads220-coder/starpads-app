"use client";
import { AccountingFields } from "@/components/AccountingFields";
import { AccountsSwitcher } from "@/components/AccountsSwitcher";
import { emptyAccounting, validateAccounting, type AccountingSelection } from "@/lib/accounts";

import { useState, useMemo, useCallback } from "react";
import {
  collection,
  addDoc,
  orderBy,
  Timestamp,
} from "firebase/firestore";
import { useQueryClient } from "@tanstack/react-query";
import { db } from "@/lib/firebase";
import { Expense, ExpenseCategory, Employee } from "@/types";
import { ExpensesList } from "./ExpensesList";
import { useAuth } from "@/lib/auth-context";
import { RouteGuard } from "@/components/auth/RouteGuard";
import { ChartCard } from "@/components/ui/ChartCard";
import { useCollectionQuery } from "@/hooks/use-firestore-query";
import { PieWithLegendChart } from "@/components/charts/PieWithLegendChart";
import { MultiLineChart } from "@/components/charts/MultiLineChart";
import { AreaRangeChart } from "@/components/charts/AreaRangeChart";
import { BubbleChart } from "@/components/charts/BubbleChart";
import { palette } from "@/components/charts";
import { ReportCard } from "@/components/reports/ReportCard";
import type { PeriodSelection } from "@/components/reports/PeriodSelector";
import { isEmployeeActive } from "@/lib/employees";
import { downloadResponse } from "@/lib/file-download";
import { usePayeSettings } from "@/hooks/use-paye-settings";
import { calculateProgressivePaye, computeNssfAtRate } from "@/lib/deductions";
import { CreditSettlements } from "@/components/CreditSettlements";
import { AccountingImpactPreview } from "@/components/accounts/AccountingImpactPreview";
import { BankSelector } from "@/components/BankSelector";
import { accountingImpactIsBalanced, expenseAccountingImpact } from "@/lib/accounting-impact";

type AnalyticsPeriod = "day" | "week" | "month" | "12months" | "custom";

function getPeriodBounds(period: AnalyticsPeriod, customStart?: string, customEnd?: string) {
  const now = new Date();
  const todayStr = now.toISOString().split("T")[0];

  switch (period) {
    case "day": {
      return { start: todayStr, end: todayStr };
    }
    case "week": {
      const weekStart = new Date(now);
      weekStart.setDate(now.getDate() - 6);
      return { start: weekStart.toISOString().split("T")[0], end: todayStr };
    }
    case "month": {
      const monthStart = new Date(now);
      monthStart.setDate(now.getDate() - 29);
      return { start: monthStart.toISOString().split("T")[0], end: todayStr };
    }
    case "12months": {
      const yearStart = new Date(now);
      yearStart.setFullYear(now.getFullYear() - 1);
      return { start: yearStart.toISOString().split("T")[0], end: todayStr };
    }
    case "custom": {
      return {
        start: customStart || todayStr,
        end: customEnd || todayStr,
      };
    }
    default:
      return { start: todayStr, end: todayStr };
  }
}

const CATEGORY_OPTIONS: ExpenseCategory[] = [
  "RAW_MATERIALS", "LABOUR", "UTILITIES", "TRANSPORT",
  "PACKAGING_SUPPLIES", "EQUIPMENT_MAINTENANCE", "MARKETING", "CONTRIBUTIONS", "CUSTOM", "MISCELLANEOUS",
];

const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  RAW_MATERIALS: "Raw Materials",
  LABOUR: "Labour",
  UTILITIES: "Utilities",
  TRANSPORT: "Transport",
  PACKAGING_SUPPLIES: "Packaging Supplies",
  EQUIPMENT_MAINTENANCE: "Equipment Maintenance",
  MARKETING: "Marketing",
  CONTRIBUTIONS: "Contributions",
  CUSTOM: "Custom",
  MISCELLANEOUS: "Miscellaneous",
};

const COLORS = [
  "#22c55e", "#3b82f6", "#f59e0b", "#ef4444",
  "#8b5cf6", "#ec4899", "#14b8a6", "#6b7280",
];
const APPROVED_EXPENSE_PAYERS = ["Itamba Kezia", "Kigere Rose", "Ngobi Joshua Muwanguzi"] as const;
const SALARY_POSITIONS = [
  { id: "business-administrator", label: "Business Administrator" },
  { id: "production-manager", label: "Production Manager" },
  { id: "production-supervisor", label: "Production Supervisor" },
  { id: "finance", label: "Finance" },
  { id: "assistant-finance", label: "Assistant Finance" },
  { id: "supporting-staff", label: "Supporting Staff" },
  { id: "marketer", label: "Marketer" },
  { id: "procurement-officer", label: "Procurement Officer" },
] as const;

const activeTabClass = "border-b-2 border-gray-900 px-4 py-2 text-sm font-semibold text-gray-900";
const inactiveTabClass = "px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-900";

export default function ExpensesPage() {
  const queryClient = useQueryClient();
  const { userRole } = useAuth();
  const role = userRole?.role ?? "";
  const canRecord = ["ADMIN", "FINANCE", "FINANCIAL_MANAGER"].includes(role);
  const canEdit = canRecord || role === "PRODUCTION_SUPERVISOR";
  const canDelete = role === "ADMIN";
  const [tab, setTab] = useState<"overview" | "list">("overview");
  const activeTab = canRecord ? tab : "list";
  const [saving, setSaving] = useState(false);
  const [accounting, setAccounting] = useState<AccountingSelection>(() => ({ ...emptyAccounting(), accountGroup: "Expenses" }));
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState(false);
  const [analyticsPeriod, setAnalyticsPeriod] = useState<AnalyticsPeriod>("month");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const { bands: payeBands, nssfEmployeeRatePercent, nssfEmployerRatePercent, loading: payrollSettingsLoading, error: payrollSettingsError } = usePayeSettings();

  const [form, setForm] = useState({
    date: new Date().toISOString().split("T")[0],
    description: "",
    amountUgx: 0,
    unitCost: 0,
    itemCount: 1,
    labourTotalPayments: 0,
    paidBy: "",
    receiptRef: "",
    employeeId: "",
    supplierName: "",
    dueDate: "",
    initialPaymentAmount: 0,
    initialSettlementCode: "1000",
    bankAccountId: "baroda",
  });

  const { data: expenseRecords, isLoading: loading, isError: expensesError } = useCollectionQuery<Expense>(
    "expenses", [], { staleTime: 30 * 1000 }
  );

  const expenses = useMemo(
    () => [...(expenseRecords ?? [])].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")),
    [expenseRecords]
  );

  const periodBounds = useMemo(
    () => getPeriodBounds(analyticsPeriod, customStart, customEnd),
    [analyticsPeriod, customStart, customEnd]
  );

  const filteredExpenses = useMemo(
    () => expenses.filter((e) => e.date >= periodBounds.start && e.date <= periodBounds.end),
    [expenses, periodBounds]
  );

  const isDepreciation = accounting.accountCode === "6200";
  const isUnpaidExpense = accounting.settlementCode === "2110";
  const depreciationLikeRecords = useMemo(() => expenses.filter(expense => {
    if (expense.accounting?.accountCode === "6200") return false;
    return /depreciation/i.test(`${expense.accounting?.accountName ?? ""} ${expense.category ?? ""} ${expense.subcategory ?? ""} ${expense.description ?? ""}`);
  }), [expenses]);

  const { data: employees = [] } = useCollectionQuery<Employee>(
    "employees", [orderBy("name")], { staleTime: 10 * 60 * 1000 }
  );
  const isSalaryExpense = accounting.accountCode === "6010";
  const selectedSalaryPosition = SALARY_POSITIONS.find(position => position.id === form.employeeId);
  const salaryGross = form.labourTotalPayments;
  const salaryEmployeeNssf = isSalaryExpense ? computeNssfAtRate(salaryGross, nssfEmployeeRatePercent) : 0;
  const salaryEmployerNssf = isSalaryExpense ? computeNssfAtRate(salaryGross, nssfEmployerRatePercent) : 0;
  const salaryPayeResult = isSalaryExpense && selectedSalaryPosition && salaryGross > 0
    ? calculateProgressivePaye(salaryGross, payeBands)
    : { tax: 0, breakdown: [] };
  const salaryPayeEligible = salaryPayeResult.tax > 0;
  const salaryNetPay = salaryGross - salaryEmployeeNssf - salaryPayeResult.tax;
  const salaryTotalCost = salaryGross + salaryEmployerNssf;
  const calculatedAmount = isSalaryExpense ? salaryTotalCost : form.unitCost * form.itemCount;
  const expensePayers = useMemo(() => APPROVED_EXPENSE_PAYERS.flatMap(name => {
    const employee = employees.find(item => item.name.trim().toLowerCase() === name.toLowerCase());
    return employee && isEmployeeActive(employee) ? [{ id: employee.id, name: String(name) }] : [];
  }), [employees]);

  const today = new Date().toISOString().split("T")[0];

  const todayExpenses = useMemo(
    () => expenses.filter((e) => e.date === today),
    [expenses, today]
  );

  const dailyTotal = useMemo(
    () => todayExpenses.reduce((s, e) => s + e.amountUgx, 0),
    [todayExpenses]
  );

  const weeklyTotal = useMemo(() => {
    const now = new Date();
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - now.getDay());
    return expenses
      .filter((e) => new Date(e.date) >= weekStart)
      .reduce((s, e) => s + e.amountUgx, 0);
  }, [expenses]);

  const byCategory = useMemo(() => {
    const map: Record<string, number> = {};
    filteredExpenses.forEach((e) => {
      map[e.category] = (map[e.category] || 0) + e.amountUgx;
    });
    return map;
  }, [filteredExpenses]);

  const categoryData = useMemo(
    () => Object.entries(byCategory).map(([name, value], i) => ({
      name: CATEGORY_LABELS[name as ExpenseCategory] || name,
      value,
      color: COLORS[i % COLORS.length],
    })),
    [byCategory]
  );

  const monthlyTotal = useMemo(() => {
    const now = new Date();
    return expenses
      .filter((e) => {
        const d = new Date(e.date);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      })
      .reduce((s, e) => s + e.amountUgx, 0);
  }, [expenses]);

  const dailyTrendData = useMemo(() => {
    const trend: { label: string; total: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().split("T")[0];
      trend.push({
        label: key.slice(5),
        total: filteredExpenses.filter((e) => e.date === key).reduce((s, e) => s + e.amountUgx, 0),
      });
    }
    return trend;
  }, [filteredExpenses]);

  const expenseRangeData = useMemo(() => {
    const range: { label: string; min: number; max: number; line: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().split("T")[0];
      const dayExps = filteredExpenses.filter((e) => e.date === key);
      const amounts = dayExps.map((e) => e.amountUgx);
      range.push({
        label: key.slice(5),
        min: amounts.length > 0 ? Math.min(...amounts) : 0,
        max: amounts.length > 0 ? Math.max(...amounts) : 0,
        line: amounts.length > 0 ? Math.round(amounts.reduce((s, v) => s + v, 0) / amounts.length) : 0,
      });
    }
    return range;
  }, [filteredExpenses]);

  const topExpenses = useMemo(() => {
    return filteredExpenses
      .sort((a, b) => b.amountUgx - a.amountUgx)
      .slice(0, 30)
      .map((e, i) => ({
        label: CATEGORY_LABELS[e.category] || e.category,
        x: i,
        y: e.amountUgx,
        z: e.amountUgx,
      }));
  }, [filteredExpenses]);

  const categorySummary = useMemo(() => {
    const total = Object.values(byCategory).reduce((s, v) => s + v, 0);
    return Object.entries(byCategory)
      .map(([cat, amt]) => ({
        label: CATEGORY_LABELS[cat as ExpenseCategory] || cat,
        value: amt,
        pct: total > 0 ? Math.round((amt / total) * 100) : 0,
        color: COLORS[Math.max(0, CATEGORY_OPTIONS.indexOf(cat as ExpenseCategory)) % COLORS.length],
      }))
      .sort((a, b) => b.value - a.value);
  }, [byCategory]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canRecord) return;
    setSaving(true);
    setFormError("");
    setFormSuccess(false);
    try {
      if (!Number.isFinite(calculatedAmount) || calculatedAmount <= 0) throw new Error("Enter an expense amount greater than zero.");
      if (isSalaryExpense && payrollSettingsLoading) throw new Error("Payroll settings are still loading.");
      if (isSalaryExpense && payrollSettingsError) throw new Error(payrollSettingsError);
      if (isSalaryExpense && !selectedSalaryPosition) throw new Error("Select a staff position.");
      if (isSalaryExpense && isUnpaidExpense) throw new Error("Use the employee payment workflow for unpaid salaries.");
      if (!isDepreciation && !isUnpaidExpense && !expensePayers.some(person => person.id === form.paidBy)) throw new Error("Select an approved employee under Paid By.");
      if (!isDepreciation && !isUnpaidExpense && !form.receiptRef.trim()) throw new Error("Enter a Payment Voucher No.");
      if (isUnpaidExpense && !form.supplierName.trim()) throw new Error("Enter the supplier name.");
      if (isUnpaidExpense && !form.dueDate) throw new Error("Enter the supplier payment due date.");
      if (isUnpaidExpense && form.initialPaymentAmount > calculatedAmount) throw new Error("The initial payment cannot exceed the expense total.");
      const validatedAccounting = validateAccounting(accounting, "expense");
      const initialPayment = isUnpaidExpense ? Math.max(0, form.initialPaymentAmount) : calculatedAmount;
      const expenseImpact = expenseAccountingImpact(validatedAccounting, calculatedAmount, initialPayment, form.initialSettlementCode, isSalaryExpense ? { net: salaryNetPay, paye: salaryPayeResult.tax, employeeNssf: salaryEmployeeNssf, employerNssf: salaryEmployerNssf } : undefined);
      if (!accountingImpactIsBalanced(expenseImpact)) throw new Error("The expense accounting entry is incomplete or does not balance. Review the selected accounts and amounts.");
      const payrollFields = isSalaryExpense ? {
        payrollExpenseVersion: 2 as const,
        employeeId: selectedSalaryPosition!.id,
        employeeName: selectedSalaryPosition!.label,
        employeePosition: selectedSalaryPosition!.label,
        grossAmount: salaryGross,
        payeeTax: salaryPayeResult.tax,
        nssfEmployeeDeduction: salaryEmployeeNssf,
        nssfBusinessContribution: salaryEmployerNssf,
        netPayAmount: salaryNetPay,
        totalBusinessCost: salaryTotalCost,
        nssfEmployeeRatePercent,
        nssfEmployerRatePercent,
        payeApplicable: true,
        payeEligible: salaryPayeEligible,
        payeBandsApplied: payeBands,
      } : {};
      await addDoc(collection(db, "expenses"), {
        accounting: validatedAccounting,
        ...form,
        category: validatedAccounting.accountName,
        paidBy: isDepreciation || isUnpaidExpense ? "" : form.paidBy,
        receiptRef: isDepreciation || isUnpaidExpense ? "" : form.receiptRef.trim(),
        supplierName: isUnpaidExpense ? form.supplierName.trim() : "",
        dueDate: isUnpaidExpense ? form.dueDate : "",
        paymentStatus: isUnpaidExpense ? (initialPayment > 0 ? "partial" : "unpaid") : "paid",
        amountPaid: initialPayment,
        initialSettlementCode: isUnpaidExpense ? form.initialSettlementCode : validatedAccounting.settlementCode,
        bankAccountId: form.bankAccountId,
        amountUgx: calculatedAmount,
        ...payrollFields,
        createdAt: Timestamp.now(),
      });
      setForm({
        date: new Date().toISOString().split("T")[0],
        description: "", amountUgx: 0, unitCost: 0, itemCount: 1, labourTotalPayments: 0, paidBy: "", receiptRef: "", employeeId: "", supplierName: "", dueDate: "", initialPaymentAmount: 0, initialSettlementCode: "1000", bankAccountId: "baroda",
      });
      setFormSuccess(true);
      setAccounting({ ...emptyAccounting(), accountGroup: "Expenses" });
      queryClient.invalidateQueries({ queryKey: ["expenses"] });
      setTimeout(() => setFormSuccess(false), 5000);
    } catch (err) {
      console.error("Failed to save expense:", err);
      const msg = err instanceof Error ? err.message : "Failed to save expense. Please check your permissions and try again.";
      setFormError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateReport = useCallback(async (selection: PeriodSelection) => {
    const params = new URLSearchParams({
      screen: "expenses",
      periodType: selection.type,
      startDate: selection.startDate,
      endDate: selection.endDate,
      periodLabel: selection.periodLabel,
    });
    const res = await fetch(`/api/reports?${params}`);
    await downloadResponse(res, `Expenses-Report_${selection.startDate}_to_${selection.endDate}.pdf`, "Expenses report");
  }, []);

  return (
    <RouteGuard>
    <div className="space-y-6">
      <div className="space-y-3">{canRecord && <AccountsSwitcher />}<h1 className="text-2xl font-bold text-gray-900">Expenses</h1></div>
      <nav aria-label="Expenses views" className="flex gap-2 border-b border-gray-200">
        {canRecord && <button type="button" aria-pressed={activeTab === "overview"} onClick={() => setTab("overview")} className={activeTab === "overview" ? activeTabClass : inactiveTabClass}>Overview</button>}
        <button type="button" aria-pressed={activeTab === "list"} onClick={() => setTab("list")} className={activeTab === "list" ? activeTabClass : inactiveTabClass}>
          Expenses List ({expenses.length})
        </button>
      </nav>
      {activeTab === "list" ? (
        <ExpensesList expenses={expenses} loading={loading} loadError={expensesError} canEdit={canEdit} canDelete={canDelete}
          categoryLabels={CATEGORY_LABELS} />
      ) : <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 bg-gray-100 rounded-lg p-1">
            {(["day", "week", "month", "12months", "custom"] as const).map((p) => (
              <button
                key={p}
                onClick={() => setAnalyticsPeriod(p)}
                className={`px-3 py-1.5 text-sm font-medium rounded-md ${
                  analyticsPeriod === p ? "bg-white shadow-sm text-gray-900" : "text-gray-500"
                }`}
              >
                {p === "day" ? "Day" : p === "week" ? "Last Week" : p === "month" ? "Last Month" : p === "12months" ? "12 Months" : "Custom"}
              </button>
            ))}
          </div>
          {analyticsPeriod === "custom" && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2 py-1.5 border border-gray-300 rounded-md text-sm w-36"
              />
              <span className="text-xs text-gray-400">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2 py-1.5 border border-gray-300 rounded-md text-sm w-36"
              />
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <ChartCard title="Today" subtitle="Daily expense total" variant="gradient" accentColor={palette.red}>
          <div className="flex flex-col items-center justify-center h-full">
            <span className="text-3xl font-bold text-red-500">UGX {dailyTotal.toLocaleString()}</span>
            <span className="text-xs text-gray-400 mt-1">today</span>
          </div>
        </ChartCard>

        <ChartCard title="This Week" subtitle="Weekly expense total" variant="gradient" accentColor={palette.orange}>
          <div className="flex flex-col items-center justify-center h-full">
            <span className="text-3xl font-bold text-orange-500">UGX {weeklyTotal.toLocaleString()}</span>
            <span className="text-xs text-gray-400 mt-1">this week</span>
          </div>
        </ChartCard>

        <ChartCard title="This Month" subtitle="Monthly expense total" variant="gradient" accentColor={palette.violet}>
          <div className="flex flex-col items-center justify-center h-full">
            <span className="text-3xl font-bold text-violet-500">UGX {monthlyTotal.toLocaleString()}</span>
            <span className="text-xs text-gray-400 mt-1">this month</span>
          </div>
        </ChartCard>

        <MultiLineChart
          data={dailyTrendData}
          series={[{ dataKey: "total", name: "Daily Total", color: palette.rose }]}
          title="Daily Trend"
          subtitle="Last 7 days"
          height={260}
          showLegend={false}
        />

        <PieWithLegendChart
          data={categoryData.length > 0 ? categoryData : []}
          title="Expenses by Category"
          height={280}
          formatValue={(v) => `UGX ${v.toLocaleString()}`}
        />

        <AreaRangeChart
          data={expenseRangeData}
          title="Expense Range"
          subtitle="Min / avg / max per day"
          color={palette.blue}
          height={260}
        />

        <BubbleChart
          data={topExpenses}
          title="Top Expenses"
          subtitle="Largest individual costs"
          height={260}
        />

        <ChartCard title="Recent Expenses" subtitle="Latest entries" variant="gradient">
          {loading ? (
            <div className="flex items-center justify-center h-full text-gray-400 text-sm">Loading...</div>
          ) : filteredExpenses.length === 0 ? (
            <div className="flex items-center justify-center h-full text-gray-400 text-sm">No expenses recorded for this period.</div>
          ) : (
            <div className="space-y-2 overflow-y-auto max-h-[220px]">
              {filteredExpenses.slice(0, 8).map((e) => (
                <div key={e.id} className="flex justify-between items-center py-1.5 border-b border-gray-50 last:border-0">
                  <div>
                    <p className="text-xs font-semibold text-gray-700">{CATEGORY_LABELS[e.category] || e.category}</p>
                    <p className="text-[10px] text-gray-400">{e.description} · {e.date}</p>
                    {e.receiptRef && <p className="text-[10px] text-gray-400">Payment Voucher No: {e.receiptRef}</p>}
                  </div>
                  <span className="text-xs font-semibold text-red-500">UGX {e.amountUgx.toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </ChartCard>

        <ChartCard title="Category Summary" subtitle="% of total spend" variant="gradient">
          {categorySummary.length > 0 ? (
            <div className="space-y-2.5">
              {categorySummary.slice(0, 7).map((c) => (
                <div key={c.label}>
                  <div className="flex justify-between text-xs mb-0.5">
                    <span className="font-semibold text-gray-700 truncate mr-2">{c.label}</span>
                    <span className="text-gray-500 shrink-0">{c.pct}%</span>
                  </div>
                  <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${c.pct}%`, backgroundColor: c.color }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-center h-full text-gray-400 text-sm">No data</div>
          )}
        </ChartCard>
      </div>

      <ReportCard title="Expenses Report" subtitle="Download a PDF summary of expense data" onGenerate={handleGenerateReport} />

      <form onSubmit={handleSubmit} className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 space-y-4">
        <h2 className="text-lg font-semibold">Expense Entry</h2>
        <AccountingFields value={accounting} onChange={setAccounting} kind="expense" />
        {(accounting.settlementCode === "1000" || accounting.settlementCode === "2110" && form.initialPaymentAmount > 0 && form.initialSettlementCode === "1000") && <BankSelector value={form.bankAccountId} onChange={bankAccountId => setForm({ ...form, bankAccountId })} label="Pay from bank" />}
        <AccountingImpactPreview impact={expenseAccountingImpact(accounting, calculatedAmount, form.initialPaymentAmount, form.initialSettlementCode, isSalaryExpense ? { net: salaryNetPay, paye: salaryPayeResult.tax, employeeNssf: salaryEmployeeNssf, employerNssf: salaryEmployerNssf } : undefined)} />
        {depreciationLikeRecords.length > 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-semibold">Existing depreciation-like records require review</p><p className="mt-1">These entries were not changed automatically: {depreciationLikeRecords.map(expense => `${expense.date} — ${expense.description || expense.id}`).join("; ")}.</p></div>}
        {formError && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-4 rounded-xl">
            {formError}
          </div>
        )}
        {formSuccess && (
          <div className="bg-green-50 border border-green-200 text-green-700 text-sm p-4 rounded-xl">
            Expense recorded successfully.
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Date</label>
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })}
              required className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
            <input type="text" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}
              required className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
          </div>
          {isSalaryExpense ? (<>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Employee</label>
              <select value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} required className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"><option value="">Select employee position...</option>{SALARY_POSITIONS.map(position => <option key={position.id} value={position.id}>{position.label}</option>)}</select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Monthly Gross Pay (UGX)</label>
              <input type="number" value={form.labourTotalPayments || ""} onChange={(e) => setForm({ ...form, labourTotalPayments: parseInt(e.target.value) || 0 })}
                required min={0} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
            </div>
            <div className="sm:col-span-2 lg:col-span-3 rounded-lg border bg-gray-50 p-4 text-sm space-y-1">
              <p>PAYE status: <span className={salaryPayeEligible ? "font-medium text-amber-700" : "font-medium text-gray-600"}>{salaryGross > 0 ? (salaryPayeEligible ? "Eligible" : "Below configured taxable threshold") : "Enter monthly gross pay"}</span></p>
              <p>PAYE: UGX {salaryPayeResult.tax.toLocaleString()}</p>
              <p>Employee NSSF ({nssfEmployeeRatePercent}%): UGX {salaryEmployeeNssf.toLocaleString()}</p>
              <p>Net Pay: UGX {salaryNetPay.toLocaleString()}</p>
              <p>Employer NSSF ({nssfEmployerRatePercent}%): UGX {salaryEmployerNssf.toLocaleString()}</p>
              <p className="font-semibold">Total Cost: UGX {salaryTotalCost.toLocaleString()}</p>
              <p className="pt-1 text-xs text-gray-500">PAYE uses the progressive monthly bands configured under Payments → PAYE Settings. PAYE and NSSF are recorded as liabilities until remitted.</p>
            </div>
          </>) : <>
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Unit Cost (UGX)</label><input type="number" value={form.unitCost || ""} onChange={(e) => setForm({ ...form, unitCost: parseInt(e.target.value) || 0 })} required min={0} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" /></div>
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Number of Items (Frequency)</label><input type="number" value={form.itemCount || ""} onChange={(e) => setForm({ ...form, itemCount: parseInt(e.target.value) || 0 })} required min={1} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" /></div>
          </>}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Amount (UGX)</label>
            <input type="number" value={calculatedAmount || ""} readOnly required min={0} className="w-full px-3 py-2 border border-gray-200 bg-gray-50 rounded-md text-sm" />
          </div>
          {isUnpaidExpense && <><div><label className="block text-sm font-medium text-gray-700 mb-1">Supplier Name</label><input required value={form.supplierName} onChange={(e) => setForm({ ...form, supplierName: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" /></div><div><label className="block text-sm font-medium text-gray-700 mb-1">Payment Due Date</label><input required type="date" min={form.date} value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" /></div><div><label className="block text-sm font-medium text-gray-700 mb-1">Amount Paid Now (UGX)</label><input type="number" min="0" max={calculatedAmount} value={form.initialPaymentAmount || ""} onChange={(e) => setForm({ ...form, initialPaymentAmount: Number(e.target.value) || 0 })} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" /><p className="mt-1 text-xs text-gray-500">Leave at zero for a fully unpaid expense.</p></div>{form.initialPaymentAmount > 0 && <div><label className="block text-sm font-medium text-gray-700 mb-1">Initial Payment Paid From</label><select value={form.initialSettlementCode} onChange={(e) => setForm({ ...form, initialSettlementCode: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"><option value="1000">Bank</option><option value="1030">Cash</option></select></div>}</>}
          {!isDepreciation && !isUnpaidExpense && <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Paid By</label>
            <select value={form.paidBy} onChange={(e) => setForm({ ...form, paidBy: e.target.value })}
              required className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm">
              <option value="">Select...</option>
              {expensePayers.map((employee) => (<option key={employee.id} value={employee.id}>{employee.name}</option>))}
            </select>
          </div>}
          {!isDepreciation && !isUnpaidExpense && <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Payment Voucher No</label>
            <input type="text" value={form.receiptRef} onChange={(e) => { e.currentTarget.setCustomValidity(""); setForm({ ...form, receiptRef: e.target.value }); }}
              onInvalid={(e) => e.currentTarget.setCustomValidity("Enter a Payment Voucher No.")}
              required className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
          </div>}
        </div>
        <div className="flex justify-end">
          <button type="submit" disabled={saving}
            className="py-2 px-6 bg-gray-900 text-white text-sm font-medium rounded-md hover:bg-gray-800 disabled:opacity-50">
            {saving ? "Saving..." : "Record Expense"}
          </button>
        </div>
      </form>

      <CreditSettlements kind="payable" entries={expenses} />
      </>}


    </div>
    </RouteGuard>
  );
}
