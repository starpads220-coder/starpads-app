import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { buildAccounts, type Journal, type LedgerSource, type NssfRemittanceEntry, type PayeRemittanceEntry, type PayrollPaymentEntry, type PayrollProductionEntry, type ProductionCostEntry, type TaxEntry } from "@/lib/accounts";
import { cleanBankName, DEFAULT_BANK, DEFAULT_BANK_ID, DEPOSIT_OFFSET_ACCOUNT_CODE, normaliseBankNameKey } from "@/lib/banking";
import { inventoryPosting, type InventoryTransaction } from "@/lib/inventory-accounting";

const collections = ["saleTransactions", "expenses", "accountJournals", "productionCosts", "taxEntries", "productionEntries", "payments", "payeRemittances", "nssfRemittances", "inventoryTransactions"] as const;

export async function POST(request: NextRequest) {
  const auth = getAdminAuth();
  const db = getAdminDb();
  if (!auth || !db) return NextResponse.json({ error: "Banking service is unavailable." }, { status: 503 });
  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return NextResponse.json({ error: "Sign in before adding a bank." }, { status: 401 });
    const identity = await auth.verifyIdToken(token, true);
    const role = (await db.collection("userRoles").doc(identity.uid).get()).data()?.role;
    if (!["ADMIN", "FINANCE", "FINANCIAL_MANAGER"].includes(role)) return NextResponse.json({ error: "You cannot manage banks." }, { status: 403 });
    const body = await request.json() as { name?: string; amount?: number; funding?: "baroda" | "external"; date?: string; reference?: string };
    const name = cleanBankName(body.name ?? "");
    const nameKey = normaliseBankNameKey(name);
    const amount = Number(body.amount ?? 0);
    if (name.length < 2 || name.length > 100 || nameKey === DEFAULT_BANK.nameKey
      || !Number.isFinite(amount) || amount < 0 || amount > 0 && (!["baroda", "external"].includes(body.funding ?? "")
      || !/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? "")) || typeof body.reference !== "string" || body.reference.length > 200) {
      return NextResponse.json({ error: "Enter a bank name, date, and valid funding details." }, { status: 400 });
    }
    const bankId = `bank-${createHash("sha256").update(nameKey).digest("hex").slice(0, 24)}`;
    const bankRef = db.collection("bankAccounts").doc(bankId);
    const barodaRef = db.collection("bankAccounts").doc(DEFAULT_BANK_ID);
    const fundingRef = db.collection("accountJournals").doc(`bank-opening-${bankId}`);
    const guardRef = db.collection("bankingTransferGuard").doc("current");
    await db.runTransaction(async transaction => {
      const [guard, baroda, bank, funding] = await Promise.all([
        transaction.get(guardRef), transaction.get(barodaRef), transaction.get(bankRef), transaction.get(fundingRef),
      ]);
      if (bank.exists || funding.exists) throw new Error("A bank with this name already exists.");
      if (amount > 0 && body.funding === "baroda") {
        const snapshots = await Promise.all(collections.map(collectionName => transaction.get(db.collection(collectionName))));
        const rows = Object.fromEntries(collections.map((collectionName, index) => [collectionName, snapshots[index].docs.map(snapshot => ({ ...snapshot.data(), id: snapshot.id }))]));
        const inventoryJournals = (rows.inventoryTransactions as InventoryTransaction[]).flatMap(entry => {
          const posting = inventoryPosting(entry);
          return posting ? [{ ...posting, id: `inventory:${entry.id}` }] : [];
        });
        const report = buildAccounts(rows.saleTransactions as LedgerSource[], rows.expenses as LedgerSource[],
          [...rows.accountJournals as Journal[], ...inventoryJournals], "", body.date!,
          rows.productionCosts as ProductionCostEntry[], rows.taxEntries as TaxEntry[],
          rows.productionEntries as PayrollProductionEntry[], rows.payments as PayrollPaymentEntry[],
          rows.payeRemittances as PayeRemittanceEntry[], rows.nssfRemittances as NssfRemittanceEntry[]);
        if (amount > (report.bankBalances[DEFAULT_BANK_ID] ?? 0) + 0.005) throw new Error("Bank of Baroda has insufficient funds for the opening transfer.");
      }
      if (!baroda.exists) transaction.create(barodaRef, { name: DEFAULT_BANK.name, nameKey: DEFAULT_BANK.nameKey, active: true, createdAt: FieldValue.serverTimestamp(), createdBy: identity.uid });
      transaction.create(bankRef, { name, nameKey, active: true, createdAt: FieldValue.serverTimestamp(), createdBy: identity.uid });
      if (amount > 0) {
        const transfer = body.funding === "baroda";
        transaction.create(fundingRef, {
          date: body.date, debitCode: "1000", creditCode: transfer ? "1000" : DEPOSIT_OFFSET_ACCOUNT_CODE,
          amount, description: `Opening funding for ${name}`, bankName: name,
          ...(transfer ? { bankingKind: "transfer", fromBankAccountId: DEFAULT_BANK_ID, toBankAccountId: bankId, bankingStatus: "completed" }
            : { bankingKind: "deposit", bankAccountId: bankId, bankingStatus: "completed", receivedFrom: body.reference!.trim() || "External opening funding", paymentMethod: "Cheque", referenceNumber: body.reference!.trim(), offsetAccountCode: DEPOSIT_OFFSET_ACCOUNT_CODE, offsetAccountName: "Capital Investments" }),
          createdAt: FieldValue.serverTimestamp(), createdBy: identity.uid,
        });
      }
      transaction.set(guardRef, { revision: (guard.data()?.revision ?? 0) + 1 });
    });
    return NextResponse.json({ id: bankId });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Bank could not be saved.";
    if ((cause as { code?: string })?.code?.startsWith("auth/")) return NextResponse.json({ error: "Sign in again before saving." }, { status: 401 });
    const expected = /bank|funds|opening|name/i.test(message);
    if (!expected) console.error("Bank creation failed:", cause);
    return NextResponse.json({ error: expected ? message : "Bank could not be saved." }, { status: expected ? 409 : 500 });
  }
}
