import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { inventoryPositions, type InventoryTransaction } from "@/lib/inventory-accounting";
import { PACK_SIZES, type PackSize } from "@/types";

interface DispatchRequest {
  saleId: string;
  date: string;
  batchRef: string;
  packSize: PackSize;
  quantity: number;
  customerRef: string;
  destination: string;
  dispatchedBy: string;
}

export async function POST(request: NextRequest) {
  const auth = getAdminAuth();
  const db = getAdminDb();
  if (!auth || !db) return NextResponse.json({ error: "Dispatch service is unavailable." }, { status: 503 });
  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return NextResponse.json({ error: "Sign in before dispatching a sale." }, { status: 401 });
    const identity = await auth.verifyIdToken(token, true);
    const role = (await db.collection("userRoles").doc(identity.uid).get()).data()?.role;
    if (!["ADMIN", "STORE_MANAGER", "PRODUCTION_SUPERVISOR", "FINANCIAL_MANAGER", "SALES_STAFF", "SALES_MANAGER"].includes(role)) {
      return NextResponse.json({ error: "You cannot dispatch this sale." }, { status: 403 });
    }
    const body = await request.json() as DispatchRequest;
    if (!body || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.saleId ?? "")
      || !/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? "")
      || !PACK_SIZES[body.packSize] || !Number.isInteger(body.quantity) || body.quantity <= 0
      || !body.batchRef || typeof body.customerRef !== "string" || typeof body.destination !== "string"
      || typeof body.dispatchedBy !== "string") {
      return NextResponse.json({ error: "Check the linked sale and dispatch details." }, { status: 400 });
    }
    const saleRef = db.collection("saleTransactions").doc(body.saleId);
    const stockRef = db.collection("stockOuts").doc(`sale-${body.saleId}`);
    const costRef = db.collection("inventoryTransactions").doc(`sale-${body.saleId}`);
    const guardRef = db.collection("inventoryDispatchGuard").doc("current");
    await db.runTransaction(async transaction => {
      const [guard, sale, stock, cost, stockIns, stockOuts, inventory] = await Promise.all([
        transaction.get(guardRef), transaction.get(saleRef), transaction.get(stockRef), transaction.get(costRef),
        transaction.get(db.collection("stockIns")), transaction.get(db.collection("stockOuts")),
        transaction.get(db.collection("inventoryTransactions")),
      ]);
      if (!sale.exists) throw new Error("The linked sale no longer exists.");
      const savedSale = sale.data()!;
      if (savedSale.stockStatus === "recorded" && savedSale.inventoryCostEntryId === costRef.id
        && stock.exists && cost.exists) return;
      if (savedSale.stockStatus !== "pending" || stock.exists || cost.exists
        || stockOuts.docs.some(row => row.data().saleId === body.saleId)) {
        throw new Error("This sale has already been dispatched or needs reconciliation.");
      }
      if (savedSale.date !== body.date || savedSale.batchRef !== body.batchRef
        || savedSale.packSize !== body.packSize || Number(savedSale.quantitySold) !== body.quantity
        || savedSale.customerName !== body.customerRef) {
        throw new Error("Dispatch details no longer match the saved sale. Reload the sale.");
      }
      const padQuantity = body.quantity * PACK_SIZES[body.packSize];
      const stocked = stockIns.docs.filter(row => row.data().batchRef === body.batchRef)
        .reduce((sum, row) => sum + Number(row.data().quantity || 0) * (PACK_SIZES[row.data().packSize as PackSize] || 0), 0);
      const dispatched = stockOuts.docs.filter(row => row.data().batchRef === body.batchRef)
        .reduce((sum, row) => sum + Number(row.data().quantity || 0) * (PACK_SIZES[row.data().packSize as PackSize] || 0), 0);
      if (padQuantity > stocked - dispatched) throw new Error("The selected batch has insufficient physical pads.");
      const positions = inventoryPositions(inventory.docs.map(row => ({ ...row.data(), id: row.id } as InventoryTransaction)), body.date);
      const finished = Object.entries(positions.finishedByProduct).filter(([name, item]) => item.quantity > 0 && item.value > 0
        && (!savedSale.packVariant || name.startsWith(savedSale.packVariant === "MAX" ? "Maxi" : "Standard")));
      if (finished.length !== 1) throw new Error("The saved sale needs a matching financially valued finished-pad product.");
      const [finishedGood, balance] = finished[0];
      if (padQuantity > balance.quantity) throw new Error("Insufficient financially valued finished pads.");
      const unitCost = balance.value / balance.quantity;
      transaction.create(stockRef, {
        date: body.date, batchRef: body.batchRef, packSize: body.packSize, quantity: body.quantity,
        customerRef: body.customerRef, destination: body.destination, dispatchedBy: body.dispatchedBy,
        saleId: body.saleId, saleQuantity: body.quantity, salePackSize: body.packSize,
        createdAt: FieldValue.serverTimestamp(),
      });
      transaction.create(costRef, {
        date: body.date, type: "finished_goods_sale",
        description: `Cost of pads sold - ${body.customerRef || body.saleId}`,
        reference: body.saleId, notes: "Created automatically when the linked sale was dispatched.",
        quantity: padQuantity, finishedGood, batchRef: body.batchRef, unitCost,
        amount: padQuantity * unitCost, linkedSaleId: body.saleId, workflowVersion: 2,
        createdAt: FieldValue.serverTimestamp(), createdBy: identity.uid,
      });
      transaction.update(saleRef, { stockOutIds: [stockRef.id], stockStatus: "recorded", inventoryCostEntryId: costRef.id });
      transaction.set(guardRef, { revision: (guard.data()?.revision ?? 0) + 1 });
    });
    return NextResponse.json({ success: true });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Dispatch could not be completed.";
    if ((cause as { code?: string })?.code?.startsWith("auth/")) return NextResponse.json({ error: "Sign in again before dispatching." }, { status: 401 });
    const expected = /sale|dispatch|stock|batch|finished|pads|packs|valued/i.test(message);
    if (!expected) console.error("Linked dispatch failed:", cause);
    return NextResponse.json({ error: expected ? message : "Dispatch could not be completed." }, { status: expected ? 409 : 500 });
  }
}
