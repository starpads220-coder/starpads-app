/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const React = require("react");
const { renderToBuffer } = require("@react-pdf/renderer");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  const resolved = request.startsWith("@/") ? path.join(__dirname, "..", "src", request.slice(2)) : request;
  return originalResolve.call(this, resolved, parent, ...rest);
};
const transpile = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } });
  module._compile(output.outputText, filename);
};
require.extensions[".ts"] = transpile;
require.extensions[".tsx"] = transpile;

const { buildInventoryReport } = require("../src/lib/inventory-report.ts");
const { buildWipReport } = require("../src/lib/storage-report.ts");
const { calculateWip } = require("../src/lib/wip.ts");

const inventory = [
  { id: "opening", date: "2026-11-30", type: "raw_material_opening", material: "PUL", stockQuantity: 10, amount: 100 },
  { id: "issue", date: "2026-12-01", type: "raw_to_wip", material: "PUL", stockQuantity: 4, amount: 40 },
  { id: "cost", date: "2026-12-02", type: "wip_conversion_cost", amount: 20, settlementCode: "2110" },
  { id: "finished", date: "2026-12-03", type: "wip_to_finished", finishedGood: "Standard Pad", quantity: 3, amount: 30 },
  { id: "payment", date: "2026-12-04", type: "inventory_supplier_payment", amount: 5, payableSourceId: "cost" },
  { id: "future", date: "2027-01-01", type: "raw_material_loss", material: "PUL", stockQuantity: 2, amount: 20 },
].map(entry => ({ ...entry, description: entry.type }));
const report = buildInventoryReport(inventory, "2026-12-01", "2026-12-31");
assert.equal(report.opening.rawValue, 100);
assert.equal(report.closing.rawValue, 60);
assert.equal(report.closing.wipValue, 30);
assert.equal(report.closing.finishedValue, 30);
assert.equal(report.openingPayable, 0);
assert.equal(report.closingPayable, 15);
assert.equal(report.materials.find(item => item.name === "PUL").closingQuantity, 6);
assert.equal(report.finishedGoods[0].closingQuantity, 3);
assert.equal(report.periodEntries.length, 4);
assert.throws(() => buildInventoryReport(inventory, "2026-12-31", "2026-12-01"), /valid start/);

const production = [
  { id: "cut", date: "2026-11-30", wipVersion: 3, stageId: "STG-01", materialType: "PUL", actualPieces: 6 },
  { id: "packA", date: "2026-12-02", wipVersion: 3, stageId: "STG-10", batchRef: "A", actualPieces: 1 },
  { id: "packB", date: "2026-12-03", wipVersion: 3, stageId: "STG-10", batchRef: "B", actualPieces: 1 },
  { id: "legacy", date: "2026-12-04", stageId: "STG-01", materialType: "PUL", actualPieces: 99 },
];
const wip = buildWipReport(production, "2026-12-01", "2026-12-31", "A");
assert.equal(wip.rows.find(row => row.key === "pulCut").opening, 6);
assert.equal(wip.rows.find(row => row.key === "folded").used, 6);
assert.equal(wip.rows.find(row => row.key === "finishedPacks").added, 1);
assert.equal(wip.legacy, 1);
for (const row of wip.rows) assert.equal(row.closing, calculateWip(production, "A", "2026-12-31")[row.key]);
const { InventoryPDF } = require("../src/components/reports/InventoryPDF.tsx");
const { WipPDF } = require("../src/components/reports/WipPDF.tsx");
Promise.all([
  renderToBuffer(React.createElement(InventoryPDF, { report })),
  renderToBuffer(React.createElement(WipPDF, { report: wip, entries: production.slice(1, 3),
    period: "2026-12-01 to 2026-12-31", batchName: "Batch A", batchNames: { A: "Batch A", B: "Batch B" },
    employeeNames: {} })),
]).then(buffers => {
  buffers.forEach(buffer => assert.equal(buffer.subarray(0, 4).toString(), "%PDF"));
  console.log("Inventory and WIP period reports render valid PDFs.");
}).catch(error => { console.error(error); process.exitCode = 1; });
