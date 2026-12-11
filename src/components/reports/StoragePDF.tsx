import React from "react";
import { Page, Text, View, Document } from "@react-pdf/renderer";
import type { buildStorageReport, buildWipReport } from "@/lib/storage-report";
import { pdfStyles as styles } from "./PDFStyles";

type StoragePDFProps = ReturnType<typeof buildStorageReport> & {
  title: string;
  wip?: ReturnType<typeof buildWipReport> | null;
};

const number = (value: number) => value.toLocaleString("en-UG", { maximumFractionDigits: 4 });

function Row({ cells, widths, header = false }: {
  cells: (string | number)[];
  widths: string[];
  header?: boolean;
}) {
  return (
    <View style={{ flexDirection: "row" }} wrap={false}>
      {cells.map((cell, i) => (
        <View key={i} style={[header ? styles.tableColHeader : styles.tableCol, { width: widths[i] }]}>
          <Text style={[header ? styles.tableCellHeader : styles.tableCell, {
            textAlign: typeof cell === "number" ? "right" : "left",
            color: header ? "#ffffff" : typeof cell === "number" && cell < 0 ? "#b91c1c" : "#111827",
          }]}>{typeof cell === "number" ? number(cell) : cell}</Text>
        </View>
      ))}
    </View>
  );
}

const stockWidths = ["44%", "28%", "28%"];
const activityWidths = ["26%", "22%", "30%", "22%"];
const wipWidths = ["38%", "16%", "15%", "15%", "16%"];

export function StoragePDF({
  title, period, openingPads, stockBySize, totalPads, stockInTotal, stockOutTotal,
  activeBatch, batchCompletionPct, daysOfStock, recentActivity, wip,
}: StoragePDFProps) {
  const page = { ...styles.page, paddingBottom: 58 };
  const generated = new Date().toLocaleString("en-GB", { timeZone: "Africa/Nairobi" });
  const footer = <Text style={styles.footer} fixed render={({ pageNumber, totalPages }) =>
    `Generated ${generated} EAT   |   Page ${pageNumber} of ${totalPages}`
  } />;
  const summary = [
    ["Opening stock (pads)", number(openingPads)],
    ["Stock in (pads)", number(stockInTotal)],
    ["Stock out (pads)", number(stockOutTotal)],
    ["Closing stock (pads)", number(totalPads)],
    ["Days of cover at the last 7 days' dispatch rate", String(daysOfStock)],
    ["Current batch progress", activeBatch === "None" ? "None" : `${activeBatch} - ${batchCompletionPct}%`],
  ];
  return (
    <Document>
      <Page size="A4" style={page}>
        <View style={styles.header}>
          <Text style={styles.title}>Star Durable Pads</Text>
          <Text style={styles.subtitle}>{title} | {period}</Text>
        </View>
        <View style={styles.summaryBox}>
          {summary.map(([label, value]) => (
            <View key={label} style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>{label}</Text>
              <Text style={styles.summaryValue}>{value}</Text>
            </View>
          ))}
        </View>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Closing balance by recorded pack size</Text>
          <View style={styles.table}>
            <Row header widths={stockWidths} cells={["Pack size", "Quantity", "Pads"]} />
            {stockBySize.map(item => <Row key={item.packSize} widths={stockWidths}
              cells={[item.packSize, item.quantity, item.pads]} />)}
          </View>
        </View>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Latest movements in the period</Text>
          {recentActivity.length === 0 ? <Text style={styles.summaryText}>No stock movements in this period.</Text> :
            <View style={styles.table}>
              <Row header widths={activityWidths} cells={["Date", "Movement", "Pack size", "Pads"]} />
              {recentActivity.map((item, index) => <Row key={index} widths={activityWidths}
                cells={[item.date, item.type === "in" ? "Stock in" : "Stock out", item.label, item.value]} />)}
            </View>}
        </View>
        {wip === null && <Text style={styles.summaryText}>Production data unavailable. Refresh Storage for the WIP breakdown.</Text>}
        <View style={styles.signature} wrap={false}>
          <Text style={styles.signatureLine}>Authorised Signature</Text>
        </View>
        {footer}
      </Page>
      {wip && <Page size="A4" style={page}>
        <View style={styles.header}>
          <Text style={styles.title}>Work in progress</Text>
          <Text style={styles.subtitle}>All batches | {period}</Text>
        </View>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Pieces remaining at each stage</Text>
          <Text style={styles.summaryText}>Opening balance + pieces added - pieces used = closing balance.</Text>
        </View>
        <View style={styles.table}>
          <Row header widths={wipWidths} cells={["Stage output", "Opening", "Added", "Used", "Closing"]} />
          {wip.rows.map(row => <Row key={row.key} widths={wipWidths}
            cells={[row.label, row.opening, row.added, row.used, row.closing]} />)}
        </View>
        <View style={{ ...styles.summaryBox, marginTop: 18 }}>
          <Text style={styles.summaryTitle}>Reading the balances</Text>
          <Text style={styles.summaryText}>Each pack uses 3 folded pads and 1 completed pouch. Finished packs show cumulative production in packs. Dispatches affect storage only.</Text>
          <Text style={{ ...styles.summaryText, marginTop: 8 }}>Opening includes earlier production. All batches draw from the same pool of pieces. A negative balance indicates a movement to review.</Text>
          <Text style={{ ...styles.summaryText, marginTop: 8 }}>Excluded through the end date: {wip.legacy} entries outside WIP version 3 and {wip.invalid} invalid entries.</Text>
        </View>
        {footer}
      </Page>}
    </Document>
  );
}
