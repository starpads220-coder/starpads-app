"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { collection, doc, runTransaction } from "firebase/firestore";
import { RouteGuard } from "@/components/auth/RouteGuard";
import { useAuth } from "@/lib/auth-context";
import { useRealtimeCollection } from "@/hooks/use-firestore-query";
import { db } from "@/lib/firebase";
import { ACCOUNTS, SETTLEMENT_CODES, buildAccounts, type Journal, type LedgerSource, type NssfRemittanceEntry, type ProductionCostEntry, type TaxEntry, type PayrollProductionEntry, type PayrollPaymentEntry, type PayeRemittanceEntry } from "@/lib/accounts";
import { DEPOSIT_OFFSET_ACCOUNT_CODE, DEFAULT_BANK, DEFAULT_BANK_ID, type BankInstitution, bankAccounts, bankingAccountName, cashAccounts, isBankCode, isCashCode, isCashToBank, transferDirection, validateTransfer } from "@/lib/banking";
import { todayInEat } from "@/lib/account-period";
import { inventoryPosting, type InventoryTransaction } from "@/lib/inventory-accounting";

type AccountType = "Bank" | "Cash";
type BankingTab = "deposits" | "transfers";
const today = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
const money = (value: number) => `UGX ${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const input = "mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm";
const emptyDeposit = () => ({ date: today(), receivedFrom: "", accountCode: bankAccounts[0]?.code ?? "", bankAccountId: DEFAULT_BANK_ID, description: "", paymentMethod: "Cash" as "Cash" | "Cheque", referenceNumber: "", amount: "", offsetCode: "" });
const emptyTransfer = () => ({ date: today(), fromType: "Cash" as AccountType, fromCode: "", fromBankAccountId: DEFAULT_BANK_ID, toType: "Bank" as AccountType, toCode: bankAccounts[0]?.code ?? "", toBankAccountId: DEFAULT_BANK_ID, amount: "", description: "" });
const configuredDepositOffset = ACCOUNTS.find(account => account.code === DEPOSIT_OFFSET_ACCOUNT_CODE);

export default function BankingPage() {
  const { user, userRole } = useAuth();
  const [tab, setTab] = useState<BankingTab>("deposits");
  const [deposit, setDeposit] = useState(emptyDeposit);
  const [transfer, setTransfer] = useState(emptyTransfer);
  const [selectedDepositId, setSelectedDepositId] = useState<string | null>(null);
  const [editingTransferId, setEditingTransferId] = useState<string | null>(null);
  const [pendingLinked, setPendingLinked] = useState<Journal | null>(null);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const savingRef = useRef(false);
  const transferRequestRef = useRef<{ signature: string; id: string } | null>(null);
  const depositRequestRef = useRef<{ signature: string; id: string } | null>(null);
  const [message, setMessage] = useState("");
  const [newBank, setNewBank] = useState({ name: "", date: today(), amount: "", funding: "baroda" as "baroda" | "external", reference: "" });
  const bankDirectory = useRealtimeCollection<BankInstitution>("bankAccounts", [], true);
  const institutions = useMemo(() => [DEFAULT_BANK, ...bankDirectory.data.filter(bank => bank.id !== DEFAULT_BANK_ID && bank.active)], [bankDirectory.data]);
  const bankName = (id?: string) => institutions.find(bank => bank.id === (id || DEFAULT_BANK_ID))?.name ?? "Unknown bank";
  const sales = useRealtimeCollection<LedgerSource>("saleTransactions", [], true);
  const expenses = useRealtimeCollection<LedgerSource>("expenses", [], true);
  const journals = useRealtimeCollection<Journal>("accountJournals", [], true);
  const productionCosts = useRealtimeCollection<ProductionCostEntry>("productionCosts", [], true);
  const taxEntries = useRealtimeCollection<TaxEntry>("taxEntries", [], true);
  const payrollEntries = useRealtimeCollection<PayrollProductionEntry>("productionEntries", [], true);
  const payments = useRealtimeCollection<PayrollPaymentEntry>("payments", [], true);
  const payeRemittances = useRealtimeCollection<PayeRemittanceEntry>("payeRemittances", [], true);
  const nssfRemittances = useRealtimeCollection<NssfRemittanceEntry>("nssfRemittances", [], true);
  const inventoryTransactions = useRealtimeCollection<InventoryTransaction>("inventoryTransactions", [], true);
  const canPost = ["ADMIN", "FINANCE", "FINANCIAL_MANAGER"].includes(userRole?.role ?? "");
  const error = sales.error || expenses.error || journals.error || productionCosts.error || taxEntries.error || payrollEntries.error || payments.error || payeRemittances.error || nssfRemittances.error || inventoryTransactions.error || bankDirectory.error;
  const loading = sales.loading || expenses.loading || journals.loading || productionCosts.loading || taxEntries.loading || payments.loading || payeRemittances.loading || nssfRemittances.loading || inventoryTransactions.loading || bankDirectory.loading;
  const serverConfirmed = [sales, expenses, journals, productionCosts, taxEntries, payrollEntries, payments, payeRemittances, nssfRemittances, inventoryTransactions, bankDirectory].every(source => !source.fromCache && !source.hasPendingWrites);
  const deposits = useMemo(() => journals.data.filter(entry => entry.bankingKind === "deposit" || isCashToBank(entry)).sort((a, b) => b.date.localeCompare(a.date)), [journals.data]);
  const transfers = useMemo(() => journals.data.filter(entry => entry.bankingKind === "transfer").sort((a, b) => b.date.localeCompare(a.date)), [journals.data]);
  const entriesNeedingReview = useMemo(() => journals.data.filter(entry => {
    if (entry.bankingKind === "deposit") return !isBankCode(entry.debitCode) || SETTLEMENT_CODES.includes(entry.creditCode) || !(Number(entry.amount) > 0);
    if (entry.bankingKind === "transfer") return !(Number(entry.amount) > 0)
      || isCashCode(entry.debitCode) && isCashCode(entry.creditCode)
      || isBankCode(entry.debitCode) && isBankCode(entry.creditCode) && (!entry.fromBankAccountId || !entry.toBankAccountId || entry.fromBankAccountId === entry.toBankAccountId)
      || (isCashToBank(entry) && entry.bankingLinkId !== entry.id);
    return false;
  }), [journals.data]);
  const depositsUsingAnotherOffset = useMemo(() => journals.data.filter(entry => entry.bankingKind === "deposit" && entry.creditCode !== DEPOSIT_OFFSET_ACCOUNT_CODE), [journals.data]);
  const selectedDeposit = journals.data.find(entry => entry.id === selectedDepositId) ?? (pendingLinked?.id === selectedDepositId ? pendingLinked : null);
  const linkedDeposit = selectedDeposit?.bankingKind === "transfer" && isCashToBank(selectedDeposit);
  const displayedDepositOffset = selectedDeposit?.bankingKind === "deposit"
    ? ACCOUNTS.find(account => account.code === selectedDeposit.creditCode)
    : configuredDepositOffset;
  const editingTransfer = journals.data.find(entry => entry.id === editingTransferId);
  const accountingJournals = useMemo<Journal[]>(() => [...journals.data, ...inventoryTransactions.data.flatMap(entry => {
    const posting = inventoryPosting(entry);
    return posting ? [{ ...posting, id: `inventory:${entry.id}` }] : [];
  })], [journals.data, inventoryTransactions.data]);
  const balanceReport = useMemo(() => buildAccounts(sales.data, expenses.data, accountingJournals, "", transfer.date, productionCosts.data, taxEntries.data, payrollEntries.data, payments.data, payeRemittances.data, nssfRemittances.data), [sales.data, expenses.data, accountingJournals, transfer.date, productionCosts.data, taxEntries.data, payrollEntries.data, payments.data, payeRemittances.data, nssfRemittances.data]);
  const currentBalanceReport = useMemo(() => buildAccounts(sales.data, expenses.data, accountingJournals, "", todayInEat(), productionCosts.data, taxEntries.data, payrollEntries.data, payments.data, payeRemittances.data, nssfRemittances.data), [sales.data, expenses.data, accountingJournals, productionCosts.data, taxEntries.data, payrollEntries.data, payments.data, payeRemittances.data, nssfRemittances.data]);
  const accountBalance = (code: string) => balanceReport.rows.find(row => row.code === code)?.balance ?? 0;
  const currentAccountBalance = (code: string) => currentBalanceReport.rows.find(row => row.code === code)?.balance ?? 0;
  const fromBalance = transfer.fromType === "Bank" ? balanceReport.bankBalances[transfer.fromBankAccountId] ?? 0 : accountBalance(transfer.fromCode);
  const toBalance = transfer.toType === "Bank" ? balanceReport.bankBalances[transfer.toBankAccountId] ?? 0 : accountBalance(transfer.toCode);
  const availableFrom = fromBalance + (editingTransfer && editingTransfer.date <= transfer.date && editingTransfer.creditCode === transfer.fromCode
    && (transfer.fromType !== "Bank" || (editingTransfer.fromBankAccountId ?? DEFAULT_BANK_ID) === transfer.fromBankAccountId) ? editingTransfer.amount : 0);
  const combinedCashBalance = cashAccounts.reduce((sum, account) => sum + accountBalance(account.code), 0);
  const currentBankBalance = bankAccounts.reduce((sum, account) => sum + currentAccountBalance(account.code), 0);
  const currentCashBalance = cashAccounts.reduce((sum, account) => sum + currentAccountBalance(account.code), 0);

  function chooseDeposit(entry: Journal) {
    setSelectedDepositId(entry.id);
    setPendingLinked(null);
    setDeposit({ date: entry.date, receivedFrom: entry.receivedFrom ?? "", accountCode: entry.debitCode, bankAccountId: entry.toBankAccountId ?? entry.bankAccountId ?? DEFAULT_BANK_ID, description: entry.description, paymentMethod: entry.paymentMethod ?? "Cash", referenceNumber: entry.referenceNumber ?? "", amount: String(entry.amount), offsetCode: entry.bankingKind === "deposit" ? entry.creditCode : "" });
    setTab("deposits"); setMessage("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function chooseTransfer(entry: Journal) {
    const direction = transferDirection(entry);
    setEditingTransferId(entry.id);
    const fromIsBank = isBankCode(direction.fromCode);
    const toIsBank = isBankCode(direction.toCode);
    setTransfer({ date: entry.date, fromType: fromIsBank ? "Bank" : "Cash", fromCode: direction.fromCode, fromBankAccountId: entry.fromBankAccountId ?? DEFAULT_BANK_ID, toType: toIsBank ? "Bank" : "Cash", toCode: direction.toCode, toBankAccountId: entry.toBankAccountId ?? DEFAULT_BANK_ID, amount: String(entry.amount), description: entry.description });
    setTab("transfers"); setMessage("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function saveTransfer(event: FormEvent) {
    event.preventDefault(); setMessage(""); setFieldErrors({});
    if (savingRef.current) return;
    savingRef.current = true;
    const amount = Number(transfer.amount);
    try {
      if (!canPost || !db || !user) throw new Error("You cannot record a banking entry with this account.");
      if (!serverConfirmed) throw new Error("Firestore is offline or still synchronizing. Reconnect before posting a transfer so the balance can be verified.");
      const errors: Record<string, string> = {};
      if (!transfer.date) errors.transferDate = "Choose a transfer date.";
      if (!Number.isFinite(amount) || amount <= 0) errors.transferAmount = "Enter an amount greater than zero.";
      if (transfer.fromType === "Bank" ? !isBankCode(transfer.fromCode) : !isCashCode(transfer.fromCode)) errors.transferFrom = "Choose the specific source account.";
      if (transfer.toType === "Bank" ? !isBankCode(transfer.toCode) : !isCashCode(transfer.toCode)) errors.transferTo = "Choose the specific destination account.";
      if (transfer.fromType === "Bank" && !institutions.some(bank => bank.id === transfer.fromBankAccountId)) errors.transferFrom = "Choose an active source bank.";
      if (transfer.toType === "Bank" && !institutions.some(bank => bank.id === transfer.toBankAccountId)) errors.transferTo = "Choose an active destination bank.";
      if (transfer.fromCode && transfer.fromCode === transfer.toCode && transfer.fromBankAccountId === transfer.toBankAccountId) errors.transferTo = "The destination must differ from the source bank.";
      if (Number.isFinite(amount) && amount > availableFrom + 0.005) errors.transferAmount = "The transfer amount exceeds the available balance of the source account.";
      if (Object.keys(errors).length) { setFieldErrors(errors); throw new Error(Object.values(errors)[0]); }
      validateTransfer(transfer.fromCode, transfer.toCode, amount, availableFrom,
        transfer.fromType === "Bank" ? transfer.fromBankAccountId : undefined,
        transfer.toType === "Bank" ? transfer.toBankAccountId : undefined);
      setSaving(true);
      const payload = { action: editingTransferId ? "update" : "create", date: transfer.date, fromCode: transfer.fromCode, toCode: transfer.toCode,
        fromBankAccountId: transfer.fromType === "Bank" ? transfer.fromBankAccountId : undefined,
        toBankAccountId: transfer.toType === "Bank" ? transfer.toBankAccountId : undefined,
        amount, description: transfer.description.trim() };
      const signature = JSON.stringify(payload);
      if (!transferRequestRef.current || transferRequestRef.current.signature !== signature) {
        transferRequestRef.current = { signature, id: editingTransferId ?? doc(collection(db, "accountJournals")).id };
      }
      const id = transferRequestRef.current.id;
      const response = await fetch("/api/banking/transfers", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
        body: JSON.stringify({ ...payload, id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Transfer could not be saved.");
      transferRequestRef.current = null;
      if (editingTransferId) {
        setMessage("Transfer updated. Its linked deposit uses the same date and amount.");
      } else {
        if (result.cashToBank) {
          const entry: Journal = { id, date: transfer.date, debitCode: transfer.toCode, creditCode: transfer.fromCode, amount, description: transfer.description.trim(), bankName: "Bank", toBankAccountId: transfer.toBankAccountId, bankingKind: "transfer", bankingLinkId: id, bankingStatus: "awaiting_deposit_details" };
          setPendingLinked(entry);
          setSelectedDepositId(id);
          setDeposit({ date: entry.date, receivedFrom: "", accountCode: entry.debitCode, bankAccountId: entry.toBankAccountId ?? DEFAULT_BANK_ID, description: entry.description, paymentMethod: "Cash", referenceNumber: "", amount: String(entry.amount), offsetCode: "" });
          setTab("deposits");
          setMessage("Transfer posted once. Complete the linked deposit details below; saving them will not post again.");
        } else setMessage("Transfer recorded successfully.");
      }
      setEditingTransferId(null); setTransfer({ ...transfer, amount: "", description: "" });
    } catch (cause) { setMessage(cause instanceof Error ? `Transfer was not saved: ${cause.message}` : "Transfer was not saved. Check your connection and permissions, then try again."); }
    finally { savingRef.current = false; setSaving(false); }
  }
  async function saveDeposit(event: FormEvent) {
    event.preventDefault(); setMessage(""); setFieldErrors({});
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      if (!canPost || !db || !user) throw new Error("You cannot record a banking entry with this account.");
      const amount = Number(deposit.amount);
      const errors: Record<string, string> = {};
      if (!(linkedDeposit ? selectedDeposit?.date : deposit.date)) errors.depositDate = "Choose a deposit date.";
      if (!linkedDeposit && (!Number.isFinite(amount) || amount <= 0)) errors.depositAmount = "Enter an amount greater than zero.";
      if (!deposit.receivedFrom.trim()) errors.receivedFrom = "Enter who the funds were received from.";
      if (!(linkedDeposit ? selectedDeposit?.debitCode : deposit.accountCode) || !isBankCode(linkedDeposit ? selectedDeposit?.debitCode ?? "" : deposit.accountCode)) errors.depositAccount = "Choose a mapped Bank account.";
      if (!institutions.some(bank => bank.id === (linkedDeposit ? selectedDeposit?.toBankAccountId ?? DEFAULT_BANK_ID : deposit.bankAccountId))) errors.depositAccount = "Choose an active bank.";
      const depositBankName = selectedDeposit?.bankName || "Bank";
      if (!deposit.paymentMethod) errors.depositMethod = "Choose a payment method.";
      if (!linkedDeposit && !selectedDepositId && (!configuredDepositOffset || configuredDepositOffset.group !== "Equity")) errors.depositOffset = "The configured Deposit Offset Account is missing or inactive. Contact an administrator before saving.";
      if (Object.keys(errors).length) { setFieldErrors(errors); throw new Error(Object.values(errors)[0]); }
      setSaving(true);
      if (linkedDeposit && selectedDeposit) {
        if (selectedDeposit.bankingLinkId !== selectedDeposit.id) throw new Error("This transfer has no valid deposit link. No duplicate deposit was created.");
        if (deposit.paymentMethod !== "Cash") throw new Error("A Cash-to-Bank transfer must use Cash as its payment method.");
        const ref = doc(db, "accountJournals", selectedDeposit.id);
        await runTransaction(db, async transaction => {
          const current = await transaction.get(ref);
          if (!current.exists() || current.data().bankingKind !== "transfer" || current.data().bankingLinkId !== selectedDeposit.id) throw new Error("The linked transfer has changed or was removed. Reload before continuing.");
          transaction.update(ref, { receivedFrom: deposit.receivedFrom.trim(), description: deposit.description.trim(), referenceNumber: deposit.referenceNumber.trim(), paymentMethod: "Cash", bankName: depositBankName, bankingStatus: "completed" });
        });
        setMessage("Linked deposit details completed. The transfer remains the only posting.");
      } else {
        if (selectedDepositId) {
          const prior = journals.data.find(entry => entry.id === selectedDepositId);
          if (!prior || prior.bankingKind !== "deposit") throw new Error("This deposit is no longer available for editing.");
        }
        const payload = { action: selectedDepositId ? "update" : "create", date: deposit.date, bankAccountId: deposit.bankAccountId,
          amount, description: deposit.description, receivedFrom: deposit.receivedFrom,
          paymentMethod: deposit.paymentMethod, referenceNumber: deposit.referenceNumber };
        const signature = JSON.stringify({ ...payload, selectedDepositId });
        if (!depositRequestRef.current || depositRequestRef.current.signature !== signature) {
          depositRequestRef.current = { signature, id: selectedDepositId ?? doc(collection(db, "accountJournals")).id };
        }
        const response = await fetch("/api/banking/deposits", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
          body: JSON.stringify({ ...payload, id: depositRequestRef.current.id }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Deposit could not be saved.");
        depositRequestRef.current = null;
        setMessage(selectedDepositId ? "Deposit updated successfully." : "Deposit recorded once in Bank and its offset account.");
      }
      setSelectedDepositId(null); setPendingLinked(null); setDeposit(emptyDeposit());
    } catch (cause) { setMessage(cause instanceof Error ? `Deposit was not saved: ${cause.message}` : "Deposit was not saved. Check your connection and permissions, then try again."); }
    finally { savingRef.current = false; setSaving(false); }
  }
  async function removeEntry(entry: Journal) {
    if (!canPost || !db || !user || !window.confirm(`Delete this ${entry.bankingKind === "transfer" ? "transfer and its linked deposit details" : "deposit"}? The single posting will be reversed.`)) return;
    try {
      if (entry.bankingKind === "transfer") {
        const response = await fetch("/api/banking/transfers", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
          body: JSON.stringify({ action: "delete", id: entry.id }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Transfer could not be deleted.");
      } else {
        const response = await fetch("/api/banking/deposits", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
          body: JSON.stringify({ action: "delete", id: entry.id }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Deposit could not be deleted.");
      }
      if (selectedDepositId === entry.id) { setSelectedDepositId(null); setPendingLinked(null); setDeposit(emptyDeposit()); }
      if (editingTransferId === entry.id) { setEditingTransferId(null); setTransfer(emptyTransfer()); }
      setMessage("Entry removed; its single posting was reversed.");
    } catch (cause) { setMessage(cause instanceof Error ? `Entry was not deleted: ${cause.message}` : "Entry was not deleted. Check your connection and permissions."); }
  }

  async function addBank(event: FormEvent) {
    event.preventDefault();
    if (!canPost || !user || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setMessage("");
    try {
      if (!serverConfirmed) throw new Error("Wait for the current balances to synchronize before adding a bank.");
      const response = await fetch("/api/banking/banks", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
        body: JSON.stringify({ ...newBank, amount: Number(newBank.amount) || 0 }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Bank could not be saved.");
      setNewBank({ name: "", date: today(), amount: "", funding: "baroda", reference: "" });
      setMessage("Bank created and opening funding recorded.");
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Bank could not be saved.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return <RouteGuard><div className="space-y-6">
    <header><h1 className="text-2xl font-bold">Banking</h1><p className="text-sm text-gray-500">Deposits and transfers linked to the existing Bank and Cash accounts.</p></header>
    <section className="overflow-hidden rounded-xl border bg-white" aria-labelledby="banking-balances-title">
      <div className="border-b px-5 py-4"><h2 id="banking-balances-title" className="font-semibold">Current Balances</h2><p className="mt-1 text-sm text-gray-500">Live balances as at today from recorded sales, expenses, inventory, payroll, deposits, transfers and account entries.</p></div>
      <div className="grid sm:grid-cols-2">
        <div className="border-b p-5 sm:border-b-0 sm:border-r">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Bank</p>
          <p className="mt-2 text-2xl font-bold tabular-nums">{loading ? "-" : error ? "Unavailable" : money(currentBankBalance)}</p>
        </div>
        <div className="p-5"><p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Cash</p><p className="mt-2 text-2xl font-bold tabular-nums">{loading ? "—" : error ? "Unavailable" : money(currentCashBalance)}</p><p className="mt-1 text-xs text-gray-500">Physical Cash + Mobile Money [MTN] + Mobile Money [Airtel]</p></div>
      </div>
    </section>
    <section className="rounded-xl border bg-white p-5 space-y-4">
      <div className="flex items-center justify-between"><h2 className="font-semibold">Banks</h2><span className="text-sm text-gray-500">Combined total {money(currentBankBalance)}</span></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{institutions.map(bank => <div key={bank.id} className="rounded-lg border bg-gray-50 p-3"><p className="font-medium">{bank.name}</p><p className="mt-1 text-lg font-semibold">{loading ? "-" : money(currentBalanceReport.bankBalances[bank.id] ?? 0)}</p></div>)}</div>
      {Math.abs(Object.values(currentBalanceReport.bankBalances).reduce((sum, amount) => sum + amount, 0) - currentBankBalance) > 0.005 && <p role="alert" className="text-red-700">The bank breakdown needs reconciliation before a transfer can be recorded.</p>}
      {canPost && <form onSubmit={addBank} className="grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-3">
        <label>New bank name<input required maxLength={100} className={input} value={newBank.name} onChange={event => setNewBank({ ...newBank, name: event.target.value })} /></label>
        <label>Opening amount (UGX)<input type="number" min="0" step="0.01" className={input} value={newBank.amount} onChange={event => setNewBank({ ...newBank, amount: event.target.value })} /></label>
        <label>Funding source<select className={input} value={newBank.funding} onChange={event => setNewBank({ ...newBank, funding: event.target.value as "baroda" | "external" })}><option value="baroda">Transfer from Bank of Baroda</option><option value="external">New external funds</option></select></label>
        <label>Date<input required type="date" className={input} value={newBank.date} onChange={event => setNewBank({ ...newBank, date: event.target.value })} /></label>
        <label>Reference<input maxLength={200} className={input} value={newBank.reference} onChange={event => setNewBank({ ...newBank, reference: event.target.value })} /></label>
        <button disabled={saving || loading || !!error || !serverConfirmed} className="self-end rounded-lg bg-gray-900 px-4 py-2 text-white disabled:opacity-50">Add bank</button>
      </form>}
    </section>
    <div role="tablist" aria-label="Banking sections" className="grid overflow-hidden rounded-xl border bg-white sm:grid-cols-2">{(["deposits", "transfers"] as const).map(value => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => { setTab(value); setMessage(""); }} className={`min-h-12 px-4 py-3 text-sm font-semibold ${tab === value ? "bg-gray-900 text-white" : "bg-white text-gray-700 hover:bg-gray-50"}`}>{value === "deposits" ? "Deposits" : "Transfers"}</button>)}</div>
    {loading && <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">Loading account balances and banking entries…</p>}
    {!loading && !error && !serverConfirmed && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Some ledger records are still synchronizing. Transfers remain paused until the source balance is fully confirmed.</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">Banking records could not be loaded: {error}. Posting is unavailable until the account data loads.</p>}
    {entriesNeedingReview.length > 0 && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><p className="font-semibold">Existing banking entries requiring review</p><p className="mt-1">These records were not modified automatically: {entriesNeedingReview.map(entry => entry.id).join(", ")}.</p></div>}
    {depositsUsingAnotherOffset.length > 0 && <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900"><p className="font-semibold">Existing deposits retain their original offset</p><p className="mt-1">These deposits differ from Capital Investments and were not changed: {depositsUsingAnotherOffset.map(entry => `${entry.id} (${isBankCode(entry.creditCode) ? bankName(entry.fromBankAccountId ?? entry.bankAccountId) : bankingAccountName(entry.creditCode)})`).join(", ")}.</p></div>}
    {bankAccounts.length === 0 && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">No mapped Bank account exists in the Chart of Accounts. Banking entries are disabled.</p>}
    {message && <p role="status" className="rounded-lg border bg-white p-3 text-sm">{message}</p>}
    {tab === "transfers" && <>
      {canPost && <form onSubmit={saveTransfer} className="space-y-4 rounded-xl border bg-white p-5"><div className="flex items-center justify-between"><h2 className="font-semibold">{editingTransferId ? "Edit Transfer" : "Record Transfer"}</h2>{editingTransferId && <button type="button" className="text-sm text-blue-700" onClick={() => { setEditingTransferId(null); setTransfer(emptyTransfer()); }}>Cancel edit</button>}</div>
        <div className="grid gap-4 sm:grid-cols-2"><label>Date<input required type="date" className={input} value={transfer.date} onChange={event => setTransfer({ ...transfer, date: event.target.value })} />{fieldErrors.transferDate && <span className="mt-1 block text-xs text-red-700">{fieldErrors.transferDate}</span>}</label><label>Amount (UGX)<input required type="number" min="0.01" step="0.01" className={input} value={transfer.amount} onChange={event => setTransfer({ ...transfer, amount: event.target.value })} />{fieldErrors.transferAmount && <span className="mt-1 block text-xs text-red-700">{fieldErrors.transferAmount}</span>}</label>
          <label>Transferring From<select required disabled={!!editingTransferId} className={input} value={transfer.fromType} onChange={event => { const fromType = event.target.value as AccountType; setTransfer(previous => ({ ...previous, fromType, fromCode: fromType === "Bank" ? "1000" : "1030", toType: fromType === "Bank" ? "Cash" : "Bank", toCode: fromType === "Bank" ? "1030" : "1000" })); }}><option>Bank</option><option>Cash</option></select></label>
          <label>Transferring To<select required disabled={!!editingTransferId} className={input} value={transfer.toType} onChange={event => { const toType = event.target.value as AccountType; setTransfer(previous => ({ ...previous, toType, toCode: toType === "Bank" ? "1000" : "1030" })); }}><option>Bank</option><option>Cash</option></select></label>
          {transfer.fromType === "Bank" ? <label>From bank<select required disabled={!!editingTransferId} className={input} value={transfer.fromBankAccountId} onChange={event => setTransfer({ ...transfer, fromBankAccountId: event.target.value })}>{institutions.map(bank => <option key={bank.id} value={bank.id}>{bank.name}</option>)}</select>{fieldErrors.transferFrom && <span className="mt-1 block text-xs text-red-700">{fieldErrors.transferFrom}</span>}</label> : <label>From account<select required disabled={!!editingTransferId} className={input} value={transfer.fromCode} onChange={event => setTransfer({ ...transfer, fromCode: event.target.value })}><option value="">Select Cash account...</option>{cashAccounts.map(account => <option key={account.code} value={account.code}>{bankingAccountName(account.code)}</option>)}</select>{fieldErrors.transferFrom && <span className="mt-1 block text-xs text-red-700">{fieldErrors.transferFrom}</span>}</label>}
          {transfer.toType === "Bank" ? <label>To bank<select required disabled={!!editingTransferId} className={input} value={transfer.toBankAccountId} onChange={event => setTransfer({ ...transfer, toBankAccountId: event.target.value })}>{institutions.map(bank => <option key={bank.id} value={bank.id}>{bank.name}</option>)}</select>{fieldErrors.transferTo && <span className="mt-1 block text-xs text-red-700">{fieldErrors.transferTo}</span>}</label> : <label>To account<select required disabled={!!editingTransferId} className={input} value={transfer.toCode} onChange={event => setTransfer({ ...transfer, toCode: event.target.value })}><option value="">Select Cash account...</option>{cashAccounts.map(account => <option key={account.code} value={account.code}>{bankingAccountName(account.code)}</option>)}</select>{fieldErrors.transferTo && <span className="mt-1 block text-xs text-red-700">{fieldErrors.transferTo}</span>}</label>}
          <label className="sm:col-span-2">Description or Reference (optional)<input className={input} value={transfer.description} onChange={event => setTransfer({ ...transfer, description: event.target.value })} /></label></div>
        <div className="grid gap-3 rounded-lg bg-gray-50 p-3 text-sm sm:grid-cols-2"><p>From balance: <strong>{money(availableFrom)}</strong></p><p>To balance: <strong>{money(toBalance)}</strong></p><p className="sm:col-span-2 text-gray-500">Combined Cash balance (Cash + MTN + Airtel): {money(combinedCashBalance)}</p></div>
        <button disabled={saving || loading || !!error || !serverConfirmed || !bankAccounts.length} className="rounded-lg bg-gray-900 px-4 py-2 text-white disabled:opacity-50">{saving ? "Saving…" : editingTransferId ? "Update Transfer" : "Record Transfer"}</button>
      </form>}
      <section className="overflow-hidden rounded-xl border bg-white"><h2 className="border-b px-5 py-4 font-semibold">Transfers</h2><div className="overflow-x-auto"><table className="w-full min-w-[780px] text-sm"><thead className="bg-gray-50"><tr><th className="p-3 text-left">Date</th><th className="p-3 text-left">From</th><th className="p-3 text-left">To</th><th className="p-3 text-left">Description</th><th className="p-3 text-left">Status</th><th className="p-3 text-right">Amount</th>{canPost && <th className="p-3 text-right">Actions</th>}</tr></thead><tbody>{transfers.length === 0 ? <tr><td colSpan={canPost ? 7 : 6} className="p-8 text-center text-gray-500">No transfers recorded.</td></tr> : transfers.map(entry => { return <tr key={entry.id} className="border-t"><td className="p-3">{entry.date}</td><td className="p-3">{isBankCode(entry.creditCode) ? bankName(entry.fromBankAccountId ?? entry.bankAccountId) : bankingAccountName(entry.creditCode)}</td><td className="p-3">{isBankCode(entry.debitCode) ? bankName(entry.toBankAccountId ?? entry.bankAccountId) : bankingAccountName(entry.debitCode)}</td><td className="p-3">{entry.description || "—"}</td><td className="p-3">{entry.bankingStatus === "awaiting_deposit_details" ? "Awaiting deposit details" : "Completed"}</td><td className="p-3 text-right">{money(entry.amount)}</td>{canPost && <td className="p-3 text-right whitespace-nowrap"><button type="button" className="mr-3 text-blue-700" onClick={() => chooseTransfer(entry)}>Edit</button>{isCashToBank(entry) && <button type="button" className="mr-3 text-blue-700" onClick={() => chooseDeposit(entry)}>{entry.bankingStatus === "awaiting_deposit_details" ? "Finish deposit" : "Deposit details"}</button>}<button type="button" className="text-red-700" onClick={() => removeEntry(entry)}>Delete</button></td>}</tr>; })}</tbody></table></div></section>
    </>}
    {tab === "deposits" && <>
      {canPost && <form onSubmit={saveDeposit} className="space-y-4 rounded-xl border bg-white p-5"><div className="flex items-center justify-between"><h2 className="font-semibold">{linkedDeposit ? "Complete Linked Deposit" : selectedDepositId ? "Edit Deposit" : "Record Deposit"}</h2>{selectedDepositId && <button type="button" className="text-sm text-blue-700" onClick={() => { setSelectedDepositId(null); setPendingLinked(null); setDeposit(emptyDeposit()); }}>Cancel edit</button>}</div>
        {linkedDeposit && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-800">Linked to transfer {selectedDeposit?.bankingLinkId}. Date, amount, Bank account and Cash payment method are locked. Completing details does not post again.</p>}
        {!linkedDeposit && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">A standalone deposit needs a non-cash offset account to keep the Balance Sheet balanced. If this payment was already entered on the Sales form or is already held in Cash, do not record it here again. Use Transfers for money already in Cash.</p>}
        <div className="grid gap-4 sm:grid-cols-2"><label>Date<input required disabled={linkedDeposit} type="date" className={input} value={linkedDeposit ? selectedDeposit!.date : deposit.date} onChange={event => setDeposit({ ...deposit, date: event.target.value })} />{fieldErrors.depositDate && <span className="mt-1 block text-xs text-red-700">{fieldErrors.depositDate}</span>}</label><label>Amount (UGX)<input required disabled={linkedDeposit} type="number" min="0.01" step="0.01" className={input} value={linkedDeposit ? String(selectedDeposit!.amount) : deposit.amount} onChange={event => setDeposit({ ...deposit, amount: event.target.value })} />{fieldErrors.depositAmount && <span className="mt-1 block text-xs text-red-700">{fieldErrors.depositAmount}</span>}</label>
          <label>Received From<input required type="text" className={input} value={deposit.receivedFrom} onChange={event => setDeposit({ ...deposit, receivedFrom: event.target.value })} />{fieldErrors.receivedFrom && <span className="mt-1 block text-xs text-red-700">{fieldErrors.receivedFrom}</span>}</label><label>Bank<select required disabled={linkedDeposit} className={input} value={linkedDeposit ? selectedDeposit?.toBankAccountId ?? DEFAULT_BANK_ID : deposit.bankAccountId} onChange={event => setDeposit({ ...deposit, bankAccountId: event.target.value })}>{institutions.map(bank => <option key={bank.id} value={bank.id}>{bank.name}</option>)}</select>{fieldErrors.depositAccount && <span className="mt-1 block text-xs text-red-700">{fieldErrors.depositAccount}</span>}</label>
          <label>Payment Method<select required disabled={linkedDeposit} className={input} value={linkedDeposit ? "Cash" : deposit.paymentMethod} onChange={event => setDeposit({ ...deposit, paymentMethod: event.target.value as "Cash" | "Cheque" })}><option>Cash</option><option>Cheque</option></select>{fieldErrors.depositMethod && <span className="mt-1 block text-xs text-red-700">{fieldErrors.depositMethod}</span>}</label><label>Reference Number (optional)<input className={input} value={deposit.referenceNumber} onChange={event => setDeposit({ ...deposit, referenceNumber: event.target.value })} /></label>
          <label className="sm:col-span-2">Description<input className={input} value={deposit.description} onChange={event => setDeposit({ ...deposit, description: event.target.value })} /></label>
          {!linkedDeposit && <div className="sm:col-span-2 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm"><span className="text-gray-500">Deposit Offset Account</span><p className="mt-1 font-semibold text-gray-900">{displayedDepositOffset ? `${displayedDepositOffset.name} (${displayedDepositOffset.code})` : "Not configured"}</p><p className="mt-1 text-xs text-gray-500">Applied automatically. Existing deposits keep the offset account stored on their record.</p>{fieldErrors.depositOffset && <span className="mt-1 block text-xs text-red-700">{fieldErrors.depositOffset}</span>}</div>}
        </div>
        <button disabled={saving || loading || !!error || !bankAccounts.length || (!linkedDeposit && !selectedDepositId && !configuredDepositOffset)} className="rounded-lg bg-gray-900 px-4 py-2 text-white disabled:opacity-50">{saving ? "Saving…" : linkedDeposit ? "Complete Deposit Details" : selectedDepositId ? "Update Deposit" : "Record Deposit"}</button>
      </form>}
      <section className="overflow-hidden rounded-xl border bg-white"><h2 className="border-b px-5 py-4 font-semibold">Deposits</h2><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-gray-50"><tr><th className="p-3 text-left">Date</th><th className="p-3 text-left">Received From</th><th className="p-3 text-left">Bank account</th><th className="p-3 text-left">Offset account</th><th className="p-3 text-left">Description</th><th className="p-3 text-left">Method / Reference</th><th className="p-3 text-left">Status</th><th className="p-3 text-right">Amount</th>{canPost && <th className="p-3 text-right">Actions</th>}</tr></thead><tbody>{deposits.length === 0 ? <tr><td colSpan={canPost ? 9 : 8} className="p-8 text-center text-gray-500">No deposits recorded.</td></tr> : deposits.map(entry => <tr key={entry.id} className="border-t"><td className="p-3">{entry.date}</td><td className="p-3">{entry.receivedFrom || "—"}</td><td className="p-3">{bankName(entry.toBankAccountId ?? entry.bankAccountId)}</td><td className="p-3">{entry.bankingKind === "transfer" ? "Cash (linked transfer)" : entry.offsetAccountName || bankingAccountName(entry.offsetAccountCode || entry.creditCode)}</td><td className="p-3">{entry.description || "—"}</td><td className="p-3">{entry.paymentMethod || "Cash"} · {entry.referenceNumber || "—"}</td><td className="p-3">{entry.bankingStatus === "awaiting_deposit_details" ? "Awaiting deposit details" : "Completed"}</td><td className="p-3 text-right">{money(entry.amount)}</td>{canPost && <td className="p-3 text-right whitespace-nowrap"><button type="button" className="mr-3 text-blue-700" onClick={() => chooseDeposit(entry)}>{entry.bankingStatus === "awaiting_deposit_details" ? "Finish" : "Edit"}</button><button type="button" className="text-red-700" onClick={() => removeEntry(entry)}>Delete</button></td>}</tr>)}</tbody></table></div></section>
    </>}
  </div></RouteGuard>;
}
