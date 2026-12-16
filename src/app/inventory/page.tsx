"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { addDoc, collection, doc, Timestamp, where, writeBatch } from "firebase/firestore";
import { RouteGuard } from "@/components/auth/RouteGuard";
import { useAuth } from "@/lib/auth-context";
import { db } from "@/lib/firebase";
import { BankSelector } from "@/components/BankSelector";
import { useRealtimeCollection } from "@/hooks/use-firestore-query";
import { MATERIAL_CATALOG, materialDefinition, unitLabel } from "@/lib/material-catalog";
import { inventoryHistoryIssue, inventoryPayableSources, inventoryPositions, inventoryTypeLabel, validateInventoryTransaction, type InventoryTransaction, type InventoryTransactionType } from "@/lib/inventory-accounting";
import type { Batch, ProductionEntry } from "@/types";

type Tab = "overview" | "materials" | "production" | "completed" | "finished" | "adjustments" | "history";
type Action = "receive" | "issue" | "return" | "production_cost" | "completed" | "waste" | "supplier_payment";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
const money = (value: number) => `UGX ${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100";

const blank = () => ({
  action: "receive" as Action, date: today(), material: "PUL", purchaseUnits: "", stockQuantity: "", unitCost: "",
  supplierName: "", payableSourceId: "", reference: "", warehouseLocation: "Main Store", deliveryCost: "", otherLandedCost: "", settlementCode: "1000", bankAccountId: "baroda",
  batchRef: "", productionEntryId: "", packVariant: "STANDARD" as "STANDARD" | "MAX", finishedGood: "Standard Reusable Pad Pack", completedQuantity: "", totalValue: "", rejectedQuantity: "", reason: "", notes: "", wasteArea: "materials" as "materials" | "production" | "finished",
  conversionCostCategory: "factory_overhead" as "direct_labor" | "factory_overhead" | "outside_processing",
});

const ACTIONS: { id: Action; label: string; help: string }[] = [
  { id: "receive", label: "Receive Materials", help: "Add purchased materials and their landed cost to stock." },
  { id: "issue", label: "Issue Materials to Production", help: "Move materials from the store into production." },
  { id: "return", label: "Return Materials from Production", help: "Return unused production materials to the store." },
  { id: "production_cost", label: "Add Production Cost", help: "Add approved labor, factory overhead, or outside processing to production WIP." },
  { id: "completed", label: "Finished Goods Value", help: "Value an existing STG-10 entry and move it into finished stock once." },
  { id: "waste", label: "Record Waste / Adjustment", help: "Record damaged, rejected, missing, or written-down inventory." },
  { id: "supplier_payment", label: "Pay Inventory Supplier", help: "Settle a supplier balance without changing inventory." },
];

export default function ManufacturingInventoryPage() {
  const { user, userRole } = useAuth();
  const inventory = useRealtimeCollection<InventoryTransaction>("inventoryTransactions");
  const batchesQuery = useRealtimeCollection<Batch>("batches");
  const productionEntries = useRealtimeCollection<ProductionEntry>("productionEntries", [where("stageId", "==", "STG-10")]);
  const [tab, setTab] = useState<Tab>("overview");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(blank);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const paymentRequestRef = useRef<{ signature: string; id: string } | null>(null);
  const canPost = ["ADMIN", "FINANCE", "FINANCIAL_MANAGER", "STORE_MANAGER", "PRODUCTION_SUPERVISOR"].includes(userRole?.role ?? "");
  const position = useMemo(() => inventoryPositions(inventory.data), [inventory.data]);
  const material = materialDefinition(form.material);
  const activeBatch = batchesQuery.data.find(batch => batch.status === "ACTIVE");
  const selectedRaw = position.rawByMaterial[form.material] ?? { metres: 0, value: 0 };
  const productionWipValue = position.wipValue;
  const stockQuantity = Number(form.stockQuantity) || 0;
  const purchaseCost = stockQuantity * (Number(form.unitCost) || 0);
  const landedCost = purchaseCost + (Number(form.deliveryCost) || 0) + (Number(form.otherLandedCost) || 0);
  const averageUnitCost = selectedRaw.metres > 0 ? selectedRaw.value / selectedRaw.metres : 0;
  const finishedRows = Object.entries(position.finishedByProduct).filter(([, row]) => row.quantity !== 0 || row.value !== 0);
  const selectedFinishedBalance = position.finishedByProduct[form.finishedGood] ?? { quantity: 0, value: 0 };
  const finishedLossUnitCost = selectedFinishedBalance.quantity > 0 ? selectedFinishedBalance.value / selectedFinishedBalance.quantity : 0;
  const payableSources = useMemo(() => inventoryPayableSources(inventory.data, form.date), [inventory.data, form.date]);
  const payable = payableSources.total;
  const statementPreviewAmount = form.action === "receive" ? landedCost
    : form.action === "issue" ? stockQuantity * averageUnitCost
      : form.action === "return" ? stockQuantity * (averageUnitCost || (productionWipValue / Math.max(stockQuantity, 1)))
      : form.action === "completed" ? (Number(form.completedQuantity) || 0) * (Number(form.unitCost) || 0)
        : form.action === "waste" ? form.wasteArea === "production" ? Number(form.totalValue) || 0
          : form.wasteArea === "finished" ? (Number(form.completedQuantity) || 0) * finishedLossUnitCost : stockQuantity * averageUnitCost
          : Number(form.totalValue) || 0;
  const pendingFinishedEntries = productionEntries.data
    .filter(entry => entry.stageId === "STG-10" && !entry.movedToStockAt)
    .sort((a, b) => b.date.localeCompare(a.date));
  const selectedFinishedEntry = pendingFinishedEntries.find(entry => entry.id === form.productionEntryId);

  const reset = (action: Action = "receive") => {
    const entry = action === "completed" ? pendingFinishedEntries[0] : undefined;
    setForm({ ...blank(), action, productionEntryId: entry?.id ?? "", batchRef: entry?.batchRef ?? "", completedQuantity: entry ? String(entry.actualPieces) : "", unitCost: action === "completed" ? "12000" : "" });
    setMessage("");
  };
  const openAction = (action: Action) => { reset(action); setShowForm(true); };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canPost || saving) return;
    setSaving(true); setMessage("");
    try {
      let type: InventoryTransactionType;
      let amount = 0;
      let quantity = 0;
      let entryStockQuantity = stockQuantity;
      let unitCost = Number(form.unitCost) || 0;
      if (form.action === "receive") { type = "raw_material_purchase"; amount = landedCost; unitCost = stockQuantity > 0 ? purchaseCost / stockQuantity : 0; }
      else if (form.action === "issue") { type = "raw_to_wip"; unitCost = averageUnitCost; amount = stockQuantity * unitCost; }
      else if (form.action === "return") { type = "raw_from_wip"; unitCost = averageUnitCost || (productionWipValue / Math.max(stockQuantity, 1)); amount = stockQuantity * unitCost; }
      else if (form.action === "production_cost") { type = "wip_conversion_cost"; amount = Number(form.totalValue) || 0; entryStockQuantity = 0; }
      else if (form.action === "completed") {
        if (!selectedFinishedEntry) throw new Error("Select an STG-10 finished-pack entry that has not yet been moved to stock.");
        type = "wip_to_finished";
        const finishedPacks = selectedFinishedEntry.actualPieces;
        quantity = finishedPacks * 3;
        amount = finishedPacks * (Number(form.unitCost) || 0);
        unitCost = quantity > 0 ? amount / quantity : 0; entryStockQuantity = 0;
      }
      else if (form.action === "waste") {
        type = form.wasteArea === "production" ? "wip_wastage" : form.wasteArea === "finished" ? "finished_goods_loss" : "raw_material_loss";
        if (form.wasteArea === "finished") {
          quantity = Number(form.completedQuantity) || 0;
          entryStockQuantity = 0;
          unitCost = finishedLossUnitCost;
          amount = quantity * unitCost;
        } else {
          amount = form.wasteArea === "production" ? Number(form.totalValue) || 0 : stockQuantity * averageUnitCost;
          unitCost = form.wasteArea === "production" ? 0 : averageUnitCost;
          if (form.wasteArea === "production") entryStockQuantity = 0;
        }
      } else { type = "inventory_supplier_payment"; amount = Number(form.totalValue) || 0; entryStockQuantity = 0; }

      const description = form.action === "receive" ? `Received ${material.name} from ${form.supplierName || "supplier"}`
        : form.action === "issue" ? `Issued ${material.name} to production`
          : form.action === "return" ? `Returned unused ${material.name} from production`
            : form.action === "production_cost" ? `Added ${form.conversionCostCategory.replaceAll("_", " ")} to production`
            : form.action === "completed" ? `${form.packVariant === "MAX" ? "Maxi" : "Standard"} finished packs valued from STG-10 entry ${form.productionEntryId}`
              : form.action === "waste" ? form.reason || "Inventory waste or adjustment"
                : `Payment to ${form.supplierName || "inventory supplier"}`;
      const productionReference = ["issue", "return", "production_cost"].includes(form.action)
        || (form.action === "waste" && form.wasteArea === "production");
      const candidate = validateInventoryTransaction({
        date: form.date, type, description, reference: form.reference, notes: form.notes, material: form.material,
        rolls: Number(form.purchaseUnits) || 0, purchaseUnits: Number(form.purchaseUnits) || 0, metres: entryStockQuantity, stockQuantity: entryStockQuantity,
        stockUnit: material.stockUnit, purchaseUnit: material.purchaseUnit, unitCost, quantity, finishedPacks: form.action === "completed" ? selectedFinishedEntry?.actualPieces : undefined, finishedGood: form.action === "completed" ? `${form.packVariant === "MAX" ? "Maxi" : "Standard"} Reusable Pad` : form.finishedGood, batchRef: form.action === "completed" ? selectedFinishedEntry?.batchRef ?? form.batchRef : productionReference ? "PRODUCTION" : "",
        amount, settlementCode: ["receive", "supplier_payment", "production_cost"].includes(form.action) ? form.settlementCode as "1000" | "1030" | "2110" : undefined,
        bankAccountId: ["receive", "supplier_payment", "production_cost"].includes(form.action) && form.settlementCode === "1000" ? form.bankAccountId : undefined,
        supplierName: form.supplierName, payableSourceId: form.action === "supplier_payment" ? form.payableSourceId : undefined, warehouseLocation: form.warehouseLocation, deliveryCost: Number(form.deliveryCost) || 0,
        otherLandedCost: Number(form.otherLandedCost) || 0, materialAccountCode: material.accountCode, conversionCostCategory: form.conversionCostCategory,
      }, inventory.data);
      const simulated = [...inventory.data, { ...candidate, id: "new" }];
      const issue = inventoryHistoryIssue(simulated);
      if (issue) throw new Error(issue);
      const saved = Object.fromEntries(Object.entries(candidate).filter(([, value]) => value !== undefined));
      if (form.action === "completed" && selectedFinishedEntry) {
        const atomicWrite = writeBatch(db);
        const inventoryRef = doc(collection(db, "inventoryTransactions"));
        const stockInRef = doc(collection(db, "stockIns"));
        atomicWrite.set(inventoryRef, { ...saved, productionEntryId: selectedFinishedEntry.id, packVariant: form.packVariant, workflowVersion: 3, createdAt: Timestamp.now(), createdBy: userRole?.uid ?? "" });
        atomicWrite.set(stockInRef, { date: selectedFinishedEntry.date, batchRef: selectedFinishedEntry.batchRef, packSize: "ONE_PACK", packVariant: form.packVariant, quantity: selectedFinishedEntry.actualPieces, receivedBy: selectedFinishedEntry.employeeId, notes: `Automatically moved from STG-10 and valued as ${form.packVariant === "MAX" ? "Maxi" : "Standard"}.`, productionEntryId: selectedFinishedEntry.id, inventoryTransactionId: inventoryRef.id, createdAt: Timestamp.now() });
        atomicWrite.update(doc(db, "productionEntries", selectedFinishedEntry.id), { movedToStockAt: Timestamp.now(), inventoryValuedAt: Timestamp.now(), inventoryTransactionId: inventoryRef.id, stockInId: stockInRef.id, packVariant: form.packVariant, unitInventoryValue: unitCost });
        await atomicWrite.commit();
      } else if (["raw_material_purchase", "wip_conversion_cost", "inventory_supplier_payment"].includes(type)
        && ["1000", "1030"].includes(candidate.settlementCode ?? "")) {
        if (!user) throw new Error("Sign in before recording an inventory payment.");
        const signature = JSON.stringify(saved);
        if (!paymentRequestRef.current || paymentRequestRef.current.signature !== signature) {
          paymentRequestRef.current = { signature, id: doc(collection(db, "inventoryTransactions")).id };
        }
        const response = await fetch("/api/inventory/payment", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
          body: JSON.stringify({ id: paymentRequestRef.current.id, entry: saved }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Inventory payment could not be saved.");
        paymentRequestRef.current = null;
      } else await addDoc(collection(db, "inventoryTransactions"), { ...saved, workflowVersion: 2, createdAt: Timestamp.now(), createdBy: userRole?.uid ?? "" });
      const actionLabel = ACTIONS.find(item => item.id === form.action)?.label;
      setForm(blank()); // clear form so reopening shows a fresh record and avoids accidental duplicate submissions
      setMessage(`${actionLabel} recorded successfully.`);
      setShowForm(false);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to record inventory activity."); }
    finally { setSaving(false); }
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "overview", label: "Overview" }, { id: "materials", label: "Materials" }, { id: "production", label: "Production Flow" },
    { id: "completed", label: "Finished Goods Value" }, { id: "finished", label: "Finished Goods" }, { id: "adjustments", label: "Adjustments & Waste" }, { id: "history", label: "History" },
  ];

  return <RouteGuard><main className="space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h1 className="text-2xl font-bold text-gray-900">Manufacturing Inventory</h1><p className="mt-1 text-sm text-gray-500">Track materials from the store, through production, into finished goods from one simple workflow.</p></div>
      {canPost && <button onClick={() => setShowForm(value => !value)} className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800">{showForm ? "Close Form" : "Record Inventory Activity"}</button>}
    </div>

    <div className="flex gap-1 overflow-x-auto rounded-xl border bg-white p-1">{tabs.map(item => <button key={item.id} onClick={() => setTab(item.id)} className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium ${tab === item.id ? "bg-gray-900 text-white" : "text-gray-600 hover:bg-gray-100"}`}>{item.label}</button>)}</div>
    {message && <p role="status" className={`rounded-lg border p-3 text-sm ${/unable|insufficient|still has|select/i.test(message) ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}>{message}</p>}

    {showForm && <form onSubmit={save} className="space-y-5 rounded-2xl border bg-white p-5 shadow-sm">
      <div><h2 className="text-lg font-semibold">Record Inventory Activity</h2><p className="text-sm text-gray-500">Select what happened. The system calculates quantities, values, and accounting entries automatically.</p></div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{ACTIONS.map(action => <button type="button" key={action.id} onClick={() => reset(action.id)} className={`rounded-xl border p-3 text-left ${form.action === action.id ? "border-blue-600 bg-blue-50" : "hover:bg-gray-50"}`}><strong className="block text-sm">{action.label}</strong><span className="mt-1 block text-xs text-gray-500">{action.help}</span></button>)}</div>
      <div className="grid gap-4 md:grid-cols-3">
        <label className="text-sm">Date<input required type="date" className={input} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></label>
        {["receive", "issue", "return"].includes(form.action) && <label className="text-sm">Material<select className={input} value={form.material} onChange={e => setForm({ ...form, material: e.target.value })}>{MATERIAL_CATALOG.map(item => <option key={item.code} value={item.code}>{item.name} ({unitLabel(item.stockUnit)})</option>)}</select></label>}
        {form.action === "completed" && <label className="text-sm md:col-span-2">STG-10 finished-pack entry<select required className={input} value={form.productionEntryId} onChange={e => { const entry = pendingFinishedEntries.find(item => item.id === e.target.value); setForm({ ...form, productionEntryId: e.target.value, batchRef: entry?.batchRef ?? "", completedQuantity: entry ? String(entry.actualPieces) : "" }); }}><option value="">Select finished packs...</option>{pendingFinishedEntries.map(entry => <option key={entry.id} value={entry.id}>{entry.date} — {entry.actualPieces.toLocaleString()} packs — {batchesQuery.data.find(batch => batch.id === entry.batchRef)?.batchNumber ?? entry.batchRef}</option>)}</select><span className="mt-1 block text-xs text-gray-500">Only STG-10 entries not yet moved to stock appear here. Current production WIP: {money(productionWipValue)}</span></label>}
        {form.action === "receive" && <><label className="text-sm">Supplier<input required className={input} value={form.supplierName} onChange={e => setForm({ ...form, supplierName: e.target.value })} /></label>{material.purchaseUnit !== material.stockUnit && <label className="text-sm">Number of {unitLabel(material.purchaseUnit)}<input type="number" min="0" step="0.0001" className={input} value={form.purchaseUnits} onChange={e => setForm({ ...form, purchaseUnits: e.target.value })} /></label>}</>}
        {["receive", "issue", "return"].includes(form.action) && <><label className="text-sm">Total {unitLabel(material.stockUnit)}<input required type="number" min="0.0001" step="0.0001" className={input} value={form.stockQuantity} onChange={e => setForm({ ...form, stockQuantity: e.target.value })} />{form.action !== "receive" && <span className="mt-1 block text-xs text-gray-500">Available: {selectedRaw.metres.toLocaleString()} {unitLabel(material.stockUnit, selectedRaw.metres)} · average {money(averageUnitCost)} per {material.stockUnit}</span>}</label>{form.action === "receive" && <label className="text-sm">Purchase cost per {material.stockUnit}<input required type="number" min="0.01" step="0.01" className={input} value={form.unitCost} onChange={e => setForm({ ...form, unitCost: e.target.value })} /></label>}</>}
        {form.action === "receive" && <><label className="text-sm">Delivery cost<input type="number" min="0" step="0.01" className={input} value={form.deliveryCost} onChange={e => setForm({ ...form, deliveryCost: e.target.value })} /></label><label className="text-sm">Other landed cost<input type="number" min="0" step="0.01" className={input} value={form.otherLandedCost} onChange={e => setForm({ ...form, otherLandedCost: e.target.value })} /></label><label className="text-sm">Paid From / Credit<select className={input} value={form.settlementCode} onChange={e => setForm({ ...form, settlementCode: e.target.value })}><option value="1000">Bank</option><option value="1030">Cash</option><option value="2110">Accounts Payable</option></select></label><label className="text-sm">Warehouse<input className={input} value={form.warehouseLocation} onChange={e => setForm({ ...form, warehouseLocation: e.target.value })} /></label></>}
        {form.action === "production_cost" && <><label className="text-sm">Cost category<select className={input} value={form.conversionCostCategory} onChange={e => setForm({ ...form, conversionCostCategory: e.target.value as typeof form.conversionCostCategory })}><option value="direct_labor">Approved Direct Labor</option><option value="factory_overhead">Factory Overhead</option><option value="outside_processing">Outside Processing</option></select></label><label className="text-sm">Amount<input required type="number" min="0.01" step="0.01" className={input} value={form.totalValue} onChange={e => setForm({ ...form, totalValue: e.target.value })} /></label><label className="text-sm">Paid From / Credit<select className={input} value={form.settlementCode} onChange={e => setForm({ ...form, settlementCode: e.target.value })}><option value="1000">Bank</option><option value="1030">Cash</option><option value="2110">Accounts Payable</option></select></label></>}
        {form.action === "completed" && <><label className="text-sm">Product type<select required className={input} value={form.packVariant} onChange={e => { const packVariant = e.target.value as typeof form.packVariant; setForm({ ...form, packVariant, unitCost: packVariant === "MAX" ? "13000" : "12000" }); }}><option value="STANDARD">Standard — 3 pads</option><option value="MAX">Maxi — 3 pads</option></select></label><label className="text-sm">Finished packs<input readOnly className={`${input} bg-gray-50`} value={form.completedQuantity} /><span className="mt-1 block text-xs text-gray-500">Automatically taken from STG-10. Total pads: {((Number(form.completedQuantity) || 0) * 3).toLocaleString()}.</span></label><label className="text-sm">Inventory value per pack (UGX)<input required type="number" min="0.01" step="0.01" className={input} value={form.unitCost} onChange={e => setForm({ ...form, unitCost: e.target.value })} /><span className="mt-1 block text-xs text-gray-500">Suggested Standard: UGX 12,000; Maxi: UGX 13,000. The total cannot exceed available production WIP.</span></label><label className="text-sm">Total finished-goods value<input readOnly className={`${input} bg-gray-50 font-semibold`} value={(Number(form.completedQuantity) || 0) * (Number(form.unitCost) || 0)} /></label></>}
        {form.action === "waste" && <>
          <label className="text-sm">Where did the loss occur?<select className={input} value={form.wasteArea} onChange={e => setForm({ ...form, wasteArea: e.target.value as typeof form.wasteArea, finishedGood: e.target.value === "finished" ? finishedRows.find(([, row]) => row.quantity > 0 && row.value > 0)?.[0] ?? "" : form.finishedGood })}><option value="materials">Materials in store</option><option value="production">Work in production</option><option value="finished">Finished goods</option></select></label>
          {form.wasteArea === "materials" && <><label className="text-sm">Material<select className={input} value={form.material} onChange={e => setForm({ ...form, material: e.target.value })}>{MATERIAL_CATALOG.map(item => <option key={item.code} value={item.code}>{item.name} ({unitLabel(item.stockUnit)})</option>)}</select></label><label className="text-sm">Quantity lost ({unitLabel(material.stockUnit)})<input required type="number" min="0.0001" step="0.0001" className={input} value={form.stockQuantity} onChange={e => setForm({ ...form, stockQuantity: e.target.value })} /></label></>}
          {form.wasteArea === "finished" && <><label className="text-sm">Finished product<select required className={input} value={form.finishedGood} onChange={e => setForm({ ...form, finishedGood: e.target.value })}><option value="">Select valued product...</option>{finishedRows.filter(([, row]) => row.quantity > 0 && row.value > 0).map(([name, row]) => <option key={name} value={name}>{name} - {row.quantity.toLocaleString()} pads</option>)}</select></label><label className="text-sm">Pads lost<input required type="number" min="1" step="1" className={input} value={form.completedQuantity} onChange={e => setForm({ ...form, completedQuantity: e.target.value })} /></label></>}
          <label className="text-sm">Loss value {form.wasteArea !== "production" ? "(calculated)" : ""}<input required={form.wasteArea === "production"} readOnly={form.wasteArea !== "production"} type="number" min="0.01" step="0.01" className={input} value={form.wasteArea === "production" ? form.totalValue : String(form.wasteArea === "finished" ? (Number(form.completedQuantity) || 0) * finishedLossUnitCost || "" : stockQuantity * averageUnitCost || "")} onChange={e => setForm({ ...form, totalValue: e.target.value })} /></label>
          <label className="text-sm md:col-span-2">Reason<input required className={input} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></label>
        </>}
        {form.action === "supplier_payment" && <><label className="text-sm">Credit obligation<select required className={input} value={form.payableSourceId} onChange={e => setForm({ ...form, payableSourceId: e.target.value })}><option value="">Select purchase or production cost...</option>{payableSources.sources.filter(source => source.remaining - payableSources.unassignedPayments > 0).map(source => <option key={source.entry.id} value={source.entry.id}>{source.entry.date} - {source.entry.supplierName || source.entry.description} - {money(source.remaining - payableSources.unassignedPayments)}</option>)}</select></label><label className="text-sm">Supplier<input required className={input} value={form.supplierName} onChange={e => setForm({ ...form, supplierName: e.target.value })} /></label><label className="text-sm">Amount<input required type="number" min="0.01" step="0.01" className={input} value={form.totalValue} onChange={e => setForm({ ...form, totalValue: e.target.value })} /><span className="mt-1 block text-xs text-gray-500">Available inventory payable: {money(payable)}</span></label><label className="text-sm">Payment source<select className={input} value={form.settlementCode} onChange={e => setForm({ ...form, settlementCode: e.target.value })}><option value="1000">Bank</option><option value="1030">Cash</option></select></label></>}
        {["receive", "supplier_payment", "production_cost"].includes(form.action) && form.settlementCode === "1000" && <BankSelector value={form.bankAccountId} onChange={bankAccountId => setForm({ ...form, bankAccountId })} />}
        <><label className="text-sm">Reference<input className={input} value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} placeholder="Invoice, requisition, or internal reference" /></label><label className="text-sm md:col-span-2">Notes<input className={input} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></label></>
      </div>
      {form.action === "receive" && <div className="grid gap-3 rounded-xl bg-gray-50 p-4 text-sm sm:grid-cols-3"><div><span className="block text-gray-500">Purchase cost</span><strong>{money(purchaseCost)}</strong></div><div><span className="block text-gray-500">Total landed value</span><strong>{money(landedCost)}</strong></div><div><span className="block text-gray-500">Landed cost per {material.stockUnit}</span><strong>{money(stockQuantity > 0 ? landedCost / stockQuantity : 0)}</strong></div></div>}
      <StatementImpact action={form.action} wasteArea={form.wasteArea} settlementCode={form.settlementCode} materialAccountCode={material.accountCode} payableSource={payableSources.sources.find(source => source.entry.id === form.payableSourceId)?.entry} amount={statementPreviewAmount} />
      <button disabled={saving} className="rounded-lg bg-gray-900 px-5 py-2.5 font-semibold text-white disabled:opacity-50">{saving ? "Saving..." : ACTIONS.find(item => item.id === form.action)?.label}</button>
    </form>}

    {tab === "overview" && <div className="space-y-5"><div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{[
      ["Raw & Packaging Materials", position.rawValue], ["Work in Progress", position.wipValue], ["Finished Goods", position.finishedValue], ["Supplier Payable", payable],
    ].map(([label, value]) => <div key={String(label)} className="rounded-2xl border bg-white p-5"><span className="text-sm text-gray-500">{label}</span><strong className="mt-2 block text-xl">{money(Number(value))}</strong></div>)}</div><div className="grid gap-4 lg:grid-cols-2"><section className="rounded-2xl border bg-white p-5"><h2 className="font-semibold">Current Finished-Pack Batch</h2>{activeBatch ? <div className="mt-3 rounded-lg bg-gray-50 p-3 text-sm"><div className="flex justify-between"><span>{activeBatch.batchNumber}</span><strong>{activeBatch.packsProduced.toLocaleString()} / {activeBatch.maxPacks.toLocaleString()} packs</strong></div><p className="mt-2 text-xs text-gray-500">Batch progress comes only from STG-10. Inventory activities do not change it.</p></div> : <p className="mt-3 text-sm text-gray-500">No active finished-pack batch.</p>}</section><section className="rounded-2xl border bg-white p-5"><h2 className="font-semibold">Quick Actions</h2><div className="mt-3 grid gap-2 sm:grid-cols-2">{ACTIONS.slice(0, 6).map(action => <button key={action.id} onClick={() => openAction(action.id)} className="rounded-lg border p-3 text-left text-sm hover:border-blue-400 hover:bg-blue-50">{action.label}</button>)}</div></section></div></div>}
    {tab === "materials" && <DataTable headers={["Material", "Category", "Purchase / Stock Unit", "Available", "Average Cost", "Value", "Status"]} rows={MATERIAL_CATALOG.map(item => { const row = position.rawByMaterial[item.code] ?? { metres: 0, value: 0 }; return [item.name, item.category, `${item.purchaseUnit} / ${item.stockUnit}`, `${row.metres.toLocaleString()} ${unitLabel(item.stockUnit, row.metres)}`, money(row.metres ? row.value / row.metres : 0), money(row.value), row.metres <= item.reorderLevel ? "Low stock" : "In stock"]; })} />}
    {tab === "production" && <div className="space-y-4"><div className="rounded-2xl border bg-white p-5"><span className="text-sm text-gray-500">Current production WIP</span><strong className="mt-2 block text-xl">{money(position.wipValue)}</strong><p className="mt-1 text-sm text-gray-500">Materials issued, returned materials, production costs, finished-product transfers, and production losses all update this single production balance.</p></div><HistoryTable entries={inventory.data.filter(entry => ["raw_to_wip", "raw_from_wip", "wip_conversion_cost", "wip_to_finished", "wip_wastage"].includes(entry.type))} /></div>}
    {tab === "completed" && <HistoryTable entries={inventory.data.filter(entry => entry.type === "wip_to_finished")} />}
    {tab === "finished" && <DataTable headers={["Pad / Product", "Available Units", "Average Unit Cost", "Inventory Value"]} rows={finishedRows.map(([name, row]) => [name, row.quantity.toLocaleString(), money(row.quantity ? row.value / row.quantity : 0), money(row.value)])} />}
    {tab === "adjustments" && <HistoryTable entries={inventory.data.filter(entry => ["raw_material_loss", "wip_wastage", "finished_goods_loss"].includes(entry.type))} />}
    {tab === "history" && <HistoryTable entries={inventory.data} />}
  </main></RouteGuard>;
}

function DataTable({ headers, rows }: { headers: string[]; rows: (string | number)[][] }) {
  return <div className="overflow-hidden rounded-2xl border bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[820px] text-sm"><thead className="bg-gray-50"><tr>{headers.map(header => <th key={header} className="p-3 text-left font-medium text-gray-600">{header}</th>)}</tr></thead><tbody>{rows.length ? rows.map((row, index) => <tr key={index} className="border-t">{row.map((cell, cellIndex) => <td key={cellIndex} className="p-3">{cell}</td>)}</tr>) : <tr><td colSpan={headers.length} className="p-10 text-center text-gray-500">No records yet.</td></tr>}</tbody></table></div></div>;
}

function HistoryTable({ entries }: { entries: InventoryTransaction[] }) {
  return <DataTable headers={["Date", "Activity", "Material / Product", "Finished Batch", "Quantity", "Value", "Reference"]} rows={[...entries].sort((a, b) => b.date.localeCompare(a.date)).map(entry => [entry.date, inventoryTypeLabel(entry.type), entry.material || entry.finishedGood || "—", entry.type === "wip_to_finished" ? entry.batchRef || "—" : "—", entry.finishedPacks ? `${entry.finishedPacks.toLocaleString()} packs (${Number(entry.quantity || 0).toLocaleString()} pads)` : `${Number(entry.stockQuantity || entry.metres || entry.quantity || 0).toLocaleString()} ${entry.stockUnit ?? (entry.quantity ? "units" : "")}`, money(entry.amount), entry.reference || "—"])} />;
}

type ImpactPosting = { code: string; name: string; side: "Debit" | "Credit" };
type StatementEffect = { name: string; change: "Increases" | "Decreases"; note?: string };

function StatementEffectList({ effects, emptyText = "No element affected." }: { effects: StatementEffect[]; emptyText?: string }) {
  return effects.length
    ? <ul className="mt-2 space-y-2">{effects.map(effect => <li key={`${effect.name}-${effect.change}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2"><span className="font-medium text-gray-900">{effect.name}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${effect.change === "Increases" ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-800"}`}>{effect.change}{effect.note ? ` - ${effect.note}` : ""}</span></li>)}</ul>
    : <p className="mt-2 text-gray-600">{emptyText}</p>;
}
const IMPACT_ACCOUNTS: Record<string, string> = {
  "1000": "Cash in Bank - Operating Bank", "1030": "Petty Cash", "1240": "Inventory - Raw Materials",
  "1250": "Inventory - Work in Progress", "1260": "Inventory - Finished Goods", "1270": "Inventory - Packaging Material",
  "2110": "Accounts Payable - Suppliers", "5070": "Inventory Adjustment",
};

function LegacyStatementImpact({ action, wasteArea, settlementCode, materialAccountCode, amount }: { action: Action; wasteArea: "materials" | "production"; settlementCode: string; materialAccountCode: "1240" | "1270"; amount: number }) {
  const paymentCode = settlementCode === "2110" ? "2110" : settlementCode === "1030" ? "1030" : "1000";
  const materialCode = materialAccountCode;
  let postings: ImpactPosting[] = [];
  let incomeStatement = "No Income Statement line is affected by this inventory movement.";
  let cashFlow = "No Cash Flow Statement line is affected because no cash moves.";

  if (action === "receive") {
    postings = [{ code: materialCode, name: IMPACT_ACCOUNTS[materialCode], side: "Debit" }, { code: paymentCode, name: IMPACT_ACCOUNTS[paymentCode], side: "Credit" }];
    cashFlow = paymentCode === "2110" ? "No Cash Flow Statement line is affected until the supplier is paid." : "A. Cash Flows from Operating Activities - Cash Paid → Purchases of Raw Materials increases (cash outflow).";
  } else if (action === "issue") {
    postings = [{ code: "1250", name: IMPACT_ACCOUNTS["1250"], side: "Debit" }, { code: materialCode, name: IMPACT_ACCOUNTS[materialCode], side: "Credit" }];
  } else if (action === "return") {
    postings = [{ code: materialCode, name: IMPACT_ACCOUNTS[materialCode], side: "Debit" }, { code: "1250", name: IMPACT_ACCOUNTS["1250"], side: "Credit" }];
  } else if (action === "production_cost") {
    postings = [{ code: "1250", name: IMPACT_ACCOUNTS["1250"], side: "Debit" }, { code: paymentCode, name: IMPACT_ACCOUNTS[paymentCode], side: "Credit" }];
    incomeStatement = "No Income Statement line is affected immediately; the amount remains capitalised in Inventory - Work in Progress.";
    cashFlow = paymentCode === "2110" ? "No Cash Flow Statement line is affected until payment." : "A. Cash Flows from Operating Activities - Cash Paid → Other production costs increases (cash outflow).";
  } else if (action === "completed") {
    postings = [{ code: "1260", name: IMPACT_ACCOUNTS["1260"], side: "Debit" }, { code: "1250", name: IMPACT_ACCOUNTS["1250"], side: "Credit" }];
    incomeStatement = "No Income Statement line is affected. Revenue, Inventory Cost Recognised, Gross profit and Net income remain unchanged until sale.";
  } else if (action === "waste") {
    const inventoryCode = wasteArea === "production" ? "1250" : materialCode;
    postings = [{ code: "5070", name: IMPACT_ACCOUNTS["5070"], side: "Debit" }, { code: inventoryCode, name: IMPACT_ACCOUNTS[inventoryCode], side: "Credit" }];
    incomeStatement = "Cost of Production → Inventory Cost Recognised increases; Gross profit and Net income decrease.";
  } else {
    postings = [{ code: "2110", name: IMPACT_ACCOUNTS["2110"], side: "Debit" }, { code: paymentCode, name: IMPACT_ACCOUNTS[paymentCode], side: "Credit" }];
    cashFlow = "A. Cash Flows from Operating Activities - Cash Paid → Purchases of Raw Materials increases (cash outflow).";
  }

  const balanceSheetPostings = postings.filter(posting => posting.code !== "5070");
  const balanceSheet = balanceSheetPostings.map(posting => `${posting.name} (${posting.code}) ${posting.side === "Debit" ? posting.code === "2110" ? "decreases" : "increases" : posting.code === "2110" ? "increases" : "decreases"}`).join("; ");
  return <section className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 text-sm text-gray-800" aria-label="Accounts affected" aria-live="polite">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-blue-950">Accounts Affected</h3><span className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800">Balanced entry</span></div>
    <div className="mt-3 space-y-2">{postings.map((posting, index) => <div key={`${posting.code}-${index}`} className="rounded-lg border border-blue-100 bg-white px-3 py-2"><span className="font-medium">Account {index + 1}: {posting.name} ({posting.code})</span><span className="ml-2 font-semibold">- {posting.side} {money(amount)}</span></div>)}</div>
    <div className="mt-3 grid gap-3 lg:grid-cols-3"><p><strong>Income Statement (Profit & Loss):</strong> {incomeStatement}</p><p><strong>Balance Sheet:</strong> {balanceSheet}.</p><p><strong>Cash Flow Statement:</strong> {cashFlow}</p></div>
    <p className="mt-3 text-xs text-gray-600">Total debits: {money(amount)} · Total credits: {money(amount)}</p>
  </section>;
}

void LegacyStatementImpact;

function StatementImpact({ action, wasteArea, settlementCode, materialAccountCode, payableSource, amount }: { action: Action; wasteArea: "materials" | "production" | "finished"; settlementCode: string; materialAccountCode: "1240" | "1270"; payableSource?: InventoryTransaction; amount: number }) {
  const paymentCode = settlementCode === "2110" ? "2110" : settlementCode === "1030" ? "1030" : "1000";
  const materialCode = materialAccountCode;
  let postings: ImpactPosting[] = [];
  let balanceSheetEffects: StatementEffect[] = [];
  let incomeStatementEffects: StatementEffect[] = [];
  let cashFlowEffects: StatementEffect[] = [];
  let cashFlowNote = "No element affected.";

  if (action === "receive") {
    postings = [{ code: materialCode, name: IMPACT_ACCOUNTS[materialCode], side: "Debit" }, { code: paymentCode, name: IMPACT_ACCOUNTS[paymentCode], side: "Credit" }];
    balanceSheetEffects = [{ name: IMPACT_ACCOUNTS[materialCode], change: "Increases" }, { name: IMPACT_ACCOUNTS[paymentCode], change: paymentCode === "2110" ? "Increases" : "Decreases" }];
    if (paymentCode === "2110") cashFlowNote = "No element affected until the supplier is paid.";
    else cashFlowEffects = [{ name: materialCode === "1270" ? "Packaging Materials" : "Purchases of Raw Materials", change: "Increases", note: "Cash outflow" }];
  } else if (action === "issue") {
    postings = [{ code: "1250", name: IMPACT_ACCOUNTS["1250"], side: "Debit" }, { code: materialCode, name: IMPACT_ACCOUNTS[materialCode], side: "Credit" }];
    balanceSheetEffects = [{ name: IMPACT_ACCOUNTS["1250"], change: "Increases" }, { name: IMPACT_ACCOUNTS[materialCode], change: "Decreases" }];
  } else if (action === "return") {
    postings = [{ code: materialCode, name: IMPACT_ACCOUNTS[materialCode], side: "Debit" }, { code: "1250", name: IMPACT_ACCOUNTS["1250"], side: "Credit" }];
    balanceSheetEffects = [{ name: IMPACT_ACCOUNTS[materialCode], change: "Increases" }, { name: IMPACT_ACCOUNTS["1250"], change: "Decreases" }];
  } else if (action === "production_cost") {
    postings = [{ code: "1250", name: IMPACT_ACCOUNTS["1250"], side: "Debit" }, { code: paymentCode, name: IMPACT_ACCOUNTS[paymentCode], side: "Credit" }];
    balanceSheetEffects = [{ name: IMPACT_ACCOUNTS["1250"], change: "Increases" }, { name: IMPACT_ACCOUNTS[paymentCode], change: paymentCode === "2110" ? "Increases" : "Decreases" }];
    if (paymentCode === "2110") cashFlowNote = "No element affected until the supplier is paid.";
    else cashFlowEffects = [{ name: "Other production costs", change: "Increases", note: "Cash outflow" }];
  } else if (action === "completed") {
    postings = [{ code: "1260", name: IMPACT_ACCOUNTS["1260"], side: "Debit" }, { code: "1250", name: IMPACT_ACCOUNTS["1250"], side: "Credit" }];
    balanceSheetEffects = [{ name: IMPACT_ACCOUNTS["1260"], change: "Increases" }, { name: IMPACT_ACCOUNTS["1250"], change: "Decreases" }];
  } else if (action === "waste") {
    const inventoryCode = wasteArea === "production" ? "1250" : wasteArea === "finished" ? "1260" : materialCode;
    postings = [{ code: "5070", name: IMPACT_ACCOUNTS["5070"], side: "Debit" }, { code: inventoryCode, name: IMPACT_ACCOUNTS[inventoryCode], side: "Credit" }];
    balanceSheetEffects = [{ name: IMPACT_ACCOUNTS[inventoryCode], change: "Decreases" }];
    incomeStatementEffects = [
      { name: "Inventory Cost Recognised", change: "Increases" },
      { name: "Total Cost of Production", change: "Increases" },
      { name: "Gross profit", change: "Decreases" },
      { name: "Income Before Taxes", change: "Decreases" },
      { name: "Net income", change: "Decreases" },
    ];
  } else {
    postings = [{ code: "2110", name: IMPACT_ACCOUNTS["2110"], side: "Debit" }, { code: paymentCode, name: IMPACT_ACCOUNTS[paymentCode], side: "Credit" }];
    balanceSheetEffects = [{ name: IMPACT_ACCOUNTS["2110"], change: "Decreases" }, { name: IMPACT_ACCOUNTS[paymentCode], change: "Decreases" }];
    const cashFlowName = payableSource?.type === "wip_conversion_cost" ? "Other production costs"
      : payableSource?.materialAccountCode === "1270" ? "Packaging Materials" : "Purchases of Raw Materials";
    cashFlowEffects = [{ name: cashFlowName, change: "Increases", note: "Cash outflow" }];
  }

  return <section className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 text-sm text-gray-800" aria-label="Accounts affected" aria-live="polite">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-blue-950">Accounts Affected</h3><span className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800">Balanced entry</span></div>
    <div className="mt-3 space-y-2">{postings.map((posting, index) => <div key={`${posting.code}-${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-100 bg-white px-3 py-2"><span className="font-medium">{posting.name} ({posting.code})</span><span className="font-semibold">{posting.side} {money(amount)}</span></div>)}</div>
    <div className="mt-4 grid gap-3 lg:grid-cols-3">
      <div className="rounded-xl border border-blue-100 bg-blue-50 p-3"><h4 className="font-semibold text-blue-950">Balance Sheet</h4><StatementEffectList effects={balanceSheetEffects} /></div>
      <div className="rounded-xl border border-blue-100 bg-blue-50 p-3"><h4 className="font-semibold text-blue-950">Income Statement (Profit &amp; Loss)</h4><StatementEffectList effects={incomeStatementEffects} /></div>
      <div className="rounded-xl border border-blue-100 bg-blue-50 p-3"><h4 className="font-semibold text-blue-950">Cash Flow Statement</h4>{cashFlowEffects.length > 0 && <p className="mt-1 text-xs text-gray-600">A. Cash Flows from Operating Activities - Cash Paid</p>}<StatementEffectList effects={cashFlowEffects} emptyText={cashFlowNote} /></div>
    </div>
    <p className="mt-3 text-xs text-gray-600">Total debits: {money(amount)} · Total credits: {money(amount)}</p>
  </section>;
}
