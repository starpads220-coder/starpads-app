import { PACK_SIZES, type Batch, type PackSize, type ProductionEntry, type StockIn, type StockOut } from "@/types";
import { addCalendarDays } from "@/lib/account-period";
import { isStageId } from "@/lib/production-stages";
import { WIP_KEYS, WIP_LABELS, WIP_VERSION, wipDelta } from "@/lib/wip";

const packLabels: Record<PackSize, string> = {
  ONE_PACK: "Single pack",
  HALF_DOZEN: "Half dozen",
  DOZEN: "Dozen",
  CARTON: "Carton",
};

type Movement = Pick<StockIn | StockOut, "date" | "packSize" | "quantity">;
type Activity = { date: string; type: "in" | "out"; label: string; value: number };

export function buildStorageReport(
  start: string, end: string, stockIns: Movement[], stockOuts: Movement[], batch: Batch | null,
) {
  if (!start || !end || start > end) throw new Error("Choose a valid start and end date for the report.");
  const quantities: Record<PackSize, number> = { ONE_PACK: 0, HALF_DOZEN: 0, DOZEN: 0, CARTON: 0 };
  const activities: Activity[] = [];
  const weekStart = addCalendarDays(end, -6);
  let dispatchedInWeek = 0;
  let stockInTotal = 0;
  let stockOutTotal = 0;
  let openingPads = 0;

  function record(movement: Movement, type: Activity["type"]) {
    const { date, packSize } = movement;
    if (date > end) return;
    const quantity = Number(movement.quantity);
    if (!date || !Number.isFinite(quantity) || !Object.hasOwn(PACK_SIZES, packSize)) {
      throw new Error(`Check the date, quantity and pack size of the stock-${type} record dated ${date || "unknown"}.`);
    }
    const pads = quantity * PACK_SIZES[packSize];
    const sign = type === "in" ? 1 : -1;
    quantities[packSize] += sign * quantity;
    if (type === "out" && date >= weekStart) dispatchedInWeek += pads;
    if (date < start) {
      openingPads += sign * pads;
      return;
    }
    if (type === "in") stockInTotal += pads;
    else stockOutTotal += pads;
    activities.push({ date, type, label: packLabels[packSize], value: pads });
  }

  stockIns.forEach(item => record(item, "in"));
  stockOuts.forEach(item => record(item, "out"));
  const totalPads = openingPads + stockInTotal - stockOutTotal;
  const stockBySize = (Object.keys(quantities) as PackSize[]).map(size => ({
    packSize: packLabels[size], quantity: quantities[size], pads: quantities[size] * PACK_SIZES[size],
  }));
  return {
    period: start === end ? start : `${start} to ${end}`,
    openingPads, stockInTotal, stockOutTotal, totalPads, stockBySize,
    activeBatch: batch?.batchNumber ?? "None",
    batchCompletionPct: batch && batch.maxPacks > 0 ? Math.min(100, Math.round(100 * batch.packsProduced / batch.maxPacks)) : 0,
    daysOfStock: dispatchedInWeek > 0 && totalPads >= 0 ? Math.round(7 * totalPads / dispatchedInWeek) : "N/A",
    recentActivity: activities.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10),
  };
}

// All pre-packaging stages share one pool. Every batch must consume from that pool.
export function buildWipReport(entries: ProductionEntry[], start: string, end: string, finishedBatchId?: string) {
  const rows = WIP_KEYS.map(key => ({ key, label: WIP_LABELS[key], opening: 0, added: 0, used: 0, closing: 0 }));
  let legacy = 0;
  let invalid = 0;
  const includedIds: string[] = [];
  for (const entry of entries) {
    if (entry.date > end) continue;
    if (entry.wipVersion !== WIP_VERSION) {
      legacy++;
      continue;
    }
    if (!entry.date || !isStageId(entry.stageId) || !Number.isFinite(Number(entry.actualPieces))) {
      invalid++;
      continue;
    }
    let delta;
    try {
      delta = wipDelta(entry);
    } catch {
      invalid++;
      continue;
    }
    if (entry.date >= start) includedIds.push(entry.id);
    for (const row of rows) {
      if (row.key === "finishedPacks" && finishedBatchId && entry.batchRef !== finishedBatchId) continue;
      const amount = delta[row.key];
      if (entry.date < start) row.opening += amount;
      else if (amount > 0) row.added += amount;
      else row.used -= amount;
      row.closing += amount;
    }
  }
  return { rows, legacy, invalid, includedIds };
}
