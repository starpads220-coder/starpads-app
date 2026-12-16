import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { ACCOUNTS, buildAccounts, type Journal, type LedgerSource, type NssfRemittanceEntry, type PayeRemittanceEntry, type PayrollPaymentEntry, type PayrollProductionEntry, type ProductionCostEntry, type TaxEntry } from "@/lib/accounts";
import { DEFAULT_BANK, DEFAULT_BANK_ID, DEPOSIT_OFFSET_ACCOUNT_CODE } from "@/lib/banking";
import { inventoryPosting, type InventoryTransaction } from "@/lib/inventory-accounting";

const collections = ["saleTransactions", "expenses", "accountJournals", "productionCosts", "taxEntries", "productionEntries", "payments", "payeRemittances", "nssfRemittances", "inventoryTransactions"] as const;

export async function POST(request: NextRequest) {
  const auth = getAdminAuth();
  const db = getAdminDb();
  if (!auth || !db) return NextResponse.json({ error: "Banking service is unavailable." }, { status: 503 });
  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return NextResponse.json({ error: "Sign in before saving a deposit." }, { status: 401 });
    const identity = await auth.verifyIdToken(token, true);
    const role = (await db.collection("userRoles").doc(identity.uid).get()).data()?.role;
    if (!["ADMIN", "FINANCE", "FINANCIAL_MANAGER"].includes(role)) return NextResponse.json({ error: "You cannot record deposits." }, { status: 403 });
    const body = await request.json() as { action?: "create" | "update" | "delete"; id?: string; date?: string; bankAccountId?: string; amount?: number; receivedFrom?: string; description?: string; paymentMethod?: "Cash" | "Cheque"; referenceNumber?: string };
    if (!["create", "update", "delete"].includes(body.action ?? "") || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.id ?? "")) return NextResponse.json({ error: "Invalid deposit request." }, { status: 400 });
    if (body.action !== "delete" && (!/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? "") || !Number.isFinite(body.amount) || !(body.amount! > 0)
      || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.bankAccountId ?? "") || !body.receivedFrom?.trim()
      || body.receivedFrom.length > 200 || typeof body.description !== "string" || body.description.length > 2000
      || !["Cash", "Cheque"].includes(body.paymentMethod ?? "") || typeof body.referenceNumber !== "string" || body.referenceNumber.length > 200)) {
      return NextResponse.json({ error: "Enter valid deposit details and select a bank." }, { status: 400 });
    }
    const ref = db.collection("accountJournals").doc(body.id!);
    const guardRef = db.collection("bankingTransferGuard").doc("current");
    await db.runTransaction(async transaction => {
      const [guard, current, bank] = await Promise.all([transaction.get(guardRef), transaction.get(ref),
        body.bankAccountId && body.bankAccountId !== DEFAULT_BANK_ID ? transaction.get(db.collection("bankAccounts").doc(body.bankAccountId)) : Promise.resolve(null)]);
      if (bank && (!bank.exists || bank.data()?.active !== true)) throw new Error("Select an active bank.");
      const prior = current.exists ? current.data() as Journal & { createdBy?: string } : null;
      if (body.action === "create" && prior) {
        if (prior.bankingKind === "deposit" && prior.createdBy === identity.uid && prior.date === body.date
          && prior.amount === body.amount && (prior.bankAccountId ?? DEFAULT_BANK_ID) === body.bankAccountId
          && prior.receivedFrom === body.receivedFrom?.trim() && prior.description === body.description?.trim()) return;
        throw new Error("This deposit ID is already in use.");
      }
      if (body.action !== "create" && (!prior || prior.bankingKind !== "deposit")) throw new Error("This deposit has changed or was removed.");
      if (prior && !ACCOUNTS.some(account => account.code === prior.creditCode)) throw new Error("The deposit offset account needs reconciliation.");
      if (prior && (body.action === "delete" || prior.bankAccountId !== body.bankAccountId || prior.amount! > body.amount!)) {
        const snapshots = await Promise.all(collections.map(name => transaction.get(db.collection(name))));
        const rows = Object.fromEntries(collections.map((name, index) => [name, snapshots[index].docs.map(snapshot => ({ ...snapshot.data(), id: snapshot.id }))]));
        const inventoryJournals = (rows.inventoryTransactions as InventoryTransaction[]).flatMap(entry => {
          const posting = inventoryPosting(entry);
          return posting ? [{ ...posting, id: `inventory:${entry.id}` }] : [];
        });
        const report = buildAccounts(rows.saleTransactions as LedgerSource[], rows.expenses as LedgerSource[],
          [...rows.accountJournals as Journal[], ...inventoryJournals], "", "9999-12-31",
          rows.productionCosts as ProductionCostEntry[], rows.taxEntries as TaxEntry[], rows.productionEntries as PayrollProductionEntry[],
          rows.payments as PayrollPaymentEntry[], rows.payeRemittances as PayeRemittanceEntry[], rows.nssfRemittances as NssfRemittanceEntry[]);
        const reduction = body.action === "delete" || (prior.bankAccountId ?? DEFAULT_BANK_ID) !== body.bankAccountId
          ? Number(prior.amount) : Number(prior.amount) - body.amount!;
        if (reduction > (report.bankBalances[prior.bankAccountId ?? DEFAULT_BANK_ID] ?? 0) + 0.005) {
          throw new Error("This bank has spent the deposited funds. Reverse later transactions before changing the deposit.");
        }
      }
      if (body.action === "delete") transaction.delete(ref);
      else {
        const bankName = body.bankAccountId === DEFAULT_BANK_ID ? DEFAULT_BANK.name : bank!.data()!.name as string;
        const data = { date: body.date, debitCode: "1000", amount: body.amount, bankAccountId: body.bankAccountId,
          description: body.description!.trim(), receivedFrom: body.receivedFrom!.trim(), paymentMethod: body.paymentMethod,
          referenceNumber: body.referenceNumber!.trim(), bankName };
        if (body.action === "update") transaction.update(ref, data);
        else transaction.create(ref, { ...data, creditCode: DEPOSIT_OFFSET_ACCOUNT_CODE, offsetAccountCode: DEPOSIT_OFFSET_ACCOUNT_CODE,
          offsetAccountName: ACCOUNTS.find(account => account.code === DEPOSIT_OFFSET_ACCOUNT_CODE)?.name ?? "Capital Investments",
          bankingKind: "deposit", bankingStatus: "completed", createdAt: FieldValue.serverTimestamp(), createdBy: identity.uid });
      }
      transaction.set(guardRef, { revision: (guard.data()?.revision ?? 0) + 1 });
    });
    return NextResponse.json({ id: body.id });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Deposit could not be saved.";
    if ((cause as { code?: string })?.code?.startsWith("auth/")) return NextResponse.json({ error: "Sign in again before saving." }, { status: 401 });
    const expected = /deposit|bank|funds|offset/i.test(message);
    if (!expected) console.error("Deposit save failed:", cause);
    return NextResponse.json({ error: expected ? message : "Deposit could not be saved." }, { status: expected ? 409 : 500 });
  }
}
