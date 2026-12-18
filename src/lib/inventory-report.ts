import { inventoryPayableSources, inventoryPositions, inventoryTypeLabel, type InventoryTransaction } from "@/lib/inventory-accounting";
import { MATERIAL_CATALOG } from "@/lib/material-catalog";

export function buildInventoryReport(entries: InventoryTransaction[], start: string, end: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) {
    throw new Error("Choose a valid start and end date for the inventory report.");
  }
  const before = entries.filter(entry => entry.date < start);
  const throughEnd = entries.filter(entry => entry.date <= end);
  const periodEntries = throughEnd.filter(entry => entry.date >= start).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const opening = inventoryPositions(before);
  const closing = inventoryPositions(throughEnd);
  const openingPayable = inventoryPayableSources(before).total;
  const closingPayable = inventoryPayableSources(throughEnd).total;
  const knownMaterials = new Set(MATERIAL_CATALOG.map(item => item.code));
  const historicalMaterials = [...new Set(throughEnd.map(entry => entry.material).filter((code): code is string => !!code && !knownMaterials.has(code)))];
  const definitions = [...MATERIAL_CATALOG, ...historicalMaterials.map(code => ({
    code, name: code, stockUnit: throughEnd.find(entry => entry.material === code)?.stockUnit ?? "unit",
  }))];
  const materials = definitions.map(material => {
    const movements = periodEntries.filter(entry => entry.material === material.code);
    const quantity = (type: InventoryTransaction["type"]) => movements.filter(entry => entry.type === type)
      .reduce((sum, entry) => sum + Number(entry.stockQuantity ?? entry.metres ?? 0), 0);
    return {
      name: material.name, unit: material.stockUnit,
      openingQuantity: opening.rawByMaterial[material.code]?.metres ?? 0,
      received: quantity("raw_material_purchase") + quantity("raw_material_opening"),
      issued: quantity("raw_to_wip"), returned: quantity("raw_from_wip"),
      loss: quantity("raw_material_loss"),
      closingQuantity: closing.rawByMaterial[material.code]?.metres ?? 0,
      openingValue: opening.rawByMaterial[material.code]?.value ?? 0,
      closingValue: closing.rawByMaterial[material.code]?.value ?? 0,
    };
  });
  const productNames = new Set([...Object.keys(opening.finishedByProduct), ...Object.keys(closing.finishedByProduct),
    ...periodEntries.map(entry => entry.finishedGood?.trim()).filter((name): name is string => !!name)]);
  const finishedGoods = [...productNames].sort().map(name => {
    const movements = periodEntries.filter(entry => entry.finishedGood?.trim() === name);
    const quantity = (types: InventoryTransaction["type"][]) => movements.filter(entry => types.includes(entry.type))
      .reduce((sum, entry) => sum + Number(entry.quantity ?? 0), 0);
    return {
      name, openingQuantity: opening.finishedByProduct[name]?.quantity ?? 0,
      added: quantity(["wip_to_finished", "finished_goods_opening"]),
      sold: quantity(["finished_goods_sale"]), loss: quantity(["finished_goods_loss"]),
      closingQuantity: closing.finishedByProduct[name]?.quantity ?? 0,
      openingValue: opening.finishedByProduct[name]?.value ?? 0,
      closingValue: closing.finishedByProduct[name]?.value ?? 0,
    };
  }).filter(row => row.openingQuantity || row.added || row.sold || row.loss || row.closingQuantity || row.openingValue || row.closingValue);
  const activities = new Map<string, { label: string; count: number; amount: number }>();
  periodEntries.forEach(entry => {
    const row = activities.get(entry.type) ?? { label: inventoryTypeLabel(entry.type), count: 0, amount: 0 };
    row.count++;
    row.amount += Number(entry.amount) || 0;
    activities.set(entry.type, row);
  });
  return {
    period: start === end ? start : `${start} to ${end}`,
    opening, closing, openingPayable, closingPayable,
    materials, finishedGoods, activities: [...activities.values()], periodEntries,
  };
}
