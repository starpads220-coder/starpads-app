import React from "react";
import { Document, Page, Text, View } from "@react-pdf/renderer";
import { pdfStyles as styles } from "./PDFStyles";
import { stageLabel } from "@/lib/production-stages";
import { WIP_VERSION } from "@/lib/wip";
import type { buildWipReport } from "@/lib/storage-report";
import type { ProductionEntry } from "@/types";

type Report = ReturnType<typeof buildWipReport>;
const number = (value: number) => value.toLocaleString("en-UG", { maximumFractionDigits: 2 });

function Row({ cells, widths, header = false }: { cells: string[]; widths: string[]; header?: boolean }) {
  return <View style={{ flexDirection: "row" }} wrap={false}>{cells.map((cell, index) =>
    <View key={index} style={[header ? styles.tableColHeader : styles.tableCol, { width: widths[index] }]}>
      <Text style={header ? styles.tableCellHeader : styles.tableCell}>{cell}</Text>
    </View>)}</View>;
}

export function WipPDF({ report, entries, period, batchName, batchNames, employeeNames }: {
  report: Report;
  entries: ProductionEntry[];
  period: string;
  batchName: string;
  batchNames: Record<string, string>;
  employeeNames: Record<string, string>;
}) {
  const page = { ...styles.page, paddingBottom: 58 };
  const generated = new Date().toLocaleString("en-GB", { timeZone: "Africa/Nairobi" });
  const footer = <Text style={styles.footer} fixed render={({ pageNumber, totalPages }) =>
    `Generated ${generated} EAT   |   Page ${pageNumber} of ${totalPages}`} />;
  const detail = entries.filter(entry => entry.wipVersion === WIP_VERSION)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const pieces = detail.reduce((sum, entry) => sum + (Number(entry.actualPieces) || 0), 0);
  return <Document><Page size="A4" style={page}>
    <View style={styles.header}><Text style={styles.title}>Star Durable Pads</Text>
      <Text style={styles.subtitle}>Work in Progress Report | {period}</Text></View>
    <View style={styles.summaryBox}>
      <Text style={styles.summaryTitle}>Production movements</Text>
      {[ ["Finished-pack batch", batchName], ["Recorded stage entries", number(detail.length)],
        ["Pieces reported across stages", number(pieces)] ].map(([label, value]) =>
        <View key={label} style={styles.summaryRow}><Text style={styles.summaryLabel}>{label}</Text>
          <Text style={styles.summaryValue}>{value}</Text></View>)}
    </View>
    <View style={styles.section}><Text style={styles.sectionTitle}>Stage balances at the end of the selected period</Text>
      <Text style={styles.summaryText}>Opening + added - used = closing. Finished packs are recorded as packs. All other stage outputs are pieces.</Text>
    </View>
    <View style={styles.table}><Row header widths={["40%", "15%", "15%", "15%", "15%"]}
      cells={["Stage output", "Opening", "Added", "Used", "Closing"]} />
      {report.rows.map(row => <Row key={row.key} widths={["40%", "15%", "15%", "15%", "15%"]}
        cells={[row.label, number(row.opening), number(row.added), number(row.used), number(row.closing)]} />)}
    </View>
    <View style={{ ...styles.summaryBox, marginTop: 18 }}>
      <Text style={styles.summaryTitle}>Basis</Text>
      <Text style={styles.summaryText}>Earlier WIP-enabled entries form the opening balances. Pieces and pouches are pooled across batches. The batch selection applies to finished-pack output only.</Text>
      <Text style={{ ...styles.summaryText, marginTop: 6 }}>Excluded through the end date: {number(report.legacy)} historical entries outside WIP version {WIP_VERSION} and {number(report.invalid)} invalid entries.</Text>
    </View>
    <View style={styles.signature} wrap={false}><Text style={styles.signatureLine}>Authorised Signature</Text></View>
    {footer}
  </Page>
  <Page size="A4" style={page}>
    <View style={styles.header}><Text style={styles.title}>WIP production entries</Text>
      <Text style={styles.subtitle}>{period} | {batchName}</Text></View>
    <View style={styles.table}><Row header widths={["13%", "23%", "19%", "16%", "16%", "13%"]}
      cells={["Date", "Stage", "Worker", "Material", "Batch", "Pieces"]} />
      {detail.map(entry => <Row key={entry.id} widths={["13%", "23%", "19%", "16%", "16%", "13%"]}
        cells={[entry.date, `${stageLabel(entry.stageId)}${entry.productionActivity ? ` - ${entry.productionActivity}` : ""}`,
          employeeNames[entry.employeeId] ?? entry.employeeId ?? "-", entry.materialType || "-",
          entry.stageId === "STG-10" ? batchNames[entry.batchRef] ?? entry.batchRef ?? "-" : "Shared pool",
          number(Number(entry.actualPieces) || 0)]} />)}
    </View>
    {!detail.length && <Text style={styles.summaryText}>No WIP-enabled production entries in this period.</Text>}
    {footer}
  </Page></Document>;
}
