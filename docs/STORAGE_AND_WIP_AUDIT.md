# Storage reports and work in progress

**StarPads Automation · 10 December 2026**

The stage deductions worked in a complete production run and in a partial run across two batches. The **single-batch WIP view** overstated folded pads and completed pouches because it omitted the packaging deductions of other batches. The WIP view now keeps those shared balances global and filters only finished-pack output. That defect cannot explain large balances in earlier stages. Those require a comparison of opening stock, additions and consumption at each step.

The quantities below come from controlled tests. Access to the signed-in dashboard timed out, so the actual production entries and the saved global balance could not be reconciled. This investigation made no production data writes.

## Storage report

The deployed daily report endpoint returned HTTP 200 and a PDF on 10 December. This establishes that a server response was possible. The failure in the operator's browser could not be reproduced directly. The previous dashboard relied on a second server request that fetched employee and production data as well as stock. Its automatic download had no persistent alternative if a browser suppressed it.

The revised **Storage → Dashboard → Storage Report → Download PDF** builds the PDF in the browser from the dashboard data. The card keeps links to save or open the file. Changing the period clears the previous links. A failed request for required stock data blocks a misleading empty report. If production data is unavailable, the stock page identifies the missing WIP breakdown.

| Check | Result |
|---|---|
| Date selection in Uganda | The old December 2026 monthly range was 30 November to 30 December. The revised range is 1–31 December. All six period choices passed date checks. |
| Cutoff and opening stock | Earlier stock becomes the opening balance. Later movements are excluded. The report included all 2,001 receipts in a test exceeding the prior limit. |
| Stock reconciliation | With 12 opening pads, 216 received and 6 dispatched, the PDF closed at 222 pads. A negative movement balance for one pack size stays visible. |
| Pack sizes | Single pack, half dozen, dozen and carton use the project constants of 3, 6, 12 and 120 pads. The old PDF labeled single packs as cartons. |
| Batch progress and cover | The dashboard export shows the selected batch's current recorded progress. Cover uses actual stock-outs during the seven days ending on the report date. A period without dispatches shows N/A. |
| File delivery | Populated and empty test PDFs were generated. The populated file was visually checked on both A4 pages. The dashboard handler and fallback links were exercised with synthetic records and simulated browser controls. The retained server route also returned a PDF in a fixture test. |

The dashboard summary cards use their own period selector and show net movement for that period. The PDF shows closing stock including opening stock. The dashboard's top-level pad card also multiplies every pack quantity by three, while the PDF uses the recorded pack size. Mixed-size entries can therefore produce another difference. The current batch percentage is a present-day figure even on a historical report.

## What each production entry should deduct

For every row the closing balance is **opening + added − used**. Outputs are separate pools. Adding the pools does not give a count of unique pads because the materials and operations are different.

| Operation | Quantity consumed | Quantity created |
|---|---|---|
| STG-01 · Cutting | No previous WIP stage | One cut piece of the selected material per piece entered |
| STG-02 · Inner sewing | One cut fleece and one cut flannel | One stitched inner |
| STG-03 · Outer sewing | One stitched inner and one cut PUL | One fully stitched pad |
| STG-04 · Overlocking | One fully stitched pad | One overlocked pad |
| STG-05 · Pouch production | Separate pouch workflow | One completed pouch. Older split pouch entries preserve cut and made quantities separately. |
| STG-07 · Checking | One overlocked pad | One checked pad |
| STG-08 · Holing | One checked pad | One holed pad |
| STG-09 · Pinning | One holed pad | One pinned pad |
| STG-09 · Folding | One pinned pad | One folded pad |
| STG-10 · Packaging | Three folded pads and one completed pouch | One finished pack |

The final packaging entry consumes the folded pieces and pouch. Earlier operations have already consumed the upstream pieces. Deducting packaging from every stage again would double-count consumption. Finished packs measure cumulative production. Physical stock on hand is determined by stock receipts and dispatches. The financial WIP amount in Manufacturing Inventory is a separate UGX balance.

## Reproduced two-batch test

The opening balance was 300 cut pieces of each material. During the test, batch A packaged 40 packs and batch B packaged 20. The production ledger and the new all-batch report agreed on every closing figure.

| Stage output | Opening | Added | Used | Closing |
|---|---:|---:|---:|---:|
| Cut fleece | 300 | 0 | 240 | 60 |
| Cut flannel | 300 | 0 | 240 | 60 |
| Cut PUL | 300 | 0 | 210 | 90 |
| Stitched inners | 0 | 240 | 210 | 30 |
| Fully stitched pads | 0 | 210 | 195 | 15 |
| Overlocked pads | 0 | 195 | 192 | 3 |
| Checked pads | 0 | 192 | 189 | 3 |
| Holed pads | 0 | 189 | 186 | 3 |
| Pinned pads | 0 | 186 | 180 | 6 |
| Folded pads | 0 | 180 | 180 | **0** |
| Legacy cut pouches | 0 | 0 | 0 | 0 |
| Completed pouches | 0 | 70 | 60 | **10** |
| Finished packs | 0 | 60 | — | **60** |

Selecting batch A on the old WIP screen retained all 180 folded pads and 70 pouches, but deducted only A's 120 pads and 40 pouches. The screen consequently showed **60 folded pads and 30 pouches**. The extra 60 pads and 20 pouches belonged to B's consumption. The corrected screen shows **0 folded pads, 10 pouches and 40 finished packs** when A is selected. All stages before packaging share a global pool, so there is no reliable way to assign those earlier quantities to a particular batch from the current records.

## Why other stages may show large balances

1. **Opening quantities carry forward.** WIP cards replay the eligible history through the end date. The table below shows entries inside the selected period only. An empty table can coexist with a large opening balance. The screen's “This Month” option covers the last 30 days. The report's Monthly option covers a calendar month.
2. **Production charts count activity.** The Production page sums pieces entered at each stage from its latest 500 entries. Pinning and folding both count toward STG-09 activity. The WIP summary uses separate balances for these operations. Comparing the chart to the closing WIP count can give a misleading result.
3. **The input units matter.** Measured cutting uses 56 fleece pieces per metre and 15 pieces per metre for both flannel and PUL. Ten metres of each adds 560, 150 and 150 pieces. Sewing 150 inners then leaves 410 fleece pieces even when all 150 flannel pieces have moved forward. These are the configured ratios. Their accuracy for actual fabric requires a physical check.
4. **Historical coverage matters.** Only WIP version 3 contributes to the ledger. If some inputs were migrated and their downstream entries were excluded, the remaining quantity could be inflated. The PDF counts excluded older and invalid rows. A count of excluded records warrants checking their stages and dates before drawing conclusions.
5. **The screen can conceal deficits.** Negative stage balances render as zero. The new PDF preserves signed quantities. A backdated downstream entry can create a historical shortfall even if today's global balance is positive.
6. **Two records of the balance can diverge.** Production validates against the stored global balance. Storage recalculates from production history. The edit and payment-page deletion paths can reverse a previously loaded entry without re-reading that entry inside the transaction. An overlapping edit or deletion could introduce a discrepancy. This is a code risk, not evidence of a specific incident.

## How to reconcile the live figures

Use **All WIP-enabled batches** for a global count. Match the report and the WIP screen by end date. For each large row, compare the opening balance, pieces added and pieces consumed. A large opening figure points to earlier dates. A large increase during the period points to the supplying stage or missing downstream activity. Compare the first divergence with the floor count, original production entries, material units and separate pinning and folding records.

Rebuild the version 3 balances read-only across all dates, including any future-dated entries, and compare every field with `wipBalances/GLOBAL`. Review excluded and invalid entries before proposing a correction. For a filter-only discrepancy, keep consumption global and restrict the batch filter to finished-pack output. For a ledger discrepancy, identify the specific affected entries before considering any correction. Changing production records or rebuilding balances requires a separate decision.

### Code references

- [Storage dashboard and WIP filters](../src/app/storage/page.tsx)
- [Report calculations](../src/lib/storage-report.ts) and [PDF layout](../src/components/reports/StoragePDF.tsx)
- [Stage movements and balance replay](../src/lib/wip.ts)
- [Production entry writes](../src/app/production/page.tsx) and [payment-page deletion](../src/app/payments/page.tsx)
- [Stage definitions](../src/lib/production-stages.ts) and [material conversion ratios](../src/types/index.ts)
