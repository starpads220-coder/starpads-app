// Run with node scripts/verify_storage_report.js. No Firebase credentials or writes are needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const React = require("react");
const { pdf } = require("@react-pdf/renderer");

// Load the actual report modules with the same TypeScript compiler as verify_wip_flow.js.
function load(source, dependencies = {}) {
  const fileName = path.resolve(__dirname, "../src", source);
  const { outputText } = ts.transpileModule(fs.readFileSync(fileName, "utf8"), {
    fileName,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    },
  });
  const result = {};
  const resolve = name => dependencies[name] ?? require(name);
  new Function("exports", "require", outputText)(result, resolve);
  return result;
}

const stages = load("lib/production-stages.ts");
const wip = load("lib/wip.ts");
const { buildStorageReport, buildWipReport } = load("lib/storage-report.ts", {
  "@/lib/production-stages": stages,
  "@/types": load("types/index.ts", { "@/lib/production-stages": stages }),
  "@/lib/account-period": load("lib/account-period.ts"),
  "@/lib/wip": wip,
});
const { StoragePDF } = load("components/reports/StoragePDF.tsx", {
  "./PDFStyles": load("components/reports/PDFStyles.ts"),
});

const start = "2026-12-01";
const end = "2026-12-31";
const receipt = { date: start, packSize: "ONE_PACK", quantity: 1 };
const incoming = [
  { ...receipt, date: "2026-11-30", quantity: 4 },
  ...Array(2001).fill(receipt),
  { ...receipt, date: "2027-01-01", quantity: 100 },
];
const report = buildStorageReport(start, end, incoming, [{ date: end, packSize: "DOZEN", quantity: 1 }], null);
assert.equal(report.openingPads, 12);
assert.equal(report.stockInTotal, 6003);
assert.equal(report.stockOutTotal, 12);
assert.equal(report.totalPads, 6003);
assert.equal(report.stockBySize.find(row => row.packSize === "Single pack").quantity, 2005);
assert.equal(report.recentActivity.length, 10);
assert.throws(() => buildStorageReport(end, start, [], [], null));

const entries = [];
function post(stageId, actualPieces, fields = {}) {
  entries.push({ stageId, actualPieces, date: start, wipVersion: 3, ...fields });
}
for (const materialType of ["FLEECE", "FLANNEL", "PUL"]) {
  post("STG-01", 300, { materialType, date: "2026-11-30" });
}
post("STG-02", 240);
post("STG-03", 210);
post("STG-04", 195);
post("STG-05", 70);
post("STG-07", 192);
post("STG-08", 189);
post("STG-09", 186, { productionActivity: "PINNING" });
post("STG-09", 180, { productionActivity: "FOLDING" });
post("STG-10", 40, { batchRef: "A" });
post("STG-10", 20, { batchRef: "B" });
const ledger = entries.reduce((balance, entry) => wip.applyWipEntry(balance, entry), wip.emptyWipBalance("GLOBAL"));
const selectedBatch = wip.calculateWip(entries, "A", end);
assert.equal(selectedBatch.finishedPacks, 40);
for (const key of wip.WIP_KEYS.filter(key => key !== "finishedPacks")) {
  assert.equal(selectedBatch[key], ledger[key], key);
}
post("STG-02", 300, { date: "2027-01-01" });
post("STG-02", 900, { wipVersion: 2 });
post("STG-09", 90); // Invalid activity must be counted and excluded.
const summary = buildWipReport(entries, start, end);
assert.equal(summary.legacy, 1);
assert.equal(summary.invalid, 1);
assert.deepEqual([ledger.folded, ledger.pouchMade, ledger.finishedPacks], [0, 10, 60]);
for (const row of summary.rows) {
  assert.equal(row.closing, row.opening + row.added - row.used, row.key);
  assert.equal(row.closing, ledger[row.key], row.key);
}

async function verifyPdf() {
  const document = React.createElement(StoragePDF, { title: "Storage Report", ...report, wip: summary });
  const blob = await pdf(document).toBlob();
  assert.equal(blob.type, "application/pdf");
  assert.equal(await blob.slice(0, 5).text(), "%PDF-");
  assert.match(await blob.slice(-32).text(), /%%EOF/);
  console.log("Storage PDF, date boundaries, stock totals and all-batch WIP checks passed.");
}

verifyPdf().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
