import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import {
  inventoryHistoryIssue, inventoryPosting, validateInventoryTransaction,
  type InventoryTransaction,
} from "@/lib/inventory-accounting";
import {
  buildAccounts, type Journal, type LedgerSource, type NssfRemittanceEntry,
  type PayeRemittanceEntry, type PayrollPaymentEntry, type PayrollProductionEntry,
  type ProductionCostEntry, type TaxEntry,
} from "@/lib/accounts";

const ledgerCollections = [
  "saleTransactions", "expenses", "accountJournals", "productionCosts", "taxEntries",
  "productionEntries", "payments", "payeRemittances", "nssfRemittances",
] as const;
const allowedTypes = new Set([
  "raw_material_purchase", "raw_material_opening", "raw_material_loss", "raw_to_wip",
  "raw_from_wip", "wip_conversion_cost", "wip_opening", "wip_to_finished",
  "wip_wastage", "finished_goods_opening", "finished_goods_loss", "inventory_supplier_payment",
]);

export async function POST(request: NextRequest) {
  const auth = getAdminAuth();
  const db = getAdminDb();
  if (!auth || !db) return NextResponse.json({ error: "Inventory service is unavailable." }, { status: 503 });

  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return NextResponse.json({ error: "Sign in before changing inventory." }, { status: 401 });
    const identity = await auth.verifyIdToken(token, true);
    const role = (await db.collection("userRoles").doc(identity.uid).get()).data()?.role;
    const body = await request.json() as {
      action?: "update" | "delete";
      id?: string;
      revision?: number;
      entry?: InventoryTransaction;
    };
    if (!body || !["update", "delete"].includes(body.action ?? "")
      || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.id ?? "")
      || !Number.isSafeInteger(body.revision) || body.revision! < 0) {
      return NextResponse.json({ error: "Invalid inventory change." }, { status: 400 });
    }
    if (body.action === "delete" ? !["ADMIN", "FINANCE", "FINANCIAL_MANAGER"].includes(role)
      : !["ADMIN", "FINANCE", "FINANCIAL_MANAGER", "STORE_MANAGER", "PRODUCTION_SUPERVISOR"].includes(role)) {
      return NextResponse.json({ error: "Your role cannot change this inventory entry." }, { status: 403 });
    }

    const ref = db.collection("inventoryTransactions").doc(body.id!);
    const guardRef = db.collection("bankingTransferGuard").doc("current");
    await db.runTransaction(async transaction => {
      const [guard, current, inventorySnapshot] = await Promise.all([
        transaction.get(guardRef), transaction.get(ref), transaction.get(db.collection("inventoryTransactions")),
      ]);
      if (!current.exists) throw new Error("This inventory entry was removed. Reload the page.");
      const old = { ...current.data(), id: current.id } as InventoryTransaction & { revision?: number };
      if ((old.revision ?? 0) !== body.revision) throw new Error("This entry changed since it was opened. Reload before trying again.");
      if (!allowedTypes.has(old.type) || old.linkedSaleId || old.type === "finished_goods_sale") {
        throw new Error("This entry belongs to another workflow and must be changed there.");
      }
      const entries = inventorySnapshot.docs.map(snapshot => ({ ...snapshot.data(), id: snapshot.id } as InventoryTransaction));
      const remaining = entries.filter(entry => entry.id !== old.id);
      let updated: InventoryTransaction | null = null;
      if (body.action === "update") {
        if (!body.entry || body.entry.type !== old.type || body.entry.id && body.entry.id !== old.id
          || (body.entry.productionEntryId || "") !== (old.productionEntryId || "")
          || (body.entry.linkedSaleId || "") !== (old.linkedSaleId || "")) {
          throw new Error("The activity type and linked records cannot be changed.");
        }
        updated = { ...validateInventoryTransaction({ ...old, ...body.entry, bankAccountId: body.entry.bankAccountId }, entries, old.id), id: old.id };
      }
      const revised = updated ? [...remaining, { ...updated, id: old.id }] : remaining;
      const issue = inventoryHistoryIssue(revised);
      if (issue) throw new Error(issue);
      if (["raw_material_purchase", "wip_conversion_cost"].includes(old.type)) {
        const linkedPayments = revised.filter(entry => entry.type === "inventory_supplier_payment" && entry.payableSourceId === old.id);
        if (linkedPayments.length && (!updated || updated.settlementCode !== "2110"
          || linkedPayments.some(payment => payment.date < updated.date)
          || linkedPayments.reduce((sum, payment) => sum + Number(payment.amount), 0) > updated.amount + 0.01)) {
          throw new Error("This payable has linked supplier payments. Reconcile those payments before changing the source.");
        }
      }

      const productionRef = old.type === "wip_to_finished" && old.productionEntryId
        ? db.collection("productionEntries").doc(old.productionEntryId) : null;
      const production = productionRef ? await transaction.get(productionRef) : null;
      if (old.type === "wip_to_finished" && (!production?.exists
        || production.data()?.inventoryTransactionId !== old.id || !production.data()?.stockInId
        || old.finishedPacks !== production.data()?.actualPieces)) {
        throw new Error("The linked production and stock-in records need reconciliation before changing this valuation.");
      }
      const stockInRef = production ? db.collection("stockIns").doc(production.data()!.stockInId) : null;
      const stockIn = stockInRef ? await transaction.get(stockInRef) : null;
      if (stockInRef && (!stockIn?.exists || stockIn.data()?.inventoryTransactionId !== old.id)) {
        throw new Error("The linked stock-in record needs reconciliation before changing this valuation.");
      }
      if (production && (body.action === "delete" || updated?.packVariant !== old.packVariant)) {
        const stockOuts = await transaction.get(db.collection("stockOuts").where("batchRef", "==", old.batchRef));
        if (!stockOuts.empty) {
          throw new Error("This batch has stock-out records. Reconcile those movements before deleting or changing its product variant.");
        }
      }

      const before = inventoryPosting(old);
      const after = updated ? inventoryPosting(updated) : null;
      const debitSource = (posting: typeof before) => posting?.creditCode === "1000" || posting?.creditCode === "1030";
      if (debitSource(before) || debitSource(after)) {
        const snapshots = await Promise.all(ledgerCollections.map(name => transaction.get(db.collection(name))));
        const rows = Object.fromEntries(ledgerCollections.map((name, index) => [
          name, snapshots[index].docs.map(snapshot => ({ ...snapshot.data(), id: snapshot.id })),
        ]));
        const postings = entries.flatMap(entry => {
          const posting = inventoryPosting(entry);
          return posting ? [{ ...posting, id: `inventory:${entry.id}` }] : [];
        });
        const report = buildAccounts(rows.saleTransactions as LedgerSource[], rows.expenses as LedgerSource[],
          [...rows.accountJournals as Journal[], ...postings], "", "9999-12-31",
          rows.productionCosts as ProductionCostEntry[], rows.taxEntries as TaxEntry[],
          rows.productionEntries as PayrollProductionEntry[], rows.payments as PayrollPaymentEntry[],
          rows.payeRemittances as PayeRemittanceEntry[], rows.nssfRemittances as NssfRemittanceEntry[]);
        const affected = new Set([before, after].filter(debitSource).map(posting =>
          posting!.creditCode === "1000" ? `bank:${posting!.bankAccountId || "baroda"}` : "cash:1030"));
        for (const source of affected) {
          const used = (posting: typeof before) => !posting || !debitSource(posting)
            || (posting.creditCode === "1000" ? `bank:${posting.bankAccountId || "baroda"}` : "cash:1030") !== source
            ? 0 : posting.amount;
          const available = source.startsWith("bank:")
            ? report.bankBalances[source.slice(5)] ?? 0
            : report.rows.find(row => row.code === "1030")?.balance ?? 0;
          if (available + used(before) - used(after) < -0.005) {
            throw new Error("This change would leave the selected Bank or Cash balance negative.");
          }
        }
      }
      if (updated?.bankAccountId && updated.bankAccountId !== "baroda") {
        const bank = await transaction.get(db.collection("bankAccounts").doc(updated.bankAccountId));
        if (!bank.exists || bank.data()?.active !== true) throw new Error("Select an active bank.");
      }
      if (body.action === "delete") {
        transaction.delete(ref);
        if (stockInRef) transaction.delete(stockInRef);
        if (productionRef) transaction.update(productionRef, {
          movedToStockAt: FieldValue.delete(), inventoryValuedAt: FieldValue.delete(),
          inventoryTransactionId: FieldValue.delete(), stockInId: FieldValue.delete(),
          packVariant: FieldValue.delete(), unitInventoryValue: FieldValue.delete(),
        });
      } else {
        const fields = Object.fromEntries(Object.entries(updated!).filter(([key, value]) =>
          value !== undefined && !["id", "createdAt", "createdBy", "revision", "updatedAt", "updatedBy"].includes(key)));
        transaction.update(ref, { ...fields,
          ...(old.bankAccountId && !updated!.bankAccountId ? { bankAccountId: FieldValue.delete() } : {}),
          ...("requestFingerprint" in old ? { requestFingerprint: FieldValue.delete() } : {}),
          revision: body.revision! + 1, updatedAt: FieldValue.serverTimestamp(), updatedBy: identity.uid });
        if (productionRef && stockInRef) {
          transaction.update(productionRef, { packVariant: updated!.packVariant,
            unitInventoryValue: updated!.amount / (updated!.finishedPacks || 1) / 3 });
          transaction.update(stockInRef, { packVariant: updated!.packVariant });
        }
      }
      transaction.set(guardRef, { revision: (guard.data()?.revision ?? 0) + 1 });
    });
    return NextResponse.json({ id: body.id });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Inventory entry could not be changed.";
    if ((cause as { code?: string })?.code?.startsWith("auth/")) return NextResponse.json({ error: "Sign in again before changing inventory." }, { status: 401 });
    const expected = /entry|inventory|batch|stock|production|bank|cash|balance|workflow|payable|source|material|amount|quantity|value|date|supplier|activity|reconcile/i.test(message);
    if (!expected) console.error("Inventory edit failed:", cause);
    return NextResponse.json({ error: expected ? message : "Inventory entry could not be changed." }, { status: expected ? 409 : 500 });
  }
}
