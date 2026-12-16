/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const fs = require("node:fs");
const ts = require("typescript");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  const resolved = request.startsWith("@/") ? path.join(__dirname, "..", "src", request.slice(2)) : request;
  return originalResolve.call(this, resolved, parent, ...rest);
};
require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  module._compile(output.outputText, filename);
};

const { buildAccounts } = require("../src/lib/accounts.ts");
const { validateTransfer } = require("../src/lib/banking.ts");
const { inventoryPosting } = require("../src/lib/inventory-accounting.ts");
const balance = (...args) => buildAccounts(...args);
const baseline = balance(
  [{ id: "legacy", date: "2026-12-01", totalAmount: 200, accounting: { accountCode: "4080", accountGroup: "Income", accountName: "Sale of Pads", settlementCode: "1000" } }],
  [], [], "", "2026-12-16",
);
assert.equal(baseline.bankBalances.baroda, 200);
assert.equal(baseline.rows.find(row => row.code === "1000").balance, 200);

const sale = { id: "new-sale", date: "2026-12-03", totalAmount: 100, bankAccountId: "newbank", accounting: { accountCode: "4080", accountGroup: "Income", accountName: "Sale of Pads", settlementCode: "1000" } };
const expense = { id: "expense", date: "2026-12-04", amountUgx: 20, bankAccountId: "newbank", accounting: { accountCode: "6100", accountGroup: "Expenses", accountName: "Utilities", settlementCode: "1000" } };
const internal = { id: "internal", date: "2026-12-05", debitCode: "1000", creditCode: "1000", fromBankAccountId: "baroda", toBankAccountId: "newbank", amount: 50 };
const external = { id: "external", date: "2026-12-06", debitCode: "1000", creditCode: "3000", bankAccountId: "newbank", amount: 30 };
const cash = { id: "cash", date: "2026-12-07", debitCode: "1030", creditCode: "1000", fromBankAccountId: "newbank", amount: 25 };
const report = balance([sale], [expense], [internal, external, cash], "", "2026-12-16");
assert.equal(report.bankBalances.baroda, -50);
assert.equal(report.bankBalances.newbank, 135);
assert.equal(report.rows.find(row => row.code === "1000").balance, 85);
assert.equal(Object.values(report.bankBalances).reduce((sum, value) => sum + value, 0), 85);
assert.equal(report.rows.find(row => row.code === "1030").balance, 25);
assert.equal(report.bankBalances.newbank - balance([sale], [expense], [external, cash], "", "2026-12-16").bankBalances.newbank, 50);
assert.doesNotThrow(() => validateTransfer("1000", "1000", 20, 50, "baroda", "newbank"));
assert.throws(() => validateTransfer("1000", "1000", 20, 50, "baroda", "baroda"));
assert.throws(() => validateTransfer("1000", "1030", 60, 50, "baroda"));
const purchase = inventoryPosting({ id: "materials", date: "2026-12-08", type: "raw_material_purchase", description: "Materials", amount: 7, bankAccountId: "newbank", settlementCode: "1000" });
const supplier = inventoryPosting({ id: "supplier", date: "2026-12-09", type: "inventory_supplier_payment", description: "Supplier", amount: 3, bankAccountId: "newbank", settlementCode: "1000" });
const linked = balance([], [], [{ ...purchase, id: "materials" }, { ...supplier, id: "supplier" }], "", "2026-12-16");
assert.equal(linked.bankBalances.newbank, -10);
assert.equal(linked.rows.find(row => row.code === "1000").balance, -10);
const payroll = balance([], [], [], "", "2026-12-16", [], [], [], [{ id: "pay", paidDate: "2026-12-10", payrollVersion: 2, status: "paid", paymentSourceCode: "1000", bankAccountId: "newbank", netPayAmount: 4 }]);
assert.equal(payroll.bankBalances.newbank, -4);
console.log("Bank balance and transfer checks passed.");
