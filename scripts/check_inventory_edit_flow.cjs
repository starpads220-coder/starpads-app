/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  const resolved = request.startsWith("@/") ? path.join(__dirname, "..", "src", request.slice(2)) : request;
  return resolveFilename.call(this, resolved, parent, ...rest);
};
require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  module._compile(output.outputText, filename);
};

const { inventoryHistoryIssue, inventoryPositions, validateInventoryTransaction } = require("../src/lib/inventory-accounting.ts");
const purchase = {
  id: "purchase", date: "2026-12-01", type: "raw_material_purchase", description: "Received PUL",
  material: "PUL", stockQuantity: 10, unitCost: 10, amount: 100, settlementCode: "2110",
};
const issue = {
  id: "issue", date: "2026-12-02", type: "raw_to_wip", description: "Issued PUL",
  material: "PUL", stockQuantity: 6, unitCost: 10, amount: 60,
};
assert.equal(inventoryHistoryIssue([purchase, issue]), "");
assert.match(inventoryHistoryIssue([issue]), /negative/);
assert.match(inventoryHistoryIssue([{ ...purchase, stockQuantity: 5, amount: 50 }, issue]), /negative/);
const edited = validateInventoryTransaction({ ...purchase, stockQuantity: 8, amount: 80 }, [purchase, issue], purchase.id);
assert.equal(inventoryHistoryIssue([edited, issue]), "");
assert.equal(inventoryPositions([edited, issue]).rawByMaterial.PUL.metres, 2);

const payable = { id: "pay", date: "2026-12-03", type: "inventory_supplier_payment", description: "Paid supplier",
  amount: 30, settlementCode: "1000", payableSourceId: purchase.id };
assert.match(inventoryHistoryIssue([issue, payable]), /negative/);
assert.equal(inventoryHistoryIssue([purchase, issue, payable]), "");
console.log("Inventory edit and deletion balance checks passed.");
