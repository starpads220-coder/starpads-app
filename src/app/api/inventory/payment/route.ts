import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { createHash } from "node:crypto";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { buildAccounts, type Journal, type LedgerSource, type NssfRemittanceEntry, type PayeRemittanceEntry, type PayrollPaymentEntry, type PayrollProductionEntry, type ProductionCostEntry, type TaxEntry } from "@/lib/accounts";
import { inventoryHistoryIssue, inventoryPosting, validateInventoryTransaction, type InventoryTransaction } from "@/lib/inventory-accounting";
import { DEFAULT_BANK_ID } from "@/lib/banking";

const collections = ["saleTransactions", "expenses", "accountJournals", "productionCosts", "taxEntries", "productionEntries", "payments", "payeRemittances", "nssfRemittances", "inventoryTransactions"] as const;
const paymentTypes = new Set(["raw_material_purchase", "wip_conversion_cost", "inventory_supplier_payment"]);

export async function POST(request: NextRequest) {
  const auth = getAdminAuth();
  const db = getAdminDb();
  if (!auth || !db) return NextResponse.json({ error: "Inventory service is unavailable." }, { status: 503 });
  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return NextResponse.json({ error: "Sign in before recording inventory." }, { status: 401 });
    const identity = await auth.verifyIdToken(token, true);
    const role = (await db.collection("userRoles").doc(identity.uid).get()).data()?.role;
    if (!["ADMIN", "FINANCE", "FINANCIAL_MANAGER", "STORE_MANAGER", "PRODUCTION_SUPERVISOR"].includes(role)) {
      return NextResponse.json({ error: "You cannot record inventory with this account." }, { status: 403 });
    }
    const body = await request.json() as { id?: string; entry?: InventoryTransaction };
    if (!body?.id || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.id) || !body.entry
      || !paymentTypes.has(body.entry.type) || !["1000", "1030"].includes(body.entry.settlementCode ?? "")) {
      return NextResponse.json({ error: "Select a Bank- or Cash-paid inventory action." }, { status: 400 });
    }
    const entryRef = db.collection("inventoryTransactions").doc(body.id);
    const guardRef = db.collection("bankingTransferGuard").doc("current");
    const bankId = body.entry.settlementCode === "1000" ? body.entry.bankAccountId || DEFAULT_BANK_ID : "";
    if (bankId && !/^[a-zA-Z0-9_-]{1,128}$/.test(bankId)) return NextResponse.json({ error: "Select an active bank." }, { status: 400 });
    const fingerprint = createHash("sha256").update(JSON.stringify(body.entry)).digest("hex");
    await db.runTransaction(async transaction => {
      const [guard, existing, bank] = await Promise.all([transaction.get(guardRef), transaction.get(entryRef),
        bankId && bankId !== DEFAULT_BANK_ID ? transaction.get(db.collection("bankAccounts").doc(bankId)) : Promise.resolve(null)]);
      if (bank && (!bank.exists || bank.data()?.active !== true)) throw new Error("Select an active bank.");
      if (existing.exists) {
        const saved = existing.data()!;
        if (saved.createdBy === identity.uid && saved.requestFingerprint === fingerprint) return;
        throw new Error("This inventory submission has already been used for another entry.");
      }
      const snapshots = await Promise.all(collections.map(name => transaction.get(db.collection(name))));
      const rows = Object.fromEntries(collections.map((name, index) => [
        name, snapshots[index].docs.map(doc => ({ ...doc.data(), id: doc.id })),
      ]));
      const priorInventory = rows.inventoryTransactions as InventoryTransaction[];
      const entry = validateInventoryTransaction(body.entry!, priorInventory);
      const historyIssue = inventoryHistoryIssue([...priorInventory, { ...entry, id: body.id! }]);
      if (historyIssue) throw new Error(historyIssue);
      const inventoryJournals = priorInventory.flatMap(item => {
        const posting = inventoryPosting(item);
        return posting ? [{ ...posting, id: `inventory:${item.id}` }] : [];
      });
      const report = buildAccounts(
        rows.saleTransactions as LedgerSource[], rows.expenses as LedgerSource[],
        [...rows.accountJournals as Journal[], ...inventoryJournals], "", entry.date,
        rows.productionCosts as ProductionCostEntry[], rows.taxEntries as TaxEntry[],
        rows.productionEntries as PayrollProductionEntry[], rows.payments as PayrollPaymentEntry[],
        rows.payeRemittances as PayeRemittanceEntry[], rows.nssfRemittances as NssfRemittanceEntry[],
      );
      const available = entry.settlementCode === "1000" ? report.bankBalances[bankId] ?? 0
        : report.rows.find(row => row.code === entry.settlementCode)?.balance ?? 0;
      if (entry.amount > available + 0.005) throw new Error("The inventory payment exceeds the available Bank or Cash balance.");
      const { date, type, description, reference, notes, material, rolls, metres, purchaseUnits,
        stockQuantity, stockUnit, purchaseUnit, supplierName, warehouseLocation, deliveryCost,
        otherLandedCost, materialAccountCode, conversionCostCategory, unitCost, quantity,
        finishedPacks, finishedGood, batchRef, amount, settlementCode, payableSourceId } = entry;
      const saved = { date, type, description, reference, notes, material, rolls, metres, purchaseUnits,
        stockQuantity, stockUnit, purchaseUnit, supplierName, warehouseLocation, deliveryCost,
        otherLandedCost, materialAccountCode, conversionCostCategory, unitCost, quantity,
        finishedPacks, finishedGood, batchRef, amount, settlementCode, payableSourceId,
        ...(bankId ? { bankAccountId: bankId } : {}) };
      transaction.create(entryRef, { ...Object.fromEntries(Object.entries(saved).filter(([, value]) => value !== undefined)),
        workflowVersion: 2, requestFingerprint: fingerprint, createdAt: FieldValue.serverTimestamp(), createdBy: identity.uid });
      transaction.set(guardRef, { revision: (guard.data()?.revision ?? 0) + 1 });
    });
    return NextResponse.json({ id: body.id });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Inventory payment could not be saved.";
    if ((cause as { code?: string })?.code?.startsWith("auth/")) return NextResponse.json({ error: "Sign in again before saving." }, { status: 401 });
    const expected = /inventory|payment|stock|payable|material|unit cost|quantity|value|source|date|supplier/i.test(message);
    if (!expected) console.error("Inventory payment failed:", cause);
    return NextResponse.json({ error: expected ? message : "Inventory payment could not be saved." }, { status: expected ? 409 : 500 });
  }
}
