import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { buildAccounts, type Journal, type LedgerSource, type NssfRemittanceEntry, type PayeRemittanceEntry, type PayrollPaymentEntry, type PayrollProductionEntry, type ProductionCostEntry, type TaxEntry } from "@/lib/accounts";
import { isBankCode, isCashCode, validateTransfer } from "@/lib/banking";
import { inventoryPosting, type InventoryTransaction } from "@/lib/inventory-accounting";

const ledgerCollections = ["saleTransactions", "expenses", "accountJournals", "productionCosts", "taxEntries", "productionEntries", "payments", "payeRemittances", "nssfRemittances", "inventoryTransactions"] as const;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

interface TransferRequest {
  action: "create" | "update" | "delete";
  id: string;
  date?: string;
  fromCode?: string;
  toCode?: string;
  amount?: number;
  description?: string;
}

export async function POST(request: NextRequest) {
  const auth = getAdminAuth();
  const db = getAdminDb();
  if (!auth || !db) return NextResponse.json({ error: "Banking service is unavailable." }, { status: 503 });

  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return NextResponse.json({ error: "Sign in to save a transfer." }, { status: 401 });
    const identity = await auth.verifyIdToken(token, true);
    const role = (await db.collection("userRoles").doc(identity.uid).get()).data();
    if (!["ADMIN", "FINANCE", "FINANCIAL_MANAGER"].includes(role?.role)) {
      return NextResponse.json({ error: "You cannot record a banking entry with this account." }, { status: 403 });
    }

    const body = await request.json() as TransferRequest;
    if (!body || !["create", "update", "delete"].includes(body.action) || typeof body.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.id)) {
      return NextResponse.json({ error: "Invalid transfer request." }, { status: 400 });
    }
    if (body.action !== "delete") {
      const validDate = datePattern.test(body.date ?? "") && Number.isFinite(Date.parse(body.date!));
      const validDescription = typeof body.description === "string" && body.description.length <= 2000;
      const validSource = isBankCode(body.fromCode ?? "") || isCashCode(body.fromCode ?? "");
      const validDestination = isBankCode(body.toCode ?? "") || isCashCode(body.toCode ?? "");
      if (!validDate || !validDescription || typeof body.amount !== "number" || !validSource || !validDestination) {
        return NextResponse.json({ error: "Enter a valid date, amount and Bank or Cash accounts." }, { status: 400 });
      }
    }

    const transferRef = db.collection("accountJournals").doc(body.id);
    const guardRef = db.collection("bankingTransferGuard").doc("current");
    const result = await db.runTransaction(async transaction => {
      const [guard, existing] = await Promise.all([
        transaction.get(guardRef),
        transaction.get(transferRef),
      ]);
      const prior = existing.exists ? existing.data() as Journal & { createdBy?: string } : null;
      if (body.action === "create" && prior) {
        if (prior.bankingKind === "transfer" && prior.createdBy === identity.uid && prior.date === body.date && prior.creditCode === body.fromCode && prior.debitCode === body.toCode && prior.amount === body.amount && prior.description === body.description?.trim()) {
          return { id: body.id, cashToBank: isCashCode(prior.creditCode), alreadySaved: true };
        }
        throw new Error("This transfer ID already belongs to another entry. Reload and try again.");
      }
      if (body.action !== "create" && (!prior || prior.bankingKind !== "transfer")) throw new Error("This transfer has changed or was removed. Reload and try again.");
      if (body.action === "delete") {
        transaction.delete(transferRef);
        transaction.set(guardRef, { revision: (guard.data()?.revision ?? 0) + 1 });
        return { id: body.id, cashToBank: false, alreadySaved: false };
      }
      if (body.action === "update" && (prior!.creditCode !== body.fromCode || prior!.debitCode !== body.toCode)) {
        throw new Error("The linked account direction cannot be changed while editing. Create a new transfer instead.");
      }

      const snapshots = await Promise.all(ledgerCollections.map(name => transaction.get(db.collection(name))));
      const rows = Object.fromEntries(ledgerCollections.map((name, index) => [
        name,
        snapshots[index].docs.map(snapshot => ({ ...snapshot.data(), id: snapshot.id })),
      ]));
      const inventoryJournals = (rows.inventoryTransactions as InventoryTransaction[]).flatMap(entry => {
        const posting = inventoryPosting(entry);
        return posting ? [{ ...posting, id: `inventory:${entry.id}` }] : [];
      });
      const report = buildAccounts(
        rows.saleTransactions as LedgerSource[], rows.expenses as LedgerSource[],
        [...rows.accountJournals as Journal[], ...inventoryJournals], "", body.date!,
        rows.productionCosts as ProductionCostEntry[], rows.taxEntries as TaxEntry[],
        rows.productionEntries as PayrollProductionEntry[], rows.payments as PayrollPaymentEntry[],
        rows.payeRemittances as PayeRemittanceEntry[], rows.nssfRemittances as NssfRemittanceEntry[],
      );
      const sourceBalance = report.rows.find(row => row.code === body.fromCode)?.balance ?? 0;
      const restoredAmount = prior && prior.date <= body.date! && prior.creditCode === body.fromCode ? Number(prior.amount) : 0;
      validateTransfer(body.fromCode!, body.toCode!, body.amount!, sourceBalance + restoredAmount);

      if (body.action === "update") {
        transaction.update(transferRef, { date: body.date, amount: body.amount, description: body.description!.trim() });
      } else {
        const cashToBank = isCashCode(body.fromCode!);
        transaction.create(transferRef, {
          id: body.id, date: body.date, debitCode: body.toCode, creditCode: body.fromCode,
          amount: body.amount, description: body.description!.trim(), bankName: "Bank",
          bankingKind: "transfer", bankingStatus: cashToBank ? "awaiting_deposit_details" : "completed",
          ...(cashToBank ? { bankingLinkId: body.id } : {}),
          createdAt: FieldValue.serverTimestamp(), createdBy: identity.uid,
        });
      }
      transaction.set(guardRef, { revision: (guard.data()?.revision ?? 0) + 1 });
      return { id: body.id, cashToBank: isCashCode(body.fromCode!), alreadySaved: false };
    });
    return NextResponse.json(result);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Transfer could not be saved.";
    if ((cause as { code?: string })?.code?.startsWith("auth/")) {
      return NextResponse.json({ error: "Your sign-in has expired. Sign in again before saving." }, { status: 401 });
    }
    const expected = /transfer amount|Transfer between|Select an existing|Enter an amount|transfer has changed|transfer ID|linked account direction/.test(message);
    if (!expected) console.error("Banking transfer failed:", cause);
    return NextResponse.json({ error: expected ? message : "Transfer could not be saved. Try again." }, { status: expected ? 409 : 500 });
  }
}
